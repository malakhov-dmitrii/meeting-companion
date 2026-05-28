import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDeepgramListenUrl,
  parseDeepgramMessage,
} from "./deepgram-client.mjs";

test("buildDeepgramListenUrl targets raw 16k mono PCM with interim diarization", () => {
  const url = buildDeepgramListenUrl({
    model: "nova-3",
    language: "en-US",
    sampleRate: 16000,
    channels: 1,
  });

  assert.equal(url.origin, "wss://api.deepgram.com");
  assert.equal(url.pathname, "/v1/listen");
  assert.equal(url.searchParams.get("model"), "nova-3");
  assert.equal(url.searchParams.get("language"), "en-US");
  assert.equal(url.searchParams.get("encoding"), "linear16");
  assert.equal(url.searchParams.get("sample_rate"), "16000");
  assert.equal(url.searchParams.get("channels"), "1");
  assert.equal(url.searchParams.get("interim_results"), "true");
  assert.equal(url.searchParams.get("diarize"), "true");
  assert.equal(url.searchParams.get("smart_format"), "true");
});

test("parseDeepgramMessage converts final transcript results into session segments", () => {
  const segment = parseDeepgramMessage(
    JSON.stringify({
      type: "Results",
      start: 1.25,
      duration: 0.8,
      is_final: true,
      speech_final: true,
      channel: {
        alternatives: [
          {
            transcript: "We should ship the meeting companion first.",
            confidence: 0.93,
            words: [{ word: "We", speaker: 0 }],
          },
        ],
      },
    }),
    { sequence: 7, receivedAtMs: 1700000000000 },
  );

  assert.deepEqual(segment, {
    id: "dg-7",
    speaker: "Speaker 1",
    text: "We should ship the meeting companion first.",
    offsetMs: 1250,
    durationMs: 800,
    confidence: 0.93,
    isFinal: true,
    receivedAtMs: 1700000000000,
  });
});

test("parseDeepgramMessage ignores non-result and empty transcript frames", () => {
  assert.equal(parseDeepgramMessage(JSON.stringify({ type: "Metadata" })), null);
  assert.equal(
    parseDeepgramMessage(
      JSON.stringify({
        type: "Results",
        channel: { alternatives: [{ transcript: "   ", confidence: 0 }] },
      }),
    ),
    null,
  );
});
