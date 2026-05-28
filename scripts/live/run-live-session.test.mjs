import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import {
  DEFAULT_TRANSCRIPT_LANGUAGE,
  compressRecordingForStorage,
  createWavRecorder,
  isFatalAudioCaptureMessage,
  parseArgs,
  resolveDeepgramApiKey,
  runCli,
  snapshotPayload,
} from "./run-live-session.mjs";

test("parseArgs keeps hyphenated option names addressable by bracket syntax", () => {
  assert.deepEqual(
    parseArgs([
      "--duration-ms",
      "8000",
      "--session-id",
      "meeting-live-env-proof",
      "--artifact-dir=.local/sessions",
    ]),
    {
      "duration-ms": "8000",
      "session-id": "meeting-live-env-proof",
      "artifact-dir": ".local/sessions",
    },
  );
});

test("live transcription defaults to Russian unless language is overridden", () => {
  assert.equal(DEFAULT_TRANSCRIPT_LANGUAGE, "ru");
  assert.equal(parseArgs(["--language", "en-US"]).language, "en-US");
});

test("snapshotPayload keeps only renderer-safe transcript fields", () => {
  assert.deepEqual(
    snapshotPayload([
      {
        id: "dg-1",
        speaker: "Unknown",
        text: "Meeting companion live transcript.",
        offsetMs: 1000,
        durationMs: 500,
        confidence: 0.9,
        isFinal: false,
        receivedAtMs: 1700000000000,
      },
    ]),
    {
      segments: [
        {
          id: "dg-1",
          speaker: "Unknown",
          text: "Meeting companion live transcript.",
          offsetMs: 1000,
          isFinal: false,
        },
      ],
    },
  );
});

test("snapshotPayload keeps interim status for copyable live transcript text", () => {
  assert.deepEqual(
    snapshotPayload([
      {
        id: "dg-interim",
        speaker: "Unknown",
        text: "still being transcribed",
        offsetMs: 2000,
        durationMs: 500,
        confidence: 0.7,
        isFinal: false,
        receivedAtMs: 1700000000100,
      },
    ]),
    {
      segments: [
        {
          id: "dg-interim",
          speaker: "Unknown",
          text: "still being transcribed",
          offsetMs: 2000,
          isFinal: false,
        },
      ],
    },
  );
});

test("snapshotPayload can surface live sidecar status without transcript segments", () => {
  assert.deepEqual(snapshotPayload([], {
    status: "audio_error",
    error: "system-audio start error: permission denied",
    audio: "ScreenCaptureKit system loopback",
    language: "ru",
  }), {
    segments: [],
    status: "audio_error",
    error: "system-audio start error: permission denied",
    audio: "ScreenCaptureKit system loopback",
    language: "ru",
  });
});

test("isFatalAudioCaptureMessage treats missing system-audio permission as fatal", () => {
  assert.equal(
    isFatalAudioCaptureMessage("system-audio screen recording permission unavailable"),
    true,
  );
  assert.equal(isFatalAudioCaptureMessage("microphone format sampleRate=16000 channels=1"), false);
});

test("resolveDeepgramApiKey can read standalone Meeting Companion config", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "meeting-companion-config-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const configPath = join(dir, "config.env");
  await writeFile(configPath, "MEETING_COMPANION_DEEPGRAM_API_KEY=config-key\n", "utf8");

  assert.equal(
    await resolveDeepgramApiKey({
      env: {},
      configPath,
      artifactDir: join(dir, "sessions"),
    }),
    "config-key",
  );
});

test("createWavRecorder persists live PCM chunks as finalized wav audio", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "meeting-companion-audio-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const audioPath = join(dir, "session.wav");
  const pcm = Buffer.from([0x01, 0x00, 0xff, 0x7f]);

  const recorder = await createWavRecorder({
    path: audioPath,
    sampleRate: 16000,
    channels: 1,
  });
  recorder.write(pcm);
  const recording = await recorder.close();
  const wav = await readFile(audioPath);

  assert.equal(recording.path, audioPath);
  assert.equal(recording.format, "wav");
  assert.equal(recording.sampleRate, 16000);
  assert.equal(recording.channels, 1);
  assert.equal(recording.encoding, "pcm_s16le");
  assert.equal(recording.bytes, pcm.length);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.deepEqual(wav.subarray(44), pcm);
});

test("compressRecordingForStorage converts finalized wav audio to compact m4a by default", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "meeting-companion-audio-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const wavPath = join(dir, "session.wav");
  const m4aPath = join(dir, "session.m4a");
  await writeFile(wavPath, Buffer.from("wav bytes"));
  const conversions = [];

  const recording = await compressRecordingForStorage(
    {
      path: wavPath,
      format: "wav",
      sampleRate: 16000,
      channels: 1,
      encoding: "pcm_s16le",
      bytes: 9,
    },
    {
      bitRate: 32000,
      compressAudio: async ({ inputPath, outputPath, bitRate }) => {
        conversions.push({ inputPath, outputPath, bitRate });
        await writeFile(outputPath, Buffer.from("m4a"));
      },
    },
  );

  assert.deepEqual(conversions, [{ inputPath: wavPath, outputPath: m4aPath, bitRate: 32000 }]);
  assert.equal(recording.path, m4aPath);
  assert.equal(recording.format, "m4a");
  assert.equal(recording.codec, "aac");
  assert.equal(recording.bitRate, 32000);
  assert.equal(recording.sourceFormat, "wav");
  await assert.rejects(readFile(wavPath), { code: "ENOENT" });
  assert.deepEqual(await readFile(m4aPath), Buffer.from("m4a"));
});

test("runCli exits after a successful sidecar finalization", async () => {
  const exits = [];
  runCli(Promise.resolve(), {
    exit: (code) => exits.push(code),
    reportError: () => assert.fail("did not expect an error report"),
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(exits, [0]);
});

test("runCli exits non-zero after a sidecar startup failure", async () => {
  const exits = [];
  const errors = [];
  runCli(Promise.reject(new Error("missing node")), {
    exit: (code) => exits.push(code),
    reportError: (error) => errors.push(error),
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(exits, [1]);
  assert.deepEqual(errors, ["missing node"]);
});
