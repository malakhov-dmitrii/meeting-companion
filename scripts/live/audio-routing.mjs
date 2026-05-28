#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function parseSystemProfilerAudio(output) {
  const devices = [];
  let current = null;

  for (const rawLine of output.split("\n")) {
    const line = rawLine.trimEnd();
    const deviceMatch = line.match(/^ {8}(.+):$/);
    if (deviceMatch) {
      if (current?.inputChannels > 0) {
        devices.push(current);
      }
      current = {
        name: deviceMatch[1],
        inputChannels: 0,
        outputChannels: 0,
        sampleRate: 0,
        transport: "Unknown",
        defaultInput: false,
      };
      continue;
    }

    if (!current) {
      continue;
    }

    const value = valueAfterColon(line);
    if (line.includes("Default Input Device:")) current.defaultInput = value === "Yes";
    if (line.includes("Input Channels:")) current.inputChannels = Number(value);
    if (line.includes("Output Channels:")) current.outputChannels = Number(value);
    if (line.includes("Current SampleRate:")) current.sampleRate = Number(value);
    if (line.includes("Transport:")) current.transport = value;
  }

  if (current?.inputChannels > 0) {
    devices.push(current);
  }

  return devices;
}

export function buildAudioInputsPayload(systemProfilerOutput) {
  return { devices: parseSystemProfilerAudio(systemProfilerOutput) };
}

export function parseSoxStats(output) {
  return {
    samplesRead: numberAfterLabel(output, "Samples read"),
    lengthSeconds: numberAfterLabel(output, "Length (seconds)"),
    maximumAmplitude: numberAfterLabel(output, "Maximum amplitude"),
    rmsAmplitude: numberAfterLabel(output, "RMS     amplitude"),
  };
}

export function classifySignal(stats) {
  if (stats.maximumAmplitude === 0 && stats.rmsAmplitude === 0) {
    return "silent";
  }
  if (stats.maximumAmplitude < 0.02 || stats.rmsAmplitude < 0.002) {
    return "low";
  }
  return "active";
}

export function recommendRouting(measurements) {
  const blackHole = measurements.find((item) => item.device === "BlackHole 2ch");
  if (blackHole?.signal === "silent") {
    return {
      verdict: "route-output-to-virtual-input",
      reason: "BlackHole is installed but silent; route meeting/system output to BlackHole or a Multi-Output Device that includes it.",
    };
  }

  const active = measurements.find((item) => item.signal === "active");
  if (active) {
    return {
      verdict: "ready",
      reason: `${active.device} has an active input signal.`,
    };
  }

  return {
    verdict: "speak-or-route-audio",
    reason: "Inputs are present but only silent/low signal was measured.",
  };
}

export async function runAudioRoutingDiagnostic({
  outputPath = ".local/audio-routing-report.json",
  devicesToMeasure,
} = {}) {
  const { stdout } = await execFileAsync("system_profiler", ["SPAudioDataType"]);
  const inputDevices = parseSystemProfilerAudio(stdout);
  const measurementTargets =
    devicesToMeasure ?? inputDevices.map((device) => device.name).filter((name) => name !== "iPhone (Dmitrii) Microphone");
  const measurements = [];

  for (const device of measurementTargets) {
    measurements.push(await measureDevice(device));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    inputDevices,
    measurements,
    recommendation: recommendRouting(measurements),
  };
  const path = resolve(outputPath);
  await mkdir(resolve(outputPath, ".."), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return { path, report };
}

export async function listAudioInputs() {
  const { stdout } = await execFileAsync("system_profiler", ["SPAudioDataType"]);
  return buildAudioInputsPayload(stdout);
}

async function measureDevice(device) {
  try {
    const args =
      device === "default"
        ? ["-q", "-d", "-n", "trim", "0", "1", "stat"]
        : ["-q", "-t", "coreaudio", device, "-n", "trim", "0", "1", "stat"];
    const { stderr } = await execFileAsync("sox", args, { timeout: 2500 });
    const stats = parseSoxStats(stderr);
    return { device, stats, signal: classifySignal(stats) };
  } catch (error) {
    return {
      device,
      error: error instanceof Error ? error.message : String(error),
      signal: "unavailable",
    };
  }
}

function numberAfterLabel(output, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = output.match(new RegExp(`${escaped}:\\s+([0-9.]+)`));
  return match ? Number(match[1]) : 0;
}

function valueAfterColon(line) {
  return line.slice(line.indexOf(":") + 1).trim();
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const listInputsJson = process.argv.includes("--list-inputs-json");
  const command = listInputsJson ? listAudioInputs() : runAudioRoutingDiagnostic();
  command
    .then((result) => {
      if (listInputsJson) {
        console.log(JSON.stringify(result));
        return;
      }
      console.log(`Audio routing report: ${result.path}`);
      console.log(`${result.report.recommendation.verdict}: ${result.report.recommendation.reason}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
