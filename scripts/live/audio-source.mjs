import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { PassThrough } from "node:stream";

export const DEFAULT_SAMPLE_RATE = 16000;
export const DEFAULT_CHANNELS = 1;
export const MIXED_MEETING_DEVICE = "mic-system";
export const SCREEN_LOOPBACK_DEVICE = "screen-loopback";
export const DEFAULT_MIC_DEVICE = "default";
export const MIXER_CHUNK_DURATION_MS = 100;
export const MIXER_MAX_CATCH_UP_CHUNKS = 8;
export const APP_CAPTURE_BINARY = "zero-native-meeting-companion";
export const SYSTEM_AUDIO_CAPTURE_BINARY = "system-audio-capture";
export const SYSTEM_AUDIO_CAPTURE_MODE_ARG = "--system-audio-capture";
export const SYSTEM_AUDIO_CAPTURE_SOURCE = "scripts/live/system-audio-capture.m";
export const SYSTEM_AUDIO_CAPTURE_INFO_PLIST = "scripts/live/system-audio-capture.Info.plist";
export const MICROPHONE_CAPTURE_BINARY = "microphone-capture";
export const MICROPHONE_CAPTURE_MODE_ARG = "--microphone-capture";
export const MICROPHONE_CAPTURE_SOURCE = "scripts/live/microphone-capture.m";
export const MICROPHONE_CAPTURE_INFO_PLIST = "scripts/live/microphone-capture.Info.plist";

export function normalizeAudioDevice(device) {
  const normalized = device?.trim();
  if (!normalized || normalized.toLowerCase() === "default") {
    return undefined;
  }
  return normalized;
}

export function resolveAudioCaptureSource({ device, micDevice } = {}) {
  const inputDevice = normalizeAudioDevice(device);
  const inputMicDevice = normalizeAudioDevice(micDevice ?? DEFAULT_MIC_DEVICE);
  const mixedPrefix = `${MIXED_MEETING_DEVICE}:`;

  if (inputDevice?.startsWith(mixedPrefix)) {
    return {
      device: MIXED_MEETING_DEVICE,
      micDevice: normalizeAudioDevice(inputDevice.slice(mixedPrefix.length)) ?? inputMicDevice,
    };
  }

  return { device: inputDevice, micDevice: inputMicDevice };
}

export function buildSoxArgs({
  device,
  inputFile,
  sampleRate = DEFAULT_SAMPLE_RATE,
  channels = DEFAULT_CHANNELS,
} = {}) {
  const inputDevice = normalizeAudioDevice(device);
  const inputArgs = inputFile
    ? [inputFile]
    : inputDevice
      ? ["-t", "coreaudio", inputDevice]
      : ["-d"];

  return [
    ...inputArgs,
    "-t",
    "raw",
    "-r",
    String(sampleRate),
    "-c",
    String(channels),
    "-b",
    "16",
    "-e",
    "signed-integer",
    "-",
  ];
}

export function startSoxCapture(options = {}) {
  const child = spawn("sox", buildSoxArgs(options), {
    stdio: ["ignore", "pipe", "pipe"],
  });

  return child;
}

export function buildSystemAudioCompileArgs({
  sourcePath = SYSTEM_AUDIO_CAPTURE_SOURCE,
  binaryPath = `.local/${SYSTEM_AUDIO_CAPTURE_BINARY}`,
  infoPlistPath = SYSTEM_AUDIO_CAPTURE_INFO_PLIST,
} = {}) {
  const args = [
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-framework",
    "CoreGraphics",
    "-framework",
    "CoreMedia",
    "-framework",
    "ScreenCaptureKit",
    sourcePath,
  ];
  if (infoPlistPath) {
    args.push(`-Wl,-sectcreate,__TEXT,__info_plist,${infoPlistPath}`);
  }
  args.push(
    "-o",
    binaryPath,
  );
  return args;
}

export function buildMicrophoneCaptureCompileArgs({
  sourcePath = MICROPHONE_CAPTURE_SOURCE,
  binaryPath = `.local/${MICROPHONE_CAPTURE_BINARY}`,
  infoPlistPath = MICROPHONE_CAPTURE_INFO_PLIST,
} = {}) {
  const args = [
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-framework",
    "AVFoundation",
    "-framework",
    "CoreMedia",
    sourcePath,
  ];
  if (infoPlistPath) {
    args.push(`-Wl,-sectcreate,__TEXT,__info_plist,${infoPlistPath}`);
  }
  args.push(
    "-o",
    binaryPath,
  );
  return args;
}

export function buildSystemAudioArgs({
  durationMs,
  sampleRate = DEFAULT_SAMPLE_RATE,
  channels = DEFAULT_CHANNELS,
  binaryPath = ".local/system-audio-capture",
  appCaptureMode = false,
} = {}) {
  const args = appCaptureMode ? [SYSTEM_AUDIO_CAPTURE_MODE_ARG] : [];
  args.push(
    "--sample-rate",
    String(sampleRate),
    "--channels",
    String(channels),
  );
  if (durationMs) {
    args.push("--duration-ms", String(durationMs));
  }
  return [binaryPath, ...args];
}

export function buildMicrophoneCaptureArgs({
  device,
  durationMs,
  sampleRate = DEFAULT_SAMPLE_RATE,
  channels = DEFAULT_CHANNELS,
  binaryPath = `.local/${MICROPHONE_CAPTURE_BINARY}`,
  appCaptureMode = false,
} = {}) {
  const args = appCaptureMode ? [MICROPHONE_CAPTURE_MODE_ARG] : [];
  args.push(
    "--sample-rate",
    String(sampleRate),
    "--channels",
    String(channels),
  );
  if (durationMs) {
    args.push("--duration-ms", String(durationMs));
  }
  const inputDevice = normalizeAudioDevice(device);
  if (inputDevice) {
    args.push("--device", inputDevice);
  }
  return [binaryPath, ...args];
}

export function describeAudioCapture({ device, inputFile, micDevice } = {}) {
  const { device: inputDevice, micDevice: inputMicDevice } = resolveAudioCaptureSource({ device, micDevice });
  if (inputFile) return `sox file ${inputFile}`;
  if (inputDevice === MIXED_MEETING_DEVICE) {
    return `${inputMicDevice ?? "default input"} + ScreenCaptureKit system loopback`;
  }
  if (inputDevice === SCREEN_LOOPBACK_DEVICE) return "ScreenCaptureKit system loopback";
  return inputDevice ? `native microphone ${inputDevice}` : "native default microphone";
}

export function startRawAudioCapture(options = {}) {
  const { device: inputDevice, micDevice } = resolveAudioCaptureSource(options);
  if (options.inputFile) {
    return startSoxCapture(options);
  }

  if (inputDevice === SCREEN_LOOPBACK_DEVICE) {
    return startSystemAudioCapture(options);
  }

  if (inputDevice === MIXED_MEETING_DEVICE) {
    return startMixedMeetingCapture({ ...options, device: inputDevice, micDevice });
  }

  return startMicrophoneCapture(options);
}

export function startSystemAudioCapture(options = {}) {
  const binaryPath = ensureSystemAudioCaptureBinary(options);
  const appCaptureMode = basename(binaryPath) === APP_CAPTURE_BINARY;
  const [, ...args] = buildSystemAudioArgs({ ...options, binaryPath, appCaptureMode });
  return spawn(binaryPath, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function ensureSystemAudioCaptureBinary({
  sourcePath = SYSTEM_AUDIO_CAPTURE_SOURCE,
  binaryPath,
  infoPlistPath = SYSTEM_AUDIO_CAPTURE_INFO_PLIST,
  cwd = process.cwd(),
} = {}) {
  if (!binaryPath) {
    const bundledBinary = bundledSystemAudioCaptureBinary({ cwd });
    if (bundledBinary) {
      return bundledBinary;
    }
  }

  const resolvedSource = resolve(cwd, sourcePath);
  const resolvedBinary = resolve(cwd, binaryPath ?? `.local/${SYSTEM_AUDIO_CAPTURE_BINARY}`);
  const resolvedInfoPlist = infoPlistPath ? resolve(cwd, infoPlistPath) : undefined;
  const needsBuild =
    !existsSync(resolvedBinary) ||
    statSync(resolvedBinary).mtimeMs < statSync(resolvedSource).mtimeMs;

  if (needsBuild) {
    mkdirSync(dirname(resolvedBinary), { recursive: true });
    execFileSync("clang", buildSystemAudioCompileArgs({
      sourcePath: resolvedSource,
      binaryPath: resolvedBinary,
      infoPlistPath: resolvedInfoPlist,
    }), { stdio: "pipe" });
  }

  return resolvedBinary;
}

export function startMicrophoneCapture(options = {}) {
  const binaryPath = ensureMicrophoneCaptureBinary(options);
  const appCaptureMode = basename(binaryPath) === APP_CAPTURE_BINARY;
  const [, ...args] = buildMicrophoneCaptureArgs({ ...options, binaryPath, appCaptureMode });
  return spawn(binaryPath, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function ensureMicrophoneCaptureBinary({
  sourcePath = MICROPHONE_CAPTURE_SOURCE,
  binaryPath,
  infoPlistPath = MICROPHONE_CAPTURE_INFO_PLIST,
  cwd = process.cwd(),
} = {}) {
  if (!binaryPath) {
    const bundledBinary = bundledMicrophoneCaptureBinary({ cwd });
    if (bundledBinary) {
      return bundledBinary;
    }
  }

  const resolvedSource = resolve(cwd, sourcePath);
  const resolvedBinary = resolve(cwd, binaryPath ?? `.local/${MICROPHONE_CAPTURE_BINARY}`);
  const resolvedInfoPlist = infoPlistPath ? resolve(cwd, infoPlistPath) : undefined;
  const needsBuild =
    !existsSync(resolvedBinary) ||
    statSync(resolvedBinary).mtimeMs < statSync(resolvedSource).mtimeMs;

  if (needsBuild) {
    mkdirSync(dirname(resolvedBinary), { recursive: true });
    execFileSync("clang", buildMicrophoneCaptureCompileArgs({
      sourcePath: resolvedSource,
      binaryPath: resolvedBinary,
      infoPlistPath: resolvedInfoPlist,
    }), { stdio: "pipe" });
  }

  return resolvedBinary;
}

function bundledSystemAudioCaptureBinary({ cwd = process.cwd() } = {}) {
  return bundledAppCaptureBinary({ cwd })
    ?? bundledCaptureBinary({ cwd, binaryName: SYSTEM_AUDIO_CAPTURE_BINARY });
}

function bundledMicrophoneCaptureBinary({ cwd = process.cwd() } = {}) {
  return bundledAppCaptureBinary({ cwd })
    ?? bundledCaptureBinary({ cwd, binaryName: MICROPHONE_CAPTURE_BINARY });
}

function bundledAppCaptureBinary({ cwd = process.cwd() } = {}) {
  return bundledCaptureBinary({ cwd, binaryName: APP_CAPTURE_BINARY });
}

function bundledCaptureBinary({ cwd = process.cwd(), binaryName }) {
  const candidate = resolve(cwd, "..", "MacOS", binaryName);
  return existsSync(candidate) ? candidate : undefined;
}

function startMixedMeetingCapture(options = {}) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const channels = options.channels ?? DEFAULT_CHANNELS;
  const now = options.now ?? (() => performance.now());
  const startedAtMs = now();
  let emittedChunks = 0;
  const chunkSize = Math.floor((sampleRate * channels * 2 * MIXER_CHUNK_DURATION_MS) / 1000);
  const micQueue = createQueue();
  const systemQueue = createQueue();

  const mic = startMicrophoneCapture({
    ...options,
    device: options.micDevice ?? DEFAULT_MIC_DEVICE,
    inputFile: undefined,
  });
  const system = startSystemAudioCapture(options);
  let stopped = false;

  mic.stdout.on("data", (chunk) => enqueue(micQueue, chunk));
  system.stdout.on("data", (chunk) => enqueue(systemQueue, chunk));
  mic.stderr.on("data", (chunk) => stderr.write(chunk));
  system.stderr.on("data", (chunk) => stderr.write(chunk));
  mic.on("error", (error) => stopAfterCaptureFailure("microphone", error.message));
  system.on("error", (error) => stopAfterCaptureFailure("system-audio", error.message));
  mic.on("exit", (code, signal) => {
    if (code && code !== 0) stopAfterCaptureFailure("microphone", `exit code ${code}${signal ? ` signal ${signal}` : ""}`);
  });
  system.on("exit", (code, signal) => {
    if (code && code !== 0) stopAfterCaptureFailure("system-audio", `exit code ${code}${signal ? ` signal ${signal}` : ""}`);
  });

  const interval = setInterval(() => {
    const chunksDue = calculateMixerChunksDue({
      elapsedMs: now() - startedAtMs,
      emittedChunks,
    });

    for (let index = 0; index < chunksDue; index += 1) {
      const micChunk = readChunk(micQueue, chunkSize);
      const systemChunk = readChunk(systemQueue, chunkSize);
      stdout.write(mixLinear16(micChunk, systemChunk));
    }
    emittedChunks += chunksDue;
  }, MIXER_CHUNK_DURATION_MS);

  const stop = (signal = "SIGTERM") => {
    stopped = true;
    clearInterval(interval);
    mic.kill(signal);
    system.kill(signal);
    stdout.end();
    stderr.end();
  };

  const stopAfterCaptureFailure = (source, message) => {
    if (stopped) return;
    stderr.write(`${source} capture failed: ${message}\n`);
    stop();
  };

  return {
    stdout,
    stderr,
    kill: stop,
  };
}

function createQueue() {
  return { buffers: [], totalLength: 0 };
}

function enqueue(queue, chunk) {
  if (!chunk?.length) return;
  queue.buffers.push(chunk);
  queue.totalLength += chunk.length;
}

function readChunk(queue, size) {
  const output = Buffer.alloc(size);
  let offset = 0;

  while (offset < size && queue.buffers.length > 0) {
    const head = queue.buffers[0];
    const copyLength = Math.min(head.length, size - offset);
    head.copy(output, offset, 0, copyLength);
    offset += copyLength;
    queue.totalLength -= copyLength;
    if (copyLength === head.length) {
      queue.buffers.shift();
    } else {
      queue.buffers[0] = head.subarray(copyLength);
    }
  }

  return output;
}

export function calculateMixerChunksDue({
  elapsedMs,
  emittedChunks,
  chunkDurationMs = MIXER_CHUNK_DURATION_MS,
  maxCatchUpChunks = MIXER_MAX_CATCH_UP_CHUNKS,
} = {}) {
  if (
    !Number.isFinite(elapsedMs) ||
    !Number.isFinite(emittedChunks) ||
    !Number.isFinite(chunkDurationMs) ||
    !Number.isFinite(maxCatchUpChunks) ||
    elapsedMs <= 0 ||
    emittedChunks < 0 ||
    chunkDurationMs <= 0 ||
    maxCatchUpChunks <= 0
  ) {
    return 0;
  }

  const expectedChunks = Math.floor(elapsedMs / chunkDurationMs);
  const pendingChunks = expectedChunks - Math.floor(emittedChunks);
  return Math.max(0, Math.min(pendingChunks, Math.floor(maxCatchUpChunks)));
}

export function mixLinear16(left, right) {
  const length = Math.min(left.length, right.length);
  const output = Buffer.alloc(length);
  for (let offset = 0; offset < length; offset += 2) {
    const mixed = Math.max(-32768, Math.min(32767, left.readInt16LE(offset) + right.readInt16LE(offset)));
    output.writeInt16LE(mixed, offset);
  }
  return output;
}
