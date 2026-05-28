export type MeetingStatus = 'idle' | 'active' | 'ended';
export type PermissionTarget = 'microphone' | 'screen-recording';
export type SpeakerName = 'Unknown' | `Speaker ${number}` | string;
export type ThemePreference = 'system' | 'light' | 'dark';
export type TranscriptLanguage = 'ru' | 'en-US';

export interface AudioInputOption {
  id: string;
  label: string;
  kind: 'default' | 'microphone' | 'virtual' | 'mixed';
  playbackSafe: boolean;
  warning?: string;
}

export interface AudioInputDevice {
  name: string;
  inputChannels: number;
  outputChannels?: number;
  sampleRate?: number;
  transport?: string;
  defaultInput?: boolean;
}

export interface ThemePreferenceOption {
  id: ThemePreference;
  label: string;
}

export interface TranscriptLanguageOption {
  id: TranscriptLanguage;
  label: string;
  shortLabel: string;
}

export interface MeetingSession {
  id: string;
  title: string;
  status: MeetingStatus;
  audioDevice?: string;
  language?: TranscriptLanguage;
}

export interface TranscriptSegment {
  id: string;
  speaker: SpeakerName;
  text: string;
  offsetMs: number;
  isFinal?: boolean;
}

export interface TranscriptSnapshot {
  segments: TranscriptSegment[];
  status?: 'starting' | 'listening' | 'audio_error' | 'error';
  error?: string;
}

export function transcriptSnapshotStatusLabel(
  snapshot: TranscriptSnapshot,
  audioInput: AudioInputOption,
): string | null {
  if (snapshot.status === 'audio_error') {
    return 'Audio error';
  }
  if (snapshot.status === 'error') {
    return 'Config error';
  }
  if (snapshot.status === 'listening') {
    return audioInput.kind === 'virtual' || audioInput.kind === 'mixed' ? 'System' : 'Recording';
  }
  return null;
}

export function emptyTranscriptMessage(
  snapshot: TranscriptSnapshot | null,
  sessionStatus: MeetingStatus,
): string {
  if (sessionStatus !== 'active') {
    return 'Press Start.';
  }
  if (snapshot?.status === 'audio_error') {
    return audioErrorMessage(snapshot.error);
  }
  if (snapshot?.status === 'error') {
    return isDeepgramConfigError(snapshot.error) ? 'Deepgram key missing.' : 'Transcription unavailable.';
  }
  return 'Listening.';
}

function audioErrorMessage(error?: string): string {
  if (/screen recording permission|screen & system audio recording|permission unavailable/i.test(error ?? '')) {
    return 'Screen & System Audio Recording is disabled for Meeting Companion.';
  }
  if (error) {
    return `Audio unavailable: ${error}`;
  }
  return 'Audio unavailable.';
}

export interface TranscriptBlock {
  id: string;
  speaker: SpeakerName;
  text: string;
  offsetMs: number;
  segmentCount: number;
  isFinal: boolean;
}

export interface MeetingNotes {
  summary: string;
  decisions: string[];
  actionItems: string[];
  risks: string[];
}

export interface OnboardingPermissionItem {
  id: PermissionTarget;
  label: string;
  reason: string;
}

export const onboardingPermissionItems: OnboardingPermissionItem[] = [
  {
    id: 'microphone',
    label: 'Microphone',
    reason: 'Needed for your voice and room audio.',
  },
  {
    id: 'screen-recording',
    label: 'System audio',
    reason: 'Needed for YouTube, calls, and shared playback.',
  },
];

const defaultSystemAudioInput: AudioInputOption = {
  id: 'mic-system',
  label: 'Default input + system',
  kind: 'mixed',
  playbackSafe: true,
  warning: 'Captures default input plus macOS system audio. macOS Screen Recording permission may be required.',
};

const systemAudioOnlyInput: AudioInputOption = {
  id: 'screen-loopback',
  label: 'System audio',
  kind: 'virtual',
  playbackSafe: true,
  warning: 'Captures macOS system audio directly; use this for YouTube-only transcription.',
};

const defaultAudioInput: AudioInputOption = {
  id: 'default',
  label: 'Default input',
  kind: 'default',
  playbackSafe: true,
};

export const audioInputOptions: AudioInputOption[] = [
  defaultSystemAudioInput,
  systemAudioOnlyInput,
  {
    id: 'mic-system:MacBook Pro Microphone',
    label: 'MacBook Pro Microphone + system',
    kind: 'mixed',
    playbackSafe: true,
    warning: 'Captures MacBook Pro Microphone plus macOS system audio. macOS Screen Recording permission may be required.',
  },
  {
    id: 'mic-system:WH-1000XM3',
    label: 'WH-1000XM3 + system',
    kind: 'mixed',
    playbackSafe: false,
    warning: 'Captures WH-1000XM3 plus macOS system audio. Using the WH microphone can switch headphones into call-quality playback.',
  },
  defaultAudioInput,
  { id: 'MacBook Pro Microphone', label: 'MacBook Pro Microphone', kind: 'microphone', playbackSafe: true },
  {
    id: 'WH-1000XM3',
    label: 'WH-1000XM3',
    kind: 'microphone',
    playbackSafe: false,
    warning: 'Using the WH microphone can switch headphones into call-quality playback.',
  },
  {
    id: 'BlackHole 2ch',
    label: 'BlackHole 2ch',
    kind: 'virtual',
    playbackSafe: true,
    warning: 'Legacy virtual input. Only works after routing output to BlackHole 2ch.',
  },
  {
    id: 'Background Music',
    label: 'System audio (Background Music)',
    kind: 'virtual',
    playbackSafe: true,
    warning: 'Route app audio through Background Music first; otherwise this input can be silent.',
  },
];

export function buildAudioInputOptions(devices: AudioInputDevice[]): AudioInputOption[] {
  if (devices.length === 0) {
    return audioInputOptions;
  }

  const scannedInputs = dedupeAudioInputOptions(
    devices
      .filter((device) => device.name.trim().length > 0 && device.inputChannels > 0)
      .map(audioInputOptionFromDevice),
  );
  const scannedMicrophones = scannedInputs.filter((source) => source.kind === 'microphone');
  const scannedVirtualInputs = scannedInputs.filter((source) => source.kind === 'virtual');

  return dedupeAudioInputOptions([
    defaultSystemAudioInput,
    systemAudioOnlyInput,
    ...scannedMicrophones.map(systemAudioOptionForInput),
    defaultAudioInput,
    ...scannedMicrophones,
    ...scannedVirtualInputs,
  ]);
}

function audioInputOptionFromDevice(device: AudioInputDevice): AudioInputOption {
  const kind = isVirtualAudioDevice(device) ? 'virtual' : 'microphone';
  const playbackSafe = isPlaybackSafeDevice(device);
  return {
    id: device.name,
    label: device.defaultInput ? `${device.name} (default)` : device.name,
    kind,
    playbackSafe,
    warning: audioDeviceWarning(device, kind),
  };
}

function systemAudioOptionForInput(input: AudioInputOption): AudioInputOption {
  return {
    id: `mic-system:${input.id}`,
    label: `${input.label.replace(' (default)', '')} + system`,
    kind: 'mixed',
    playbackSafe: input.playbackSafe,
    warning: input.warning
      ? `Captures ${input.label.replace(' (default)', '')} plus macOS system audio. ${input.warning}`
      : `Captures ${input.label.replace(' (default)', '')} plus macOS system audio. macOS Screen Recording permission may be required.`,
  };
}

function isVirtualAudioDevice(device: AudioInputDevice): boolean {
  return /virtual/i.test(device.transport ?? '') || /blackhole|background music/i.test(device.name);
}

function isPlaybackSafeDevice(device: AudioInputDevice): boolean {
  return !/bluetooth/i.test(device.transport ?? '') && !/WH-1000XM/i.test(device.name);
}

function audioDeviceWarning(device: AudioInputDevice, kind: AudioInputOption['kind']): string | undefined {
  if (!isPlaybackSafeDevice(device)) {
    return 'Using this Bluetooth microphone can switch headphones into call-quality playback.';
  }
  if (kind === 'virtual') {
    return `Route app audio through ${device.name} first; otherwise this input can be silent.`;
  }
  return undefined;
}

function dedupeAudioInputOptions(options: AudioInputOption[]): AudioInputOption[] {
  const seen = new Set<string>();
  return options.filter((option) => {
    if (seen.has(option.id)) {
      return false;
    }
    seen.add(option.id);
    return true;
  });
}

export const recommendedAudioInputId = audioInputOptions.find((source) => source.playbackSafe)?.id ?? 'default';
export const defaultTranscriptLanguage: TranscriptLanguage = 'ru';

export const transcriptLanguageOptions: TranscriptLanguageOption[] = [
  { id: 'ru', label: 'Russian', shortLabel: 'RU' },
  { id: 'en-US', label: 'English', shortLabel: 'EN' },
];

export const themePreferenceOptions: ThemePreferenceOption[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export function audioInputLabel(id: string, options: AudioInputOption[] = audioInputOptions): string {
  return options.find((source) => source.id === id)?.label ?? fallbackAudioInput(options).label;
}

export function themePreferenceLabel(id: string): string {
  return themePreferenceOptions.find((theme) => theme.id === id)?.label ?? themePreferenceOptions[0].label;
}

export function deepgramApiKeyStatusLabel(configured: boolean): string {
  return configured ? 'Configured' : 'Not configured';
}

export function audioInputWarning(id: string, options: AudioInputOption[] = audioInputOptions): string | null {
  return options.find((source) => source.id === id)?.warning ?? null;
}

function fallbackAudioInput(options: AudioInputOption[] = audioInputOptions): AudioInputOption {
  return options.find((source) => source.id === 'default') ?? options[0] ?? defaultAudioInput;
}

export function appendTranscriptSegments(
  current: TranscriptSegment[],
  next: TranscriptSegment[],
): TranscriptSegment[] {
  if (next.length === 0) {
    return current;
  }

  const nextFinalSegments = next.filter((segment) => segment.isFinal !== false);
  const nextInterimSegment = latestInterimSegment(next);
  const merged = current.filter((segment) => segment.isFinal !== false);
  const seen = new Set(merged.map((segment) => segment.id));

  for (const segment of nextFinalSegments) {
    if (seen.has(segment.id)) {
      continue;
    }
    seen.add(segment.id);
    merged.push(segment);
  }

  if (nextInterimSegment && !seen.has(nextInterimSegment.id)) {
    merged.push(nextInterimSegment);
  }

  return merged;
}

function latestInterimSegment(segments: TranscriptSegment[]): TranscriptSegment | undefined {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (segments[index].isFinal === false) {
      return segments[index];
    }
  }
  return undefined;
}

export function compactTranscriptSegments(segments: TranscriptSegment[]): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  const lastOffsets: number[] = [];

  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text) {
      continue;
    }

    const previous = blocks.at(-1);
    const previousLastOffset = lastOffsets.at(-1);
    const gapMs = previousLastOffset === undefined ? Number.POSITIVE_INFINITY : segment.offsetMs - previousLastOffset;

    if (
      segment.isFinal !== false &&
      previous &&
      previous.isFinal &&
      previous.speaker === segment.speaker &&
      gapMs >= 0 &&
      gapMs <= transcriptBlockMergeGapMs &&
      previous.text.length + text.length <= maxTranscriptBlockCharacters
    ) {
      previous.text = joinTranscriptText(previous.text, text);
      previous.segmentCount += 1;
      lastOffsets[lastOffsets.length - 1] = segment.offsetMs;
      continue;
    }

    blocks.push({
      id: segment.id,
      speaker: segment.speaker,
      text,
      offsetMs: segment.offsetMs,
      segmentCount: 1,
      isFinal: segment.isFinal !== false,
    });
    lastOffsets.push(segment.offsetMs);
  }

  return blocks;
}

export function formatTranscriptForCopy(segments: TranscriptSegment[]): string {
  return compactTranscriptSegments(segments)
    .map((block) => {
      const speaker = block.speaker === 'Unknown' ? '' : `${block.speaker}: `;
      return `[${formatOffset(block.offsetMs)}] ${speaker}${block.text}`;
    })
    .join('\n');
}

export function generateNotes(segments: TranscriptSegment[]): MeetingNotes {
  const speakers = new Set(segments.map((segment) => segment.speaker));
  return {
    summary: `${segments.length} transcript segments captured across ${speakers.size} speakers.`,
    decisions: extractPrefixedItems(segments, 'Decision:'),
    actionItems: extractPrefixedItems(segments, 'Action:'),
    risks: extractPrefixedItems(segments, 'Risk:'),
  };
}

export function buildAssistantAnswer(question: string, segments: TranscriptSegment[]): string {
  const normalizedQuestion = question.toLowerCase();
  if (normalizedQuestion.includes('decide') || normalizedQuestion.includes('decision')) {
    const decision = extractPrefixedItems(segments, 'Decision:')[0];
    return decision ? `Decision found: ${decision}` : 'No explicit decision has been captured yet.';
  }

  if (normalizedQuestion.includes('action') || normalizedQuestion.includes('next')) {
    const action = extractPrefixedItems(segments, 'Action:')[0];
    return action ? `Action item found: ${action}` : 'No explicit action item has been captured yet.';
  }

  return segments.length > 0
    ? `Current meeting context has ${segments.length} transcript segments.`
    : 'No transcript context has been captured yet.';
}

function extractPrefixedItems(segments: TranscriptSegment[], prefix: string): string[] {
  return segments
    .map((segment) => segment.text.trim())
    .filter((text) => text.startsWith(prefix))
    .map((text) => text.slice(prefix.length).trim());
}

function isDeepgramConfigError(error?: string): boolean {
  return error?.includes('DEEPGRAM') ?? false;
}

const transcriptBlockMergeGapMs = 30_000;
const maxTranscriptBlockCharacters = 320;

function joinTranscriptText(previous: string, next: string): string {
  if (!previous) return next;
  if (!next) return previous;
  if (/^[,.;:!?]/.test(next)) {
    return `${previous}${next}`;
  }
  return `${previous} ${next}`;
}

function formatOffset(offsetMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(offsetMs / 1000));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}
