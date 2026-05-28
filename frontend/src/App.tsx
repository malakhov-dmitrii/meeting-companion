import { useEffect, useRef, useState } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconArrowLeft,
  IconArrowRight,
  IconCircleFilled,
  IconCopy,
  IconFolderOpen,
  IconKey,
  IconLanguage,
  IconLoader2,
  IconMicrophone,
  IconPalette,
  IconScreenShare,
  IconSquareFilled,
} from '@tabler/icons-react';
import {
  appendTranscriptSegments,
  audioInputOptions,
  audioInputWarning,
  buildAssistantAnswer,
  buildAudioInputOptions,
  compactTranscriptSegments,
  defaultTranscriptLanguage,
  deepgramApiKeyStatusLabel,
  emptyTranscriptMessage,
  formatTranscriptForCopy,
  onboardingPermissionItems,
  recommendedAudioInputId,
  themePreferenceOptions,
  transcriptSnapshotStatusLabel,
  transcriptLanguageOptions,
  type AudioInputOption,
  type MeetingSession,
  type PermissionTarget,
  type ThemePreference,
  type TranscriptLanguage,
  type TranscriptSnapshot,
  type TranscriptSegment,
} from './meeting/domain';
import {
  getDeepgramConfigStatus,
  getAudioInputs,
  getMeetingStatus,
  onMeetingSessionEvent,
  openPermissionSettings,
  openRecordingsFolder,
  pollTranscript,
  saveMeeting,
  saveDeepgramApiKey,
  startMeeting,
  stopMeeting,
} from './meeting/bridge';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

type AppView = 'meeting' | 'settings';

export default function App() {
  const [session, setSession] = useState<MeetingSession>({ id: 'idle', title: '', status: 'idle' });
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [question, setQuestion] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState('Ready');
  const [transcriptSnapshot, setTranscriptSnapshot] = useState<TranscriptSnapshot | null>(null);
  const [availableAudioInputs, setAvailableAudioInputs] = useState(audioInputOptions);
  const [audioInputId, setAudioInputId] = useState(recommendedAudioInputId);
  const [transcriptLanguage, setTranscriptLanguage] = useState<TranscriptLanguage>(defaultTranscriptLanguage);
  const [themePreference, setThemePreference] = useState<ThemePreference>(readStoredThemePreference);
  const [showOnboarding, setShowOnboarding] = useState(readOnboardingRequired);
  const [activeView, setActiveView] = useState<AppView>('meeting');
  const [deepgramApiKey, setDeepgramApiKey] = useState('');
  const [deepgramConfigured, setDeepgramConfigured] = useState(false);
  const [deepgramConfigPath, setDeepgramConfigPath] = useState('');
  const [settingsStatus, setSettingsStatus] = useState('Ready');
  const [isStopping, setIsStopping] = useState(false);
  const pollTimer = useRef<number | null>(null);
  const transcriptListRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottom = useRef(true);
  const [showJumpToLive, setShowJumpToLive] = useState(false);
  const selectedWarning = audioInputWarning(audioInputId, availableAudioInputs);
  const deepgramStatusLabel = deepgramApiKeyStatusLabel(deepgramConfigured);
  const primaryAction = session.status === 'active' ? handleStop : handleStart;
  const primaryLabel = isStopping ? 'Saving recording' : session.status === 'active' ? 'Stop recording' : 'Start recording';
  const transcriptBlocks = compactTranscriptSegments(segments);

  useEffect(() => {
    getMeetingStatus()
      .then((nativeSession) => {
        if (nativeSession.status === 'active') {
          activateSession(nativeSession, { resetTranscript: false });
        }
      })
      .catch(() => {});

    const off = onMeetingSessionEvent(({ session: nativeSession }) => {
      if (nativeSession.status === 'active') {
        activateSession(nativeSession, { resetTranscript: true });
      } else {
        finishSession(nativeSession, { save: false, statusLabel: 'Stopped' });
      }
    });

    return () => {
      off();
      if (pollTimer.current !== null) {
        window.clearInterval(pollTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    getAudioInputs()
      .then(({ devices }) => {
        const nextInputs = buildAudioInputOptions(devices);
        setAvailableAudioInputs(nextInputs);
        setAudioInputId((current) => (nextInputs.some((source) => source.id === current) ? current : recommendedAudioInputId));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    getDeepgramConfigStatus()
      .then((config) => {
        setDeepgramConfigured(config.configured);
        setDeepgramConfigPath(config.configPath);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = themePreference;
    window.localStorage.setItem(themeStorageKey, themePreference);
  }, [themePreference]);

  useEffect(() => {
    if (!shouldStickToBottom.current) {
      return;
    }
    scrollTranscriptToBottom();
  }, [segments]);

  async function handleStart() {
    const audioInput = selectedAudioInput(audioInputId, availableAudioInputs);
    const nextSession = await startMeeting(audioInput, transcriptLanguage);
    activateSession(nextSession, { resetTranscript: true });
  }

  async function handleStop() {
    if (isStopping) {
      return;
    }
    setIsStopping(true);
    stopTranscriptPolling();
    setStatus('Saving...');
    try {
      const nextSession = await stopMeeting();
      const saved = await saveMeeting();
      await finishSession(nextSession, {
        save: false,
        statusLabel: saved.publicDirectory ? 'Saved in Documents' : 'Saved',
      });
    } catch (error) {
      setStatus(error instanceof Error ? `Stop failed: ${error.message}` : 'Stop failed');
    } finally {
      setIsStopping(false);
    }
  }

  function activateSession(nextSession: MeetingSession, options: { resetTranscript: boolean }) {
    const audioInput = selectedAudioInput(nextSession.audioDevice ?? audioInputId, availableAudioInputs);
    if (nextSession.audioDevice) {
      setAudioInputId(nextSession.audioDevice);
    }
    if (nextSession.language) {
      setTranscriptLanguage(nextSession.language);
    }
    setSession(nextSession);
    if (options.resetTranscript) {
      setSegments([]);
      setChatMessages([]);
      setTranscriptSnapshot(null);
    }
    shouldStickToBottom.current = true;
    setShowJumpToLive(false);
    setStatus(transcriptSnapshotStatusLabel({ segments: [], status: 'listening' }, audioInput) ?? 'Recording');
    startTranscriptPolling(audioInput);
  }

  async function finishSession(
    nextSession: MeetingSession,
    options: { save: boolean; statusLabel: string },
  ) {
    stopTranscriptPolling();
    setSession(nextSession);
    if (options.save) {
      const saved = await saveMeeting();
      setStatus(saved.publicDirectory ? 'Saved in Documents' : options.statusLabel);
      return;
    }
    setStatus(options.statusLabel);
  }

  function startTranscriptPolling(audioInput: AudioInputOption) {
    stopTranscriptPolling();
    pollTimer.current = window.setInterval(async () => {
      const snapshot = await pollTranscript();
      setTranscriptSnapshot(snapshot);
      const nextStatus = transcriptSnapshotStatusLabel(snapshot, audioInput);
      if (nextStatus) {
        setStatus(nextStatus);
      }
      setSegments((current) => appendTranscriptSegments(current, snapshot.segments));
    }, 700);
  }

  function stopTranscriptPolling() {
    if (pollTimer.current !== null) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }

  function handleLanguageToggle() {
    setTranscriptLanguage((current) => nextTranscriptLanguage(current));
  }

  function handleAsk() {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion) return;
    const answer = buildAssistantAnswer(trimmedQuestion, segments);
    setChatMessages((current) => [
      ...current,
      { id: `q-${Date.now()}`, role: 'user', text: trimmedQuestion },
      { id: `a-${Date.now()}`, role: 'assistant', text: answer },
    ]);
    setQuestion('');
  }

  async function handleCopyTranscript() {
    const text = formatTranscriptForCopy(segments);
    if (!text) {
      setStatus('Nothing to copy');
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch {
      setStatus('Copy failed');
    }
  }

  async function handleOpenPermission(target: PermissionTarget) {
    try {
      const result = await openPermissionSettings(target);
      setStatus(result.granted ? 'Allowed' : 'Enable in Settings');
      setSettingsStatus(result.granted ? 'Permission allowed' : 'Enable permission');
    } catch {
      setStatus('Open Settings failed');
      setSettingsStatus('Open Settings failed');
    }
  }

  async function handleOpenRecordingsFolder() {
    try {
      await openRecordingsFolder();
      setSettingsStatus('Recordings opened');
    } catch {
      setSettingsStatus('Open recordings failed');
    }
  }

  async function handleSaveDeepgramApiKey() {
    const trimmedKey = deepgramApiKey.trim();
    if (!trimmedKey) {
      setSettingsStatus('Enter API key');
      return;
    }

    try {
      const config = await saveDeepgramApiKey(trimmedKey);
      setDeepgramConfigured(config.configured);
      setDeepgramConfigPath(config.configPath);
      setDeepgramApiKey('');
      setSettingsStatus('Deepgram key saved');
    } catch {
      setSettingsStatus('Save key failed');
    }
  }

  function finishOnboarding() {
    window.localStorage.setItem(onboardingStorageKey, 'done');
    setShowOnboarding(false);
  }

  function handleTranscriptScroll() {
    const list = transcriptListRef.current;
    if (!list) {
      return;
    }
    const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
    const isAtBottom = distanceFromBottom <= 24;
    shouldStickToBottom.current = isAtBottom;
    setShowJumpToLive(!isAtBottom && segments.length > 0);
  }

  function handleJumpToLive() {
    shouldStickToBottom.current = true;
    setShowJumpToLive(false);
    scrollTranscriptToBottom();
  }

  function scrollTranscriptToBottom() {
    window.requestAnimationFrame(() => {
      const list = transcriptListRef.current;
      if (!list) {
        return;
      }
      list.scrollTo({ top: list.scrollHeight });
    });
  }

  return (
    <main className="app-shell">
      {showOnboarding ? (
        <section className="onboarding-panel" aria-label="Permissions onboarding">
          <div className="onboarding-copy">
            <p className="onboarding-kicker">First run</p>
            <h1>Enable capture</h1>
            <p>Grant these once so recording starts without hunting through Settings.</p>
          </div>
          <div className="permission-list">
            {onboardingPermissionItems.map((item) => (
              <article className="permission-row" key={item.id}>
                <span className="permission-icon" aria-hidden="true">
                  {item.id === 'microphone' ? <IconMicrophone /> : <IconScreenShare />}
                </span>
                <span className="permission-text">
                  <strong>{item.label}</strong>
                  <span>{item.reason}</span>
                </span>
                <button
                  className="permission-button"
                  type="button"
                  onClick={() => handleOpenPermission(item.id)}
                >
                  Allow
                </button>
              </article>
            ))}
          </div>
          <button className="onboarding-continue" type="button" onClick={finishOnboarding}>
            Continue
            <IconArrowRight aria-hidden="true" />
          </button>
        </section>
      ) : null}
      <header className="topbar">
        {activeView === 'settings' ? (
          <>
            <button
              className="icon-button back-action"
              type="button"
              onClick={() => setActiveView('meeting')}
              aria-label="Back to transcript"
              title="Back to transcript"
            >
              <IconArrowLeft aria-hidden="true" stroke={2.1} />
            </button>
            <div className="brand-block">
              <div className="session-line settings-line">
                <span>Settings</span>
                <span>{settingsStatus}</span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="brand-block">
              <div className="session-line">
                <span className={`status-dot ${session.status}`} aria-hidden="true" />
                <span>{status}</span>
                <span>{segments.length}</span>
              </div>
            </div>
            <div className="top-actions" aria-label="Meeting controls">
              <button
                className="icon-button language-action"
                type="button"
                onClick={handleLanguageToggle}
                disabled={session.status === 'active'}
                aria-label={`Transcript language: ${transcriptLanguageLabel(transcriptLanguage)}`}
                title={`Transcript language: ${transcriptLanguageLabel(transcriptLanguage)}`}
              >
                <IconLanguage aria-hidden="true" stroke={2.1} />
                <span className="language-dot" aria-hidden="true">{transcriptLanguageShortLabel(transcriptLanguage)}</span>
              </button>
              <button
                className={`icon-button record-action ${session.status === 'active' ? 'recording' : ''}`}
                type="button"
                onClick={primaryAction}
                disabled={isStopping}
                aria-label={primaryLabel}
                title={primaryLabel}
              >
                {isStopping
                  ? <IconLoader2 aria-hidden="true" className="record-glyph spin-glyph" />
                  : session.status === 'active'
                  ? <IconSquareFilled aria-hidden="true" className="record-glyph stop-glyph" />
                  : <IconCircleFilled aria-hidden="true" className="record-glyph" />}
              </button>
              <button
                className="icon-button copy-action"
                type="button"
                onClick={handleCopyTranscript}
                disabled={segments.length === 0}
                aria-label="Copy transcript"
                title="Copy transcript"
              >
                <IconCopy aria-hidden="true" stroke={2.1} />
              </button>
              <button
                className="icon-button settings-action"
                type="button"
                onClick={() => setActiveView('settings')}
                aria-label="Settings"
                title="Settings"
              >
                <IconAdjustmentsHorizontal aria-hidden="true" stroke={2.1} />
              </button>
            </div>
          </>
        )}
      </header>

      {activeView === 'settings' ? (
        <section className="settings-view" aria-label="Settings">
          <section className="settings-section" aria-label="Audio input">
            <div className="settings-section-title">
              <IconMicrophone aria-hidden="true" stroke={2.1} />
              <span>Input</span>
            </div>
            <label className="control-select settings-control">
              <span>Device</span>
              <select
                value={audioInputId}
                onChange={(event) => setAudioInputId(event.target.value)}
                disabled={session.status === 'active'}
              >
                {availableAudioInputs.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.playbackSafe ? source.label : `${source.label} - changes playback`}
                  </option>
                ))}
              </select>
            </label>
            {selectedWarning ? <p className="settings-hint">{selectedWarning}</p> : null}
          </section>

          <section className="settings-section" aria-label="Theme">
            <div className="settings-section-title">
              <IconPalette aria-hidden="true" stroke={2.1} />
              <span>Theme</span>
            </div>
            <label className="control-select settings-control">
              <span>Mode</span>
              <select
                value={themePreference}
                onChange={(event) => setThemePreference(event.target.value as ThemePreference)}
              >
                {themePreferenceOptions.map((theme) => (
                  <option key={theme.id} value={theme.id}>{theme.label}</option>
                ))}
              </select>
            </label>
          </section>

          <section className="settings-section" aria-label="Deepgram API key">
            <div className="settings-section-title">
              <IconKey aria-hidden="true" stroke={2.1} />
              <span>Deepgram</span>
              <strong>{deepgramStatusLabel}</strong>
            </div>
            <div className="api-key-row">
              <input
                className="api-key-input"
                type="password"
                value={deepgramApiKey}
                placeholder={deepgramConfigured ? 'Replace API key' : 'API key'}
                onChange={(event) => setDeepgramApiKey(event.target.value)}
                autoComplete="off"
              />
              <button type="button" onClick={handleSaveDeepgramApiKey} disabled={!deepgramApiKey.trim()}>
                Save
              </button>
            </div>
            {deepgramConfigPath ? <p className="settings-hint config-path">{deepgramConfigPath}</p> : null}
          </section>

          <section className="settings-section" aria-label="Permissions">
            <div className="settings-section-title">
              <IconScreenShare aria-hidden="true" stroke={2.1} />
              <span>Permissions</span>
            </div>
            <div className="settings-rows">
              {onboardingPermissionItems.map((item) => (
                <button className="setting-row-button" type="button" onClick={() => handleOpenPermission(item.id)} key={item.id}>
                  <span className="setting-row-icon" aria-hidden="true">
                    {item.id === 'microphone' ? <IconMicrophone /> : <IconScreenShare />}
                  </span>
                  <span className="setting-row-copy">
                    <strong>{item.label}</strong>
                    <span>{item.reason}</span>
                  </span>
                  <IconArrowRight aria-hidden="true" stroke={2.1} />
                </button>
              ))}
            </div>
          </section>

          <section className="settings-section" aria-label="Recordings">
            <button className="setting-row-button" type="button" onClick={handleOpenRecordingsFolder}>
              <span className="setting-row-icon" aria-hidden="true">
                <IconFolderOpen />
              </span>
              <span className="setting-row-copy">
                <strong>Recordings</strong>
                <span>Open saved sessions</span>
              </span>
              <IconArrowRight aria-hidden="true" stroke={2.1} />
            </button>
          </section>
        </section>
      ) : (
        <section className="workspace">
          <section className="panel transcript-panel">
            <div className="transcript-list" ref={transcriptListRef} onScroll={handleTranscriptScroll}>
              {transcriptBlocks.length === 0 ? <p className="empty">{emptyTranscriptMessage(transcriptSnapshot, session.status)}</p> : null}
              {transcriptBlocks.map((block) => (
                <article className={block.isFinal ? undefined : 'interim'} key={block.id}>
                  <div className="transcript-meta">
                    {block.speaker === 'Unknown' ? <span aria-hidden="true" /> : <strong>{block.speaker}</strong>}
                    <time>{formatOffset(block.offsetMs)}</time>
                  </div>
                  <span>{block.text}</span>
                </article>
              ))}
            </div>
            {showJumpToLive ? (
              <button className="jump-to-live" type="button" onClick={handleJumpToLive}>
                Live
              </button>
            ) : null}
          </section>

          <aside className="assistant-dock">
            {chatMessages.length > 0 ? (
              <div className="chat-thread">
                {chatMessages.map((message) => (
                  <article className={`chat-message ${message.role}`} key={message.id}>
                    <span>{message.text}</span>
                  </article>
                ))}
              </div>
            ) : null}
            <form
              className="ask-row"
              onSubmit={(event) => {
                event.preventDefault();
                handleAsk();
              }}
            >
              <input
                value={question}
                placeholder="Ask about the call..."
                onChange={(event) => setQuestion(event.target.value)}
              />
              <button type="submit">Ask</button>
            </form>
          </aside>
        </section>
      )}
    </main>
  );
}

function selectedAudioInput(id: string, options: AudioInputOption[]): AudioInputOption {
  return options.find((source) => source.id === id) ?? audioInputOptions.find((source) => source.id === id) ?? audioInputOptions[0];
}

function nextTranscriptLanguage(current: TranscriptLanguage): TranscriptLanguage {
  const index = transcriptLanguageOptions.findIndex((language) => language.id === current);
  return transcriptLanguageOptions[(index + 1) % transcriptLanguageOptions.length]?.id ?? defaultTranscriptLanguage;
}

function transcriptLanguageLabel(id: TranscriptLanguage): string {
  return transcriptLanguageOptions.find((language) => language.id === id)?.label ?? id;
}

function transcriptLanguageShortLabel(id: TranscriptLanguage): string {
  return transcriptLanguageOptions.find((language) => language.id === id)?.shortLabel ?? id;
}

function formatOffset(offsetMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(offsetMs / 1000));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

const themeStorageKey = 'meeting-companion-theme';
const onboardingStorageKey = 'meeting-companion-onboarding-v2';

function readStoredThemePreference(): ThemePreference {
  const stored = window.localStorage.getItem(themeStorageKey);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

function readOnboardingRequired(): boolean {
  return window.localStorage.getItem(onboardingStorageKey) !== 'done';
}
