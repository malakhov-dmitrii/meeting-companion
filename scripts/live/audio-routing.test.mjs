import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAudioInputsPayload,
  classifySignal,
  parseSoxStats,
  parseSystemProfilerAudio,
  recommendRouting,
} from "./audio-routing.mjs";

const profilerOutput = `
Audio:

    Devices:

        BlackHole 2ch:

          Input Channels: 2
          Manufacturer: Existential Audio Inc.
          Output Channels: 2
          Current SampleRate: 48000
          Transport: Virtual
          Input Source: Default
          Output Source: Default

        WH-1000XM3:

          Default Input Device: Yes
          Input Channels: 1
          Manufacturer: Apple Inc.
          Current SampleRate: 16000
          Transport: Bluetooth
          Input Source: Default
`;

test("parseSystemProfilerAudio extracts input-capable devices", () => {
  assert.deepEqual(parseSystemProfilerAudio(profilerOutput), [
    {
      name: "BlackHole 2ch",
      inputChannels: 2,
      outputChannels: 2,
      sampleRate: 48000,
      transport: "Virtual",
      defaultInput: false,
    },
    {
      name: "WH-1000XM3",
      inputChannels: 1,
      outputChannels: 0,
      sampleRate: 16000,
      transport: "Bluetooth",
      defaultInput: true,
    },
  ]);
});

test("buildAudioInputsPayload exposes scanned input devices as renderer JSON", () => {
  assert.deepEqual(buildAudioInputsPayload(profilerOutput), {
    devices: [
      {
        name: "BlackHole 2ch",
        inputChannels: 2,
        outputChannels: 2,
        sampleRate: 48000,
        transport: "Virtual",
        defaultInput: false,
      },
      {
        name: "WH-1000XM3",
        inputChannels: 1,
        outputChannels: 0,
        sampleRate: 16000,
        transport: "Bluetooth",
        defaultInput: true,
      },
    ],
  });
});

test("parseSoxStats extracts signal metrics", () => {
  assert.deepEqual(
    parseSoxStats(`
Samples read:             16000
Length (seconds):      1.000000
Maximum amplitude:     0.027161
RMS     amplitude:     0.002411
`),
    {
      samplesRead: 16000,
      lengthSeconds: 1,
      maximumAmplitude: 0.027161,
      rmsAmplitude: 0.002411,
    },
  );
});

test("classifySignal separates silent routes from active input", () => {
  assert.equal(classifySignal({ maximumAmplitude: 0, rmsAmplitude: 0 }), "silent");
  assert.equal(classifySignal({ maximumAmplitude: 0.003, rmsAmplitude: 0.0007 }), "low");
  assert.equal(classifySignal({ maximumAmplitude: 0.08, rmsAmplitude: 0.02 }), "active");
});

test("recommendRouting flags silent BlackHole as missing output route", () => {
  assert.deepEqual(
    recommendRouting([
      { device: "BlackHole 2ch", signal: "silent" },
      { device: "WH-1000XM3", signal: "low" },
    ]),
    {
      verdict: "route-output-to-virtual-input",
      reason: "BlackHole is installed but silent; route meeting/system output to BlackHole or a Multi-Output Device that includes it.",
    },
  );
});
