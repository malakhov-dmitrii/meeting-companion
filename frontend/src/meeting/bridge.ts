import type {
  AudioInputOption,
  AudioInputDevice,
  MeetingSession,
  PermissionTarget,
  TranscriptLanguage,
  TranscriptSnapshot,
} from './domain.js';

export interface NativeMeetingSessionEvent {
  session: MeetingSession;
  source: 'tray';
}

export interface SaveMeetingResult {
  path: string;
  publicDirectory?: string;
  saved: true;
}

export interface OpenRecordingsFolderResult {
  opened: true;
  path: string;
}

export interface DeepgramConfigStatus {
  configured: boolean;
  configPath: string;
}

export interface SaveDeepgramConfigResult extends DeepgramConfigStatus {
  saved: true;
}

interface ZeroRuntime {
  invoke(command: string, payload?: unknown): Promise<unknown>;
  on?(name: string, callback: (detail: unknown) => void): () => void;
  off?(name: string, callback: (detail: unknown) => void): void;
}

interface WindowWithZero extends Window {
  zero?: ZeroRuntime;
}

function runtime(): ZeroRuntime {
  const zero = (window as WindowWithZero).zero;
  if (!zero) {
    throw new Error('Zero Native bridge is unavailable');
  }
  return zero;
}

async function invoke<T>(command: string, payload?: unknown): Promise<T> {
  return (await runtime().invoke(command, payload)) as T;
}

export function startMeeting(audioInput: AudioInputOption, language: TranscriptLanguage): Promise<MeetingSession> {
  return invoke<MeetingSession>('meeting.start', { audioDevice: audioInput.id, language });
}

export function getAudioInputs(): Promise<{ devices: AudioInputDevice[] }> {
  return invoke<{ devices: AudioInputDevice[] }>('meeting.audio.inputs', {});
}

export function stopMeeting(): Promise<MeetingSession> {
  return invoke<MeetingSession>('meeting.stop', {});
}

export function getMeetingStatus(): Promise<MeetingSession> {
  return invoke<MeetingSession>('meeting.status', {});
}

export function pollTranscript(): Promise<TranscriptSnapshot> {
  return invoke<TranscriptSnapshot>('meeting.transcript.poll', {});
}

export function openPermissionSettings(target: PermissionTarget): Promise<{ opened: true; granted: boolean }> {
  return invoke<{ opened: true; granted: boolean }>('meeting.permissions.open', { target });
}

export function openRecordingsFolder(): Promise<OpenRecordingsFolderResult> {
  return invoke<OpenRecordingsFolderResult>('meeting.recordings.open', {});
}

export function getDeepgramConfigStatus(): Promise<DeepgramConfigStatus> {
  return invoke<DeepgramConfigStatus>('meeting.deepgram.status', {});
}

export function saveDeepgramApiKey(apiKey: string): Promise<SaveDeepgramConfigResult> {
  return invoke<SaveDeepgramConfigResult>('meeting.deepgram.save', { apiKey });
}

export function saveMeeting(): Promise<SaveMeetingResult> {
  return invoke<SaveMeetingResult>('meeting.save', {});
}

export function onMeetingSessionEvent(handler: (event: NativeMeetingSessionEvent) => void): () => void {
  const zero = (window as WindowWithZero).zero;
  if (zero?.on) {
    return zero.on('meeting.session', (detail) => handler(detail as NativeMeetingSessionEvent));
  }

  const listener = (event: Event) => {
    handler((event as CustomEvent<NativeMeetingSessionEvent>).detail);
  };
  window.addEventListener('zero-native:meeting.session', listener);
  return () => window.removeEventListener('zero-native:meeting.session', listener);
}
