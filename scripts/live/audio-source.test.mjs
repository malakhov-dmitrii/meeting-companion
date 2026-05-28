import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  APP_CAPTURE_BINARY,
  calculateMixerChunksDue,
  DEFAULT_MIC_DEVICE,
  MIXED_MEETING_DEVICE,
  MIXER_CHUNK_DURATION_MS,
  SCREEN_LOOPBACK_DEVICE,
  MICROPHONE_CAPTURE_MODE_ARG,
  SYSTEM_AUDIO_CAPTURE_MODE_ARG,
  buildSoxArgs,
  buildMicrophoneCaptureArgs,
  buildMicrophoneCaptureCompileArgs,
  buildSystemAudioArgs,
  buildSystemAudioCompileArgs,
  describeAudioCapture,
  ensureSystemAudioCaptureBinary,
  ensureMicrophoneCaptureBinary,
  mixLinear16,
  normalizeAudioDevice,
  resolveAudioCaptureSource,
} from "./audio-source.mjs";

test("buildSoxArgs captures default input as raw 16k mono PCM", () => {
  assert.deepEqual(buildSoxArgs({ sampleRate: 16000, channels: 1 }), [
    "-d",
    "-t",
    "raw",
    "-r",
    "16000",
    "-c",
    "1",
    "-b",
    "16",
    "-e",
    "signed-integer",
    "-",
  ]);
});

test("buildSoxArgs can target a named macOS CoreAudio device", () => {
  assert.deepEqual(
    buildSoxArgs({
      device: "BlackHole 2ch",
      sampleRate: 16000,
      channels: 1,
    }),
    [
      "-t",
      "coreaudio",
      "BlackHole 2ch",
      "-t",
      "raw",
      "-r",
      "16000",
      "-c",
      "1",
      "-b",
      "16",
      "-e",
      "signed-integer",
      "-",
    ],
  );
});

test("mixed meeting source uses ScreenCaptureKit system loopback instead of BlackHole routing", () => {
  assert.equal(DEFAULT_MIC_DEVICE, "default");
  assert.equal(
    describeAudioCapture({ device: MIXED_MEETING_DEVICE }),
    "default input + ScreenCaptureKit system loopback",
  );
  assert.equal(
    describeAudioCapture({ device: MIXED_MEETING_DEVICE, micDevice: "WH-1000XM3" }),
    "WH-1000XM3 + ScreenCaptureKit system loopback",
  );
  assert.deepEqual(
    resolveAudioCaptureSource({ device: `${MIXED_MEETING_DEVICE}:WH-1000XM3` }),
    { device: MIXED_MEETING_DEVICE, micDevice: "WH-1000XM3" },
  );
  assert.equal(
    describeAudioCapture({ device: `${MIXED_MEETING_DEVICE}:WH-1000XM3` }),
    "WH-1000XM3 + ScreenCaptureKit system loopback",
  );
  assert.equal(
    describeAudioCapture({ device: SCREEN_LOOPBACK_DEVICE }),
    "ScreenCaptureKit system loopback",
  );
});

test("buildSystemAudioArgs targets raw 16k mono ScreenCaptureKit helper", () => {
  assert.deepEqual(
    buildSystemAudioArgs({
      binaryPath: ".local/system-audio-capture",
      durationMs: 1200,
      sampleRate: 16000,
      channels: 1,
    }),
    [
      ".local/system-audio-capture",
      "--sample-rate",
      "16000",
      "--channels",
      "1",
      "--duration-ms",
      "1200",
    ],
  );
});

test("buildSystemAudioArgs can route through the main app capture mode", () => {
  assert.deepEqual(
    buildSystemAudioArgs({
      binaryPath: `/Applications/Meeting Companion.app/Contents/MacOS/${APP_CAPTURE_BINARY}`,
      appCaptureMode: true,
      durationMs: 1200,
      sampleRate: 16000,
      channels: 1,
    }),
    [
      `/Applications/Meeting Companion.app/Contents/MacOS/${APP_CAPTURE_BINARY}`,
      SYSTEM_AUDIO_CAPTURE_MODE_ARG,
      "--sample-rate",
      "16000",
      "--channels",
      "1",
      "--duration-ms",
      "1200",
    ],
  );
});

test("buildSystemAudioCompileArgs builds the Objective-C ScreenCaptureKit helper", () => {
  assert.deepEqual(buildSystemAudioCompileArgs({
    sourcePath: "capture.m",
    binaryPath: "capture",
    infoPlistPath: "capture.plist",
  }), [
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-framework",
    "CoreGraphics",
    "-framework",
    "CoreMedia",
    "-framework",
    "ScreenCaptureKit",
    "capture.m",
    "-Wl,-sectcreate,__TEXT,__info_plist,capture.plist",
    "-o",
    "capture",
  ]);
});

test("buildMicrophoneCaptureArgs targets raw 16k mono native microphone helper", () => {
  assert.deepEqual(
    buildMicrophoneCaptureArgs({
      device: "MacBook Pro Microphone",
      durationMs: 1200,
      sampleRate: 16000,
      channels: 1,
      binaryPath: ".local/microphone-capture",
    }),
    [
      ".local/microphone-capture",
      "--sample-rate",
      "16000",
      "--channels",
      "1",
      "--duration-ms",
      "1200",
      "--device",
      "MacBook Pro Microphone",
    ],
  );
});

test("buildMicrophoneCaptureArgs can route through the main app capture mode", () => {
  assert.deepEqual(
    buildMicrophoneCaptureArgs({
      device: "MacBook Pro Microphone",
      binaryPath: `/Applications/Meeting Companion.app/Contents/MacOS/${APP_CAPTURE_BINARY}`,
      appCaptureMode: true,
      durationMs: 1200,
      sampleRate: 16000,
      channels: 1,
    }),
    [
      `/Applications/Meeting Companion.app/Contents/MacOS/${APP_CAPTURE_BINARY}`,
      MICROPHONE_CAPTURE_MODE_ARG,
      "--sample-rate",
      "16000",
      "--channels",
      "1",
      "--duration-ms",
      "1200",
      "--device",
      "MacBook Pro Microphone",
    ],
  );
});

test("buildMicrophoneCaptureArgs leaves macOS to choose the default input", () => {
  assert.deepEqual(
    buildMicrophoneCaptureArgs({
      device: DEFAULT_MIC_DEVICE,
      durationMs: 1200,
      sampleRate: 16000,
      channels: 1,
      binaryPath: ".local/microphone-capture",
    }),
    [
      ".local/microphone-capture",
      "--sample-rate",
      "16000",
      "--channels",
      "1",
      "--duration-ms",
      "1200",
    ],
  );
});

test("buildMicrophoneCaptureCompileArgs builds the Objective-C microphone helper", () => {
  assert.deepEqual(buildMicrophoneCaptureCompileArgs({
    sourcePath: "mic.m",
    binaryPath: "mic",
    infoPlistPath: "mic.plist",
  }), [
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-framework",
    "AVFoundation",
    "-framework",
    "CoreMedia",
    "mic.m",
    "-Wl,-sectcreate,__TEXT,__info_plist,mic.plist",
    "-o",
    "mic",
  ]);
});

test("packaged app uses the main app executable for system audio capture", () => {
  const tempRoot = join(".tmp-tests", `audio-helper-${Date.now()}`);
  const resourcesDir = join(tempRoot, "Meeting Companion.app", "Contents", "Resources");
  const macosDir = join(tempRoot, "Meeting Companion.app", "Contents", "MacOS");
  const bundledApp = join(macosDir, APP_CAPTURE_BINARY);
  const bundledHelper = join(macosDir, "system-audio-capture");
  const localHelper = join(resourcesDir, ".local", "system-audio-capture");

  rmSync(tempRoot, { recursive: true, force: true });
  mkdirSync(macosDir, { recursive: true });
  mkdirSync(resourcesDir, { recursive: true });
  writeFileSync(bundledApp, "");
  writeFileSync(bundledHelper, "");

  try {
    assert.equal(ensureSystemAudioCaptureBinary({ cwd: resourcesDir }), resolve(bundledApp));
    assert.equal(existsSync(localHelper), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("packaged app uses the main app executable for microphone capture", () => {
  const tempRoot = join(".tmp-tests", `mic-helper-${Date.now()}`);
  const resourcesDir = join(tempRoot, "Meeting Companion.app", "Contents", "Resources");
  const macosDir = join(tempRoot, "Meeting Companion.app", "Contents", "MacOS");
  const bundledApp = join(macosDir, APP_CAPTURE_BINARY);
  const bundledHelper = join(macosDir, "microphone-capture");
  const localHelper = join(resourcesDir, ".local", "microphone-capture");

  rmSync(tempRoot, { recursive: true, force: true });
  mkdirSync(macosDir, { recursive: true });
  mkdirSync(resourcesDir, { recursive: true });
  writeFileSync(bundledApp, "");
  writeFileSync(bundledHelper, "");

  try {
    assert.equal(ensureMicrophoneCaptureBinary({ cwd: resourcesDir }), resolve(bundledApp));
    assert.equal(existsSync(localHelper), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("ScreenCaptureKit helper keeps playback audio in the loopback stream", () => {
  const source = readFileSync("scripts/live/system-audio-capture.m", "utf8");
  assert.match(source, /configuration\.excludesCurrentProcessAudio = NO;/);
});

test("ScreenCaptureKit helper lets capture request the system-audio permission", () => {
  const source = readFileSync("scripts/live/system-audio-capture.m", "utf8");
  assert.match(source, /startCaptureWithCompletionHandler/);
  assert.doesNotMatch(source, /CGPreflightScreenCaptureAccess\(\)/);
  assert.doesNotMatch(source, /CGRequestScreenCaptureAccess\(\)/);
});

test("microphone capture requests permission only when authorization is not determined", () => {
  const source = readFileSync("scripts/live/microphone-capture.m", "utf8");
  assert.match(source, /authorizationStatusForMediaType:AVMediaTypeAudio/);
  assert.match(source, /AVAuthorizationStatusNotDetermined/);
  assert.match(source, /requestAccessForMediaType:AVMediaTypeAudio/);
});

test("mixLinear16 adds mic and system PCM with clipping protection", () => {
  const mic = Buffer.alloc(4);
  const system = Buffer.alloc(4);
  mic.writeInt16LE(20_000, 0);
  system.writeInt16LE(20_000, 0);
  mic.writeInt16LE(-10_000, 2);
  system.writeInt16LE(3_000, 2);

  const mixed = mixLinear16(mic, system);
  assert.equal(mixed.readInt16LE(0), 32767);
  assert.equal(mixed.readInt16LE(2), -7000);
});

test("calculateMixerChunksDue catches up when mixer timer drifts behind wall clock", () => {
  const durationMs = 20 * 60 * 1000;
  let emittedChunks = 0;

  for (let elapsedMs = 101; elapsedMs < durationMs; elapsedMs += 101) {
    emittedChunks += calculateMixerChunksDue({ elapsedMs, emittedChunks });
  }
  emittedChunks += calculateMixerChunksDue({ elapsedMs: durationMs, emittedChunks });

  assert.equal(emittedChunks, durationMs / MIXER_CHUNK_DURATION_MS);
});

test("buildSoxArgs can stream an audio file through the same raw PCM conversion", () => {
  assert.deepEqual(
    buildSoxArgs({
      inputFile: "/tmp/meeting-proof.aiff",
      sampleRate: 16000,
      channels: 1,
    }),
    [
      "/tmp/meeting-proof.aiff",
      "-t",
      "raw",
      "-r",
      "16000",
      "-c",
      "1",
      "-b",
      "16",
      "-e",
      "signed-integer",
      "-",
    ],
  );
});

test("normalizeAudioDevice treats blank and default as the sox default device", () => {
  assert.equal(normalizeAudioDevice(undefined), undefined);
  assert.equal(normalizeAudioDevice(""), undefined);
  assert.equal(normalizeAudioDevice(" default "), undefined);
  assert.equal(normalizeAudioDevice("Built-in Microphone"), "Built-in Microphone");
});
