export const DEEPGRAM_LISTEN_BASE_URL = "wss://api.deepgram.com/v1/listen";

export function buildDeepgramListenUrl({
  model = "nova-3",
  language = "en-US",
  sampleRate = 16000,
  channels = 1,
} = {}) {
  const url = new URL(DEEPGRAM_LISTEN_BASE_URL);
  url.searchParams.set("model", model);
  url.searchParams.set("language", language);
  url.searchParams.set("encoding", "linear16");
  url.searchParams.set("sample_rate", String(sampleRate));
  url.searchParams.set("channels", String(channels));
  url.searchParams.set("interim_results", "true");
  url.searchParams.set("diarize", "true");
  url.searchParams.set("smart_format", "true");
  url.searchParams.set("utterance_end_ms", "1000");
  return url;
}

export function parseDeepgramMessage(rawMessage, options = {}) {
  const response =
    typeof rawMessage === "string" ? JSON.parse(rawMessage) : rawMessage;

  if (response?.type !== "Results") {
    return null;
  }

  const alternative = response.channel?.alternatives?.[0];
  const text = alternative?.transcript?.trim();
  if (!text) {
    return null;
  }

  const sequence = options.sequence ?? 0;
  const firstSpeaker = alternative.words?.find(
    (word) => word.speaker !== undefined && word.speaker !== null,
  )?.speaker;

  return {
    id: `dg-${sequence}`,
    speaker: formatSpeakerLabel(firstSpeaker),
    text,
    offsetMs: secondsToMilliseconds(response.start),
    durationMs: secondsToMilliseconds(response.duration),
    confidence: alternative.confidence ?? null,
    isFinal: Boolean(response.is_final),
    receivedAtMs: options.receivedAtMs ?? Date.now(),
  };
}

function formatSpeakerLabel(speaker) {
  if (speaker === undefined || speaker === null) {
    return "Unknown";
  }
  const numericSpeaker = Number(speaker);
  if (Number.isFinite(numericSpeaker)) {
    return `Speaker ${numericSpeaker + 1}`;
  }
  return `Speaker ${String(speaker)}`;
}

export function connectDeepgram({ apiKey, url, WebSocketImpl }) {
  if (!apiKey) {
    throw new Error("DEEPGRAM_API_KEY or MEETING_COMPANION_DEEPGRAM_API_KEY is required");
  }
  if (typeof WebSocketImpl !== "function") {
    throw new Error("A WebSocket implementation with header support is required");
  }

  return new WebSocketImpl(url.toString(), {
    headers: { Authorization: `Token ${apiKey}` },
  });
}

function secondsToMilliseconds(value) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return 0;
  }
  return Math.round(value * 1000);
}
