# Single App System Audio Capture Implementation Plan
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Goal
Run ScreenCaptureKit system-audio capture, and the native microphone capture path, under the main `dev.zero_native.meeting-companion` app executable instead of separate capture helper binaries, so macOS TCC grants apply to Meeting Companion itself.

## Files
- `scripts/live/system-audio-capture.m`: expose the existing standalone capture as a C-callable function and keep standalone `main` only when not embedded.
- `scripts/live/microphone-capture.m`: expose the microphone capture as a C-callable function and keep standalone `main` only when not embedded.
- `src/main.zig`: dispatch `--system-audio-capture` before normal app startup.
- `build.zig`: link `system-audio-capture.m` into the main executable and stop packaging/signing a separate `system-audio-capture` binary.
- `scripts/live/audio-source.mjs`: prefer the bundled main app executable with capture-mode flags; keep `.local/*-capture` fallbacks for direct repo-side CLI use.
- `scripts/live/audio-source.test.mjs`: update package-path expectations and keep local fallback coverage.

## Tasks
- [x] Embed system audio capture entrypoint.
  - Add `int meeting_companion_run_system_audio_capture(int argc, const char *argv[])` containing the current `main` body in `scripts/live/system-audio-capture.m`.
  - Wrap the standalone `main` with `#ifndef MEETING_COMPANION_EMBEDDED_CAPTURE`.
- [x] Embed microphone capture entrypoint.
  - Add `int meeting_companion_run_microphone_capture(int argc, const char *argv[])` containing the current `main` body in `scripts/live/microphone-capture.m`.
  - Wrap the standalone `main` with `#ifndef MEETING_COMPANION_EMBEDDED_CAPTURE`.
- [x] Dispatch capture-mode from the main app executable.
  - Add `extern fn meeting_companion_run_system_audio_capture(argc: c_int, argv: [*]const [*:0]const u8) c_int;`.
  - In `pub fn main`, if argv contains `--system-audio-capture` or `--microphone-capture`, call the matching extern and exit before `runner.runWithOptions`.
- [x] Package one identity.
  - Add `system-audio-capture.m` as a macOS C source in `build.zig` with `-DMEETING_COMPANION_EMBEDDED_CAPTURE=1`.
  - Link `ScreenCaptureKit` and `CoreMedia` in the main executable.
  - Add `NSAudioCaptureUsageDescription` so macOS can create the system-audio TCC grant for the main app.
  - Remove package-time clang/copy/signing for `Contents/MacOS/system-audio-capture` and `Contents/MacOS/microphone-capture`.
- [x] Route JS to the app executable.
  - Change packaged capture start to spawn `../MacOS/zero-native-meeting-companion --system-audio-capture` or `--microphone-capture`.
  - Keep local `.local/*-capture` build fallbacks for unbundled CLI tests.
- [x] Let ScreenCaptureKit request audio capture access.
  - Remove the early `CGPreflightScreenCaptureAccess()` exit because it does not create the macOS 15 `kTCCServiceAudioCapture` row.
  - Keep fatal error reporting when ScreenCaptureKit still returns a permission/start error.
- [x] Verify and install.
  - Run `npm run test:live`, `npm run check --prefix frontend`, `zig build test`, `zig build -Doptimize=ReleaseSafe package`, and install the package to `/Applications/Meeting Companion.app`.
