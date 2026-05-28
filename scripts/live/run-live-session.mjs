#!/usr/bin/env node
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { finished } from "node:stream/promises";
import { WebSocket } from "ws";

import { describeAudioCapture, startRawAudioCapture } from "./audio-source.mjs";
import {
  buildDeepgramListenUrl,
  connectDeepgram,
  parseDeepgramMessage,
} from "./deepgram-client.mjs";
import {
  createSessionArtifact,
  writeSessionArtifact,
} from "./session-artifact.mjs";

const DEFAULT_DURATION_MS = 15000;
const DEFAULT_AUDIO_BIT_RATE = 32000;
export const DEFAULT_TRANSCRIPT_LANGUAGE = "ru";

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const durationMs = Number(args["duration-ms"] ?? DEFAULT_DURATION_MS);
  const sampleRate = Number(args["sample-rate"] ?? 16000);
  const channels = Number(args.channels ?? 1);
  const audioStorageFormat = args["audio-storage-format"] ?? process.env.MEETING_COMPANION_AUDIO_STORAGE_FORMAT ?? "m4a";
  const audioBitRate = Number(args["audio-bit-rate"] ?? process.env.MEETING_COMPANION_AUDIO_BIT_RATE ?? DEFAULT_AUDIO_BIT_RATE);
  const device = args.device ?? process.env.MEETING_AUDIO_DEVICE;
  const micDevice = args["mic-device"] ?? process.env.MEETING_MIC_AUDIO_DEVICE;
  const inputFile = args["input-file"];
  const sessionId = args["session-id"] ?? `meeting-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const artifactDir = resolve(args["artifact-dir"] ?? ".local/sessions");
  const publicArtifactDir = args["public-artifact-dir"] ?? process.env.MEETING_COMPANION_PUBLIC_ARTIFACT_DIR;
  const resolvedPublicArtifactDir = publicArtifactDir ? resolve(publicArtifactDir) : undefined;
  const eventsPath = resolve(args["events-path"] ?? `${artifactDir}/${sessionId}.jsonl`);
  const snapshotPath = resolve(args["snapshot-path"] ?? `${artifactDir}/${sessionId}.snapshot.json`);
  const audioPath = resolve(args["audio-path"] ?? `${artifactDir}/${sessionId}.wav`);
  const configPath = runtimeConfigPath({ args, artifactDir });
  const audioDescription = describeAudioCapture({ device, inputFile, micDevice });
  const language = args.language ?? DEFAULT_TRANSCRIPT_LANGUAGE;

  await mkdir(dirname(eventsPath), { recursive: true });
  await writeFile(eventsPath, "", "utf8");
  await writeSnapshot(snapshotPath, [], {
    status: "starting",
    audio: audioDescription,
    language,
  });

  const apiKey = await resolveDeepgramApiKey({ env: process.env, configPath, artifactDir });

  if (!apiKey) {
    const message = `Set MEETING_COMPANION_DEEPGRAM_API_KEY in env or ${configPath}`;
    await writeSnapshot(snapshotPath, [], {
      status: "error",
      error: message,
      audio: audioDescription,
    });
    throw new Error(message);
  }

  const listenUrl = buildDeepgramListenUrl({
    model: args.model ?? "nova-3",
    language: args.language ?? DEFAULT_TRANSCRIPT_LANGUAGE,
    sampleRate,
    channels,
  });

  const startedAt = new Date().toISOString();
  const finalSegments = [];
  let latestInterimSegment = null;
  const pendingFinalTexts = new Set();
  let sequence = 0;
  let audioError = null;
  let failAudioCapture = () => {};
  const fatalAudioError = new Promise((resolve) => {
    failAudioCapture = resolve;
  });

  console.log("Meeting Companion live session");
  console.log(`Deepgram: ${listenUrl.toString().replace(apiKey, "[redacted]")}`);
  console.log(`Audio: ${audioDescription}`);
  console.log(`Duration: ${durationMs}ms`);
  console.log(`Events: ${eventsPath}`);

  const ws = connectDeepgram({ apiKey, url: listenUrl, WebSocketImpl: WebSocket });

  await Promise.race([
    once(ws, "open"),
    once(ws, "error").then(([error]) => Promise.reject(error)),
  ]);

  const audioRecorder = await createWavRecorder({ path: audioPath, sampleRate, channels });
  const audioCapture = startRawAudioCapture({ device, micDevice, inputFile, sampleRate, channels, durationMs });
  await writeSnapshot(snapshotPath, [], {
    status: "listening",
    audio: audioDescription,
    language,
  });
  audioCapture.stdout.on("data", (chunk) => {
    audioRecorder.write(chunk);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(chunk);
    }
  });
  audioCapture.stderr.on("data", (chunk) => {
    const message = chunk.toString();
    void appendEvent(eventsPath, {
      type: "audio_stderr",
      message: message.trim(),
    });
    if (isFatalAudioCaptureMessage(message)) {
      audioError = message.trim();
      process.stderr.write(message);
      void writeSnapshot(snapshotPath, [], {
        status: "audio_error",
        error: audioError,
        audio: audioDescription,
      });
      failAudioCapture();
    }
  });

  ws.on("message", async (data) => {
    try {
      const raw = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
      const segment = parseDeepgramMessage(raw, {
        sequence: ++sequence,
        receivedAtMs: Date.now(),
      });
      if (!segment) {
        return;
      }

      if (segment.isFinal) {
        const finalKey = `${segment.offsetMs}:${segment.text}`;
        if (pendingFinalTexts.has(finalKey)) {
          return;
        }
        pendingFinalTexts.add(finalKey);
        finalSegments.push(segment);
        latestInterimSegment = null;
      } else {
        latestInterimSegment = segment;
      }

      const visibleSegments = latestInterimSegment
        ? [...finalSegments, latestInterimSegment]
        : finalSegments;
      await writeSnapshot(snapshotPath, visibleSegments, {
        status: audioError ? "audio_error" : "listening",
        error: audioError,
        audio: audioDescription,
        language,
      });

      await appendEvent(eventsPath, {
        type: "transcript",
        segment,
      });
      console.log(`${segment.isFinal ? "FINAL" : "INTERIM"} ${segment.speaker}: ${segment.text}`);
    } catch (error) {
      await appendEvent(eventsPath, {
        type: "parse_error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  await Promise.race([delay(durationMs), waitForStopSignal(), fatalAudioError]);
  const audioStreamEnded = Promise.race([
    once(audioCapture.stdout, "end"),
    once(audioCapture.stdout, "close"),
  ]).catch(() => {});
  audioCapture.kill("SIGTERM");
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "CloseStream" }));
  }
  ws.close();
  await Promise.race([once(ws, "close"), delay(1500)]).catch(() => {});
  await Promise.race([audioStreamEnded, delay(1000)]).catch(() => {});
  const recording = await compressRecordingForStorage(await audioRecorder.close(), {
    format: audioStorageFormat,
    bitRate: audioBitRate,
  });

  const endedAt = new Date().toISOString();
  const artifactSegments =
    finalSegments.length > 0
      ? finalSegments
      : latestInterimSegment
        ? [latestInterimSegment]
        : [];
  const artifact = createSessionArtifact({
    id: sessionId,
    title: args.title ?? "Meeting Companion Live Proof",
    startedAt,
    endedAt,
    segments: artifactSegments,
    audio: {
      source: audioDescription,
      recording,
    },
    language,
  });
  const artifactPath = await writeSessionArtifact(artifactDir, artifact, {
    publicDirectory: resolvedPublicArtifactDir,
  });

  console.log(`Artifact: ${artifactPath}`);
  console.log(`Final segments: ${finalSegments.length}`);
  console.log(`Artifact transcript segments: ${artifactSegments.length}`);
}

export function snapshotPayload(segments, meta = {}) {
  const payload = {
    segments: segments.map((segment) => ({
      id: segment.id,
      speaker: segment.speaker,
      text: segment.text,
      offsetMs: segment.offsetMs,
      isFinal: segment.isFinal !== false,
    })),
  };
  if (meta.status) payload.status = meta.status;
  if (meta.error) payload.error = meta.error;
  if (meta.audio) payload.audio = meta.audio;
  if (meta.language) payload.language = meta.language;
  return payload;
}

export function isFatalAudioCaptureMessage(message) {
  return /fail|error|permission|unavailable/i.test(message);
}

export function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith("--")) {
      continue;
    }

    const [key, inlineValue] = item.slice(2).split("=", 2);
    result[key] = inlineValue ?? argv[index + 1] ?? "true";
    if (inlineValue === undefined && argv[index + 1] && !argv[index + 1].startsWith("--")) {
      index += 1;
    }
  }
  return result;
}

export async function createWavRecorder({ path, sampleRate, channels }) {
  await mkdir(dirname(path), { recursive: true });
  const stream = createWriteStream(path, { flags: "w" });
  const finishedWriting = finished(stream);
  let bytes = 0;

  stream.write(wavHeader({ sampleRate, channels, dataBytes: 0 }));

  return {
    write(chunk) {
      bytes += chunk.length;
      stream.write(chunk);
    },
    async close() {
      stream.end();
      await finishedWriting;
      const handle = await open(path, "r+");
      try {
        await handle.write(wavHeader({ sampleRate, channels, dataBytes: bytes }), 0, 44, 0);
      } finally {
        await handle.close();
      }
      return {
        path,
        format: "wav",
        sampleRate,
        channels,
        encoding: "pcm_s16le",
        bytes,
      };
    },
  };
}

export async function compressRecordingForStorage(recording, options = {}) {
  const format = options.format ?? "m4a";
  if (format === "wav" || recording.format !== "wav") {
    return recording;
  }
  if (format !== "m4a") {
    return recording;
  }

  const outputPath = replacePathExtension(recording.path, ".m4a");
  const bitRate = Number(options.bitRate ?? DEFAULT_AUDIO_BIT_RATE);
  const compressAudio = options.compressAudio ?? compressWavWithAfconvert;
  try {
    await compressAudio({ inputPath: recording.path, outputPath, bitRate });
    await rm(recording.path, { force: true });
    return {
      ...recording,
      path: outputPath,
      format: "m4a",
      codec: "aac",
      bitRate,
      sourceFormat: "wav",
    };
  } catch {
    return recording;
  }
}

async function compressWavWithAfconvert({ inputPath, outputPath, bitRate }) {
  await execFileAsync("/usr/bin/afconvert", [
    "-f",
    "m4af",
    "-d",
    "aac",
    "-b",
    String(bitRate),
    inputPath,
    outputPath,
  ]);
}

function execFileAsync(command, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(command, args, (error) => {
      if (error) {
        rejectPromise(error);
        return;
      }
      resolvePromise();
    });
  });
}

function replacePathExtension(path, extension) {
  const index = path.lastIndexOf(".");
  if (index <= path.lastIndexOf("/")) {
    return `${path}${extension}`;
  }
  return `${path.slice(0, index)}${extension}`;
}

function wavHeader({ sampleRate, channels, dataBytes }) {
  const bytesPerSample = 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  header.writeUInt16LE(channels * bytesPerSample, 32);
  header.writeUInt16LE(bytesPerSample * 8, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

export async function resolveDeepgramApiKey({
  env = process.env,
  configPath,
  artifactDir = ".local/sessions",
} = {}) {
  const config = await readRuntimeConfig(configPath ?? runtimeConfigPath({ args: {}, artifactDir }));
  return (
    env.MEETING_COMPANION_DEEPGRAM_API_KEY ??
    env.DEEPGRAM_API_KEY ??
    config.MEETING_COMPANION_DEEPGRAM_API_KEY ??
    config.DEEPGRAM_API_KEY
  );
}

export function runtimeConfigPath({ args = {}, artifactDir = ".local/sessions" } = {}) {
  return resolve(
    args["config-path"] ??
      process.env.MEETING_COMPANION_CONFIG_PATH ??
      join(dirname(resolve(artifactDir)), "config.env"),
  );
}

async function readRuntimeConfig(path) {
  try {
    return parseEnvFile(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

function parseEnvFile(source) {
  const values = {};
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const equalsIndex = line.indexOf("=");
    if (equalsIndex <= 0) continue;
    const key = line.slice(0, equalsIndex).trim();
    const value = line.slice(equalsIndex + 1).trim();
    values[key] = unquoteEnvValue(value);
  }
  return values;
}

function unquoteEnvValue(value) {
  if (
    (value.startsWith("\"") && value.endsWith("\"")) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

async function appendEvent(path, event) {
  await writeFile(path, `${JSON.stringify({ ...event, at: new Date().toISOString() })}\n`, {
    flag: "a",
  });
}

async function writeSnapshot(path, segments, meta) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(snapshotPayload(segments, meta), null, 2)}\n`, "utf8");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForStopSignal() {
  return new Promise((resolve) => {
    const stop = () => resolve();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runCli(main(), {
    exit: process.exit.bind(process),
    reportError: console.error,
  });
}

export function runCli(mainPromise, { exit, reportError }) {
  mainPromise.then(
    () => exit(0),
    (error) => {
      reportError(error instanceof Error ? error.message : error);
      exit(1);
    },
  );
}
