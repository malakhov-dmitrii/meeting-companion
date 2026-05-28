# Meeting Companion — Public Self-Host Release

**Date:** 2026-05-28
**Status:** Approved
**Goal:** Publish Meeting Companion as a public, self-hostable macOS app at
`github.com/malakhov-dmitrii/meeting-companion`. Anyone can clone, install, plug in
their own DeepGram API key, and run a local live meeting transcriber. Unsigned `.dmg`
releases are published for non-builders.

## Decisions

- **Distribution:** Source repo + unsigned `.dmg`/`.app` GitHub Releases (no Apple
  signing/notarization). Document quarantine workaround.
- **Git history:** Fresh repo, single squashed initial commit. Avoids leaking legacy
  "Repcue" extraction history and personal paths.
- **License:** MIT.
- **Web engine:** System WebView (WKWebView). No CEF bundle.
- **Platform:** macOS-only (ScreenCaptureKit, AVFoundation, afconvert, system_profiler).

## Architecture (unchanged — packaging only)

Two processes:

1. **Zig native shell** (`src/main.zig`, via public `zero-native` framework, Apache-2.0):
   window + UI orchestration. On `meeting.start` spawns the sidecar
   (`scripts/live/run-live-session.mjs`). Polls a snapshot JSON to render transcript.
2. **Node sidecar** (`scripts/live/`): captures mic (AVFoundation helper) + system audio
   (ScreenCaptureKit helper), mixes to 16kHz mono PCM, streams to DeepGram over WebSocket
   (`deepgram-client.mjs`), writes transcript JSONL + snapshot + session artifact.

**API key (BYO):** resolved by `resolveDeepgramApiKey` in priority order — env
`MEETING_COMPANION_DEEPGRAM_API_KEY`, env `DEEPGRAM_API_KEY`, then `config.env`.
In-app UI to save the key already exists (`bridge.ts:saveDeepgramApiKey` →
`meeting.deepgram.save` → `main.zig:writeDeepgramApiKey` writes `config.env`).
`config.env` lives at `dirname(artifactDir)/config.env`
(packaged: `~/Library/Application Support/Meeting Companion/config.env`).
**No new key plumbing required** — only documentation.

## Work items

### 1. Portability (the real engineering)
- **`build.zig:29`**: replace hardcoded
  `/Users/malakhov/.nvm/.../zero-native` default. Resolve `zero-native` from a local
  install (`node_modules/zero-native`) by default; keep `-Dzero-native-path` override.
  Add `zero-native@0.2.0` to root `package.json` as a regular dependency (NOT devDep:
  the `package` step runs `npm install --omit=dev`, which would prune a devDep and race
  the Zig compile that reads `node_modules/zero-native/src`). CLI steps (`dev`,
  `package`) invoked via `npx zero-native` so no global install is required.
- **`src/main.zig` tests (lines ~1365-1379)**: replace literal `/Users/malakhov/...`
  fixtures with `$HOME`-derived / portable paths so tests pass on any machine.
- Leave personal device-name fallbacks (e.g. `WH-1000XM3`) — harmless UI defaults.

### 2. Secret / personal-data scrub
- Remove `docs/evidence.md` (personal gstack paths, "cluely-clone" refs).
- Remove/genericize 8 `Repcue` references in tracked files.
- Confirm no API keys or tokens in tracked files (scan already clean).

### 3. Documentation
- Rewrite `README.md`: macOS-only callout; prerequisites (Zig 0.16+, Node 20+, npm);
  install (`npm install`, `npm install --prefix frontend`); DeepGram key setup
  (get key at console.deepgram.com → paste in app settings, or env var for dev);
  `zig build run`; macOS permissions (Microphone + Screen Recording); unsigned-app note
  (`xattr -dr com.apple.quarantine` / right-click → Open).
- Add `LICENSE` (MIT, 2026 Dmitrii Malakhov).
- Add brief `CONTRIBUTING.md`.

### 4. CI / unsigned releases
- `.github/workflows/release.yml`: trigger on tag `v*`, `macos-latest` runner,
  install Zig + Node, `zig build package`, upload resulting `.dmg`/`.app` to the
  GitHub Release. No signing/notarization.

### 5. Publish
- Fresh squashed repo (single initial commit), create
  `malakhov-dmitrii/meeting-companion` public via `gh`, push `main`.

## Verification (before "done")
1. **Spike first** (riskiest assumption): clean checkout in a temp dir, `npm install` +
   frontend install, `zig build run` launches with `zero-native` resolved from the
   non-nvm path. If this fails, revisit the portability approach before proceeding.
2. `npm run test:live` passes.
3. Real DeepGram smoke test: `say`-generated audio file → `npm run live:deepgram`
   produces real transcript text in the session artifact.
4. After push: repo is public, README renders, no personal paths/secrets in tree.

## Risks
- **zero-native portable resolution** — highest risk; spiked first.
- **CI build of a Zig + zero-native app on a fresh runner** may need the same
  portability fixes; release workflow validated by an actual tag push, or deferred to a
  documented "build locally" path if CI proves flaky.
