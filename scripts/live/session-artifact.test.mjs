import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  createSessionArtifact,
  readSessionIndex,
  writeSessionArtifact,
} from "./session-artifact.mjs";

test("createSessionArtifact keeps live transcript and final notes together", () => {
  const artifact = createSessionArtifact({
    id: "session-1",
    title: "Customer discovery",
    startedAt: "2026-05-15T10:00:00.000Z",
    endedAt: "2026-05-15T10:05:00.000Z",
    audio: { kind: "mixed", label: "Mic + system" },
    language: "ru",
    segments: [
      {
        id: "dg-1",
        speaker: "Speaker 1",
        text: "We need meeting notes.",
        offsetMs: 1200,
        durationMs: 500,
        confidence: 0.9,
        isFinal: true,
        receivedAtMs: 1700000000000,
      },
    ],
  });

  assert.equal(artifact.version, 1);
  assert.equal(artifact.session.id, "session-1");
  assert.deepEqual(artifact.session.audio, { kind: "mixed", label: "Mic + system" });
  assert.equal(artifact.session.language, "ru");
  assert.equal(artifact.transcript.segments.length, 1);
  assert.equal(artifact.notes.summary, "1 final transcript segment captured.");
  assert.deepEqual(artifact.notes.actionItems, ["We need meeting notes."]);
});

test("createSessionArtifact retains interim transcript when Deepgram does not finalize", () => {
  const artifact = createSessionArtifact({
    id: "session-interim",
    title: "Interim proof",
    startedAt: "2026-05-15T10:00:00.000Z",
    endedAt: "2026-05-15T10:01:00.000Z",
    segments: [
      {
        id: "dg-4",
        speaker: "Unknown",
        text: "Meeting companion Deepgram live proof action item. Write the session artifact.",
        offsetMs: 0,
        durationMs: 4096,
        confidence: 0.93,
        isFinal: false,
        receivedAtMs: 1700000000000,
      },
    ],
  });

  assert.equal(artifact.transcript.segments.length, 1);
  assert.equal(
    artifact.notes.summary,
    "0 final transcript segments captured; 1 interim segment retained.",
  );
  assert.deepEqual(artifact.notes.actionItems, [
    "Meeting companion Deepgram live proof action item. Write the session artifact.",
  ]);
});

test("writeSessionArtifact persists pretty JSON to disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "meeting-artifact-"));
  try {
    const artifact = createSessionArtifact({
      id: "session-2",
      title: "Live proof",
      startedAt: "2026-05-15T10:00:00.000Z",
      endedAt: "2026-05-15T10:01:00.000Z",
      segments: [],
    });

    const path = await writeSessionArtifact(dir, artifact);
    const json = JSON.parse(await readFile(path, "utf8"));
    const index = await readSessionIndex(dir);

    assert.match(path, /session-2\.json$/);
    assert.equal(json.session.title, "Live proof");
    assert.deepEqual(json.transcript.segments, []);
    assert.deepEqual(index, [
      {
        id: "session-2",
        title: "Live proof",
        startedAt: "2026-05-15T10:00:00.000Z",
        endedAt: "2026-05-15T10:01:00.000Z",
        path,
        segmentCount: 0,
        summary: "0 final transcript segments captured.",
      },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("writeSessionArtifact mirrors a readable transcript and audio into a public session folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "meeting-artifact-"));
  const publicDir = await mkdtemp(join(tmpdir(), "meeting-public-artifact-"));
  try {
    const audioPath = join(dir, "session-public.wav");
    await writeFile(audioPath, Buffer.from("fake wav bytes"));
    const artifact = createSessionArtifact({
      id: "session-public",
      title: "Customer discovery",
      startedAt: "2026-05-15T10:00:00.000Z",
      endedAt: "2026-05-15T10:01:00.000Z",
      audio: {
        source: "Mic + system",
        recording: {
          path: audioPath,
          format: "wav",
          sampleRate: 16000,
          channels: 1,
          encoding: "pcm_s16le",
          bytes: 14,
        },
      },
      segments: [
        {
          id: "dg-1",
          speaker: "Speaker 1",
          text: "We need the transcript in Documents.",
          offsetMs: 1200,
          durationMs: 500,
          confidence: 0.9,
          isFinal: true,
          receivedAtMs: 1700000000000,
        },
      ],
    });

    await writeSessionArtifact(dir, artifact, { publicDirectory: publicDir });

    const publicSessionDir = join(publicDir, "session-public");
    const transcript = await readFile(join(publicSessionDir, "transcript.txt"), "utf8");
    const publicArtifact = JSON.parse(await readFile(join(publicSessionDir, "session.json"), "utf8"));
    const publicAudio = await readFile(join(publicSessionDir, "audio.wav"));

    assert.match(transcript, /Customer discovery/);
    assert.match(transcript, /\[00:01\] Speaker 1: We need the transcript in Documents\./);
    assert.equal(publicArtifact.session.id, "session-public");
    assert.equal(publicArtifact.session.audio.recording.path, join(publicSessionDir, "audio.wav"));
    assert.deepEqual(publicAudio, Buffer.from("fake wav bytes"));
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(publicDir, { recursive: true, force: true });
  }
});
