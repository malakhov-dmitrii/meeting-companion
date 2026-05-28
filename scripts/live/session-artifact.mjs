import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";

export function createSessionArtifact({
  id,
  title,
  startedAt,
  endedAt,
  segments,
  audio,
  language,
}) {
  const finalSegments = segments.filter((segment) => segment.isFinal);
  const noteSourceSegments = finalSegments.length > 0 ? finalSegments : segments;

  return {
    version: 1,
    session: {
      id,
      title,
      startedAt,
      endedAt,
      source: "sox-deepgram-live",
      audio,
      language,
    },
    transcript: {
      provider: "deepgram",
      sampleRate: 16000,
      channels: 1,
      segments,
    },
    notes: {
      summary: buildSummary(finalSegments.length, segments.length),
      actionItems: extractActionItems(noteSourceSegments),
      decisions: extractMatchingLines(noteSourceSegments, /\b(decision|decide|decided)\b/i),
      risks: extractMatchingLines(noteSourceSegments, /\b(risk|blocker|problem)\b/i),
    },
  };
}

export async function writeSessionArtifact(directory, artifact, options = {}) {
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${artifact.session.id}.json`);
  await writeFile(path, `${JSON.stringify(artifact, null, 2)}\n`, "utf8");
  await appendSessionIndexEntry(directory, artifact, path);
  if (options.publicDirectory) {
    await writePublicSessionArtifacts(options.publicDirectory, artifact);
  }
  return path;
}

export async function readSessionIndex(directory) {
  const path = join(directory, "sessions.jsonl");
  try {
    const content = await readFile(path, "utf8");
    return content
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function appendSessionIndexEntry(directory, artifact, path) {
  const entry = {
    id: artifact.session.id,
    title: artifact.session.title,
    startedAt: artifact.session.startedAt,
    endedAt: artifact.session.endedAt,
    path,
    segmentCount: artifact.transcript.segments.length,
    summary: artifact.notes.summary,
  };
  await writeFile(join(directory, "sessions.jsonl"), `${JSON.stringify(entry)}\n`, {
    encoding: "utf8",
    flag: "a",
  });
}

async function writePublicSessionArtifacts(directory, artifact) {
  const sessionDirectory = join(directory, safePathSegment(artifact.session.id));
  await mkdir(sessionDirectory, { recursive: true });

  const publicArtifact = cloneJson(artifact);
  const publicAudioPath = await copyPublicAudio(sessionDirectory, artifact);
  if (publicAudioPath) {
    publicArtifact.session.audio.recording.path = publicAudioPath;
  }

  const artifactPath = join(sessionDirectory, "session.json");
  const transcriptPath = join(sessionDirectory, "transcript.txt");
  await writeFile(transcriptPath, formatTranscriptText(publicArtifact), "utf8");
  await writeFile(artifactPath, `${JSON.stringify(publicArtifact, null, 2)}\n`, "utf8");
  await appendSessionIndexEntry(directory, publicArtifact, artifactPath);
  return { sessionDirectory, artifactPath, transcriptPath, audioPath: publicAudioPath };
}

async function copyPublicAudio(sessionDirectory, artifact) {
  const recording = artifact.session.audio?.recording;
  const sourcePath = recording?.path;
  if (!sourcePath) return null;

  const extension = extname(sourcePath) || ".wav";
  const audioPath = join(sessionDirectory, `audio${extension}`);
  try {
    await copyFile(sourcePath, audioPath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  return audioPath;
}

function formatTranscriptText(artifact) {
  const lines = [
    "Meeting Companion",
    `Title: ${artifact.session.title ?? artifact.session.id}`,
    `Session: ${artifact.session.id}`,
  ];
  if (artifact.session.startedAt) lines.push(`Started: ${artifact.session.startedAt}`);
  if (artifact.session.endedAt) lines.push(`Ended: ${artifact.session.endedAt}`);
  lines.push("", "Transcript");

  if (artifact.transcript.segments.length === 0) {
    lines.push("(No transcript segments captured.)");
  } else {
    for (const segment of artifact.transcript.segments) {
      lines.push(`[${formatOffset(segment.offsetMs)}] ${segment.speaker ?? "Unknown"}: ${segment.text}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function formatOffset(offsetMs = 0) {
  const totalSeconds = Math.max(0, Math.floor(offsetMs / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function safePathSegment(value) {
  const segment = String(value ?? "session").replace(/[^a-zA-Z0-9._-]/g, "_");
  return segment.length > 0 ? segment : "session";
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function extractActionItems(finalSegments) {
  const explicit = extractMatchingLines(
    finalSegments,
    /\b(action|todo|follow up|need to|we need)\b/i,
  );
  if (explicit.length > 0) {
    return explicit;
  }
  return finalSegments.slice(0, 3).map((segment) => segment.text);
}

function extractMatchingLines(finalSegments, pattern) {
  return finalSegments
    .map((segment) => segment.text)
    .filter((text) => pattern.test(text));
}

function buildSummary(finalCount, totalCount) {
  const finalSummary = `${finalCount} final transcript segment${finalCount === 1 ? "" : "s"} captured.`;
  if (finalCount > 0 || totalCount === 0) {
    return finalSummary;
  }
  return `${finalSummary.slice(0, -1)}; ${totalCount} interim segment${totalCount === 1 ? "" : "s"} retained.`;
}
