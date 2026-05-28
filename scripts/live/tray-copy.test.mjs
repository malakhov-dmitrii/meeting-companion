import assert from "node:assert/strict";
import test from "node:test";

import {
  formatOffset,
  formatTranscriptForTrayCopy,
  readSnapshotForTrayCopy,
} from "./tray-copy.mjs";

test("formatOffset renders compact recording timestamps", () => {
  assert.equal(formatOffset(0), "00:00");
  assert.equal(formatOffset(65_000), "01:05");
});

test("formatTranscriptForTrayCopy keeps speaker labels and timestamps", () => {
  assert.equal(
    formatTranscriptForTrayCopy({
      segments: [
        { speaker: "Speaker 1", text: "Hello.", offsetMs: 1000 },
        { speaker: "Unknown", text: "System audio continues.", offsetMs: 2500 },
      ],
    }),
    "[00:01] Speaker 1: Hello.\n[00:02] System audio continues.",
  );
});

test("readSnapshotForTrayCopy treats missing live snapshot as an empty transcript", async () => {
  assert.deepEqual(await readSnapshotForTrayCopy(".local/does-not-exist.snapshot.json"), {
    segments: [],
  });
});
