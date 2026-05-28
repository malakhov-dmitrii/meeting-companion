#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export function formatTranscriptForTrayCopy(snapshot) {
  return (snapshot.segments ?? [])
    .map((segment) => {
      const offset = formatOffset(segment.offsetMs ?? 0);
      const speaker = segment.speaker && segment.speaker !== "Unknown" ? `${segment.speaker}: ` : "";
      return `[${offset}] ${speaker}${segment.text ?? ""}`.trim();
    })
    .filter(Boolean)
    .join("\n");
}

export function formatOffset(offsetMs) {
  const totalSeconds = Math.max(0, Math.floor(Number(offsetMs) / 1000));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export async function readSnapshotForTrayCopy(snapshotPath) {
  try {
    return JSON.parse(await readFile(snapshotPath, "utf8"));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { segments: [] };
    }
    throw error;
  }
}

async function copyToClipboard(text) {
  const child = spawn("pbcopy", { stdio: ["pipe", "ignore", "ignore"] });
  child.stdin.end(text);
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pbcopy exited with ${code}`));
    });
  });
}

async function main() {
  const snapshotPath = process.argv[2];
  if (!snapshotPath) {
    throw new Error("Usage: tray-copy.mjs <snapshot-path>");
  }
  const snapshot = await readSnapshotForTrayCopy(snapshotPath);
  await copyToClipboard(formatTranscriptForTrayCopy(snapshot));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
