import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendTranscriptSegments,
  audioInputLabel,
  audioInputOptions,
  audioInputWarning,
  buildAssistantAnswer,
  buildAudioInputOptions,
  compactTranscriptSegments,
  defaultTranscriptLanguage,
  deepgramApiKeyStatusLabel,
  emptyTranscriptMessage,
  formatTranscriptForCopy,
  recommendedAudioInputId,
  generateNotes,
  onboardingPermissionItems,
  transcriptSnapshotStatusLabel,
  themePreferenceLabel,
  themePreferenceOptions,
  transcriptLanguageOptions,
  type TranscriptSnapshot,
  type TranscriptSegment,
} from './domain.js';

test('appendTranscriptSegments deduplicates by segment id and preserves order', () => {
  const current: TranscriptSegment[] = [
    { id: 'seg-1', speaker: 'Alex', text: 'We need a meeting memory app.', offsetMs: 1000 },
  ];
  const next: TranscriptSegment[] = [
    { id: 'seg-1', speaker: 'Alex', text: 'We need a meeting memory app.', offsetMs: 1000 },
    { id: 'seg-2', speaker: 'Sam', text: 'The overlay is not required for v1.', offsetMs: 2400 },
  ];

  assert.deepEqual(appendTranscriptSegments(current, next), [
    { id: 'seg-1', speaker: 'Alex', text: 'We need a meeting memory app.', offsetMs: 1000 },
    { id: 'seg-2', speaker: 'Sam', text: 'The overlay is not required for v1.', offsetMs: 2400 },
  ]);
});

test('appendTranscriptSegments replaces the active interim segment but keeps it copyable', () => {
  const current: TranscriptSegment[] = [
    { id: 'final-1', speaker: 'Unknown', text: 'YouTube intro.', offsetMs: 1000, isFinal: true },
    { id: 'interim-1', speaker: 'Unknown', text: 'current thought', offsetMs: 3000, isFinal: false },
  ];
  const next: TranscriptSegment[] = [
    { id: 'final-1', speaker: 'Unknown', text: 'YouTube intro.', offsetMs: 1000, isFinal: true },
    { id: 'interim-2', speaker: 'Unknown', text: 'current thought keeps growing', offsetMs: 3000, isFinal: false },
  ];

  assert.deepEqual(appendTranscriptSegments(current, next), [
    { id: 'final-1', speaker: 'Unknown', text: 'YouTube intro.', offsetMs: 1000, isFinal: true },
    { id: 'interim-2', speaker: 'Unknown', text: 'current thought keeps growing', offsetMs: 3000, isFinal: false },
  ]);
});

test('generateNotes extracts summary, decisions, action items, and risks from transcript context', () => {
  const notes = generateNotes([
    { id: 'seg-1', speaker: 'Alex', text: 'Decision: ship the compact meeting companion as its own app.', offsetMs: 1000 },
    { id: 'seg-2', speaker: 'Sam', text: 'Action: verify tray controls against a live recording.', offsetMs: 2000 },
    { id: 'seg-3', speaker: 'Alex', text: 'Risk: permissions onboarding may still need a native naming pass.', offsetMs: 3000 },
  ]);

  assert.equal(notes.summary, '3 transcript segments captured across 2 speakers.');
  assert.deepEqual(notes.decisions, ['ship the compact meeting companion as its own app.']);
  assert.deepEqual(notes.actionItems, ['verify tray controls against a live recording.']);
  assert.deepEqual(notes.risks, ['permissions onboarding may still need a native naming pass.']);
});

test('buildAssistantAnswer answers from meeting context', () => {
  const answer = buildAssistantAnswer('What did we decide?', [
    { id: 'seg-1', speaker: 'Alex', text: 'Decision: ship a visible meeting companion.', offsetMs: 1000 },
  ]);

  assert.equal(answer, 'Decision found: ship a visible meeting companion.');
});

test('audioInputOptions exposes current local meeting source candidates', () => {
  assert.deepEqual(audioInputOptions.map((source) => source.id), [
    'mic-system',
    'screen-loopback',
    'mic-system:MacBook Pro Microphone',
    'mic-system:WH-1000XM3',
    'default',
    'MacBook Pro Microphone',
    'WH-1000XM3',
    'BlackHole 2ch',
    'Background Music',
  ]);
  assert.equal(audioInputLabel('WH-1000XM3'), 'WH-1000XM3');
  assert.equal(audioInputLabel('missing-device'), 'Default input');
});

test('recommended input records system audio with the macOS default input', () => {
  assert.equal(recommendedAudioInputId, 'mic-system');
  assert.equal(audioInputWarning('default'), null);
  assert.match(
    audioInputWarning('mic-system') ?? '',
    /default input plus macOS system audio/,
  );
  assert.match(
    audioInputWarning('WH-1000XM3') ?? '',
    /call-quality playback/,
  );
  assert.match(
    audioInputWarning('mic-system:WH-1000XM3') ?? '',
    /call-quality playback/,
  );
  assert.match(
    audioInputWarning('BlackHole 2ch') ?? '',
    /Legacy virtual input/,
  );
});

test('buildAudioInputOptions uses scanned macOS input devices', () => {
  const scanned = buildAudioInputOptions([
    {
      name: 'Studio Display Microphone',
      inputChannels: 1,
      outputChannels: 0,
      sampleRate: 48000,
      transport: 'USB',
      defaultInput: true,
    },
    {
      name: 'WH-1000XM3',
      inputChannels: 1,
      outputChannels: 0,
      sampleRate: 16000,
      transport: 'Bluetooth',
      defaultInput: false,
    },
    {
      name: 'BlackHole 2ch',
      inputChannels: 2,
      outputChannels: 2,
      sampleRate: 48000,
      transport: 'Virtual',
      defaultInput: false,
    },
  ]);

  assert.deepEqual(scanned.map((source) => source.id), [
    'mic-system',
    'screen-loopback',
    'mic-system:Studio Display Microphone',
    'mic-system:WH-1000XM3',
    'default',
    'Studio Display Microphone',
    'WH-1000XM3',
    'BlackHole 2ch',
  ]);
  assert.equal(audioInputLabel('Studio Display Microphone', scanned), 'Studio Display Microphone (default)');
  assert.match(audioInputWarning('mic-system:WH-1000XM3', scanned) ?? '', /call-quality playback/);
});

test('compactTranscriptSegments groups tiny adjacent fragments for dense transcript display', () => {
  const blocks = compactTranscriptSegments([
    { id: 'seg-1', speaker: 'Unknown', text: 'Как у тебя дела?', offsetMs: 1000 },
    { id: 'seg-2', speaker: 'Unknown', text: 'Эй,', offsetMs: 7000 },
    { id: 'seg-3', speaker: 'Unknown', text: 'дружочек,', offsetMs: 8000 },
    { id: 'seg-4', speaker: 'Unknown', text: 'Привет.', offsetMs: 29000 },
  ]);

  assert.deepEqual(blocks, [
    {
      id: 'seg-1',
      speaker: 'Unknown',
      text: 'Как у тебя дела? Эй, дружочек, Привет.',
      offsetMs: 1000,
      segmentCount: 4,
      isFinal: true,
    },
  ]);
});

test('compactTranscriptSegments keeps an interim segment as the active block', () => {
  const blocks = compactTranscriptSegments([
    { id: 'seg-1', speaker: 'Unknown', text: 'Final part.', offsetMs: 1000, isFinal: true },
    { id: 'seg-live', speaker: 'Unknown', text: 'still live', offsetMs: 2000, isFinal: false },
  ]);

  assert.deepEqual(blocks, [
    {
      id: 'seg-1',
      speaker: 'Unknown',
      text: 'Final part.',
      offsetMs: 1000,
      segmentCount: 1,
      isFinal: true,
    },
    {
      id: 'seg-live',
      speaker: 'Unknown',
      text: 'still live',
      offsetMs: 2000,
      segmentCount: 1,
      isFinal: false,
    },
  ]);
  assert.equal(formatTranscriptForCopy(blocks), '[00:01] Final part.\n[00:02] still live');
});

test('formatTranscriptForCopy uses compact transcript blocks', () => {
  assert.equal(
    formatTranscriptForCopy([
      { id: 'seg-1', speaker: 'Unknown', text: 'Эй,', offsetMs: 7000 },
      { id: 'seg-2', speaker: 'Unknown', text: 'дружочек,', offsetMs: 8000 },
      { id: 'seg-3', speaker: 'Sam', text: 'Action: follow up tomorrow.', offsetMs: 41000 },
    ]),
    '[00:07] Эй, дружочек,\n[00:41] Sam: Action: follow up tomorrow.',
  );
});

test('themePreferenceOptions supports system, light, and dark choices', () => {
  assert.deepEqual(themePreferenceOptions.map((theme) => theme.id), ['system', 'light', 'dark']);
  assert.equal(themePreferenceLabel('system'), 'System');
  assert.equal(themePreferenceLabel('missing'), 'System');
});

test('deepgramApiKeyStatusLabel reports configuration without exposing secrets', () => {
  assert.equal(deepgramApiKeyStatusLabel(false), 'Not configured');
  assert.equal(deepgramApiKeyStatusLabel(true), 'Configured');
  assert.doesNotMatch(deepgramApiKeyStatusLabel(true), /dg_test_secret/);
});

test('transcript language defaults to Russian with a fast English option', () => {
  assert.equal(defaultTranscriptLanguage, 'ru');
  assert.deepEqual(transcriptLanguageOptions.map((language) => language.id), ['ru', 'en-US']);
  assert.deepEqual(transcriptLanguageOptions.map((language) => language.shortLabel), ['RU', 'EN']);
});

test('onboarding asks for the permissions needed before recording', () => {
  assert.deepEqual(onboardingPermissionItems.map((item) => item.id), ['microphone', 'screen-recording']);
  assert.match(onboardingPermissionItems[0].reason, /voice/);
  assert.match(onboardingPermissionItems[1].reason, /System audio|YouTube|playback/);
});

test('transcript status separates config errors from audio capture errors', () => {
  const configError: TranscriptSnapshot = {
    segments: [],
    status: 'error',
    error: 'Set MEETING_COMPANION_DEEPGRAM_API_KEY in env or config.env',
  };
  const audioError: TranscriptSnapshot = {
    segments: [],
    status: 'audio_error',
    error: 'system-audio start error: permission denied',
  };
  const screenRecordingError: TranscriptSnapshot = {
    segments: [],
    status: 'audio_error',
    error: 'system-audio screen recording permission unavailable',
  };

  assert.equal(transcriptSnapshotStatusLabel(configError, audioInputOptions[0]), 'Config error');
  assert.equal(emptyTranscriptMessage(configError, 'active'), 'Deepgram key missing.');
  assert.equal(transcriptSnapshotStatusLabel(audioError, audioInputOptions[0]), 'Audio error');
  assert.equal(emptyTranscriptMessage(audioError, 'active'), 'Audio unavailable: system-audio start error: permission denied');
  assert.equal(
    emptyTranscriptMessage(screenRecordingError, 'active'),
    'Screen & System Audio Recording is disabled for Meeting Companion.',
  );
});
