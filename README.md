# Meeting Companion

A small macOS app that transcribes your meetings live. It captures your microphone
and the audio coming out of your Mac, streams both to [Deepgram](https://deepgram.com),
and shows a running transcript in a compact always-there window. Sessions are saved
locally as text, JSON, and audio.

Self-hosted and bring-your-own-key: you run it on your own machine with your own
Deepgram API key. Nothing goes to a server you don't control.

> **macOS only.** It relies on ScreenCaptureKit and AVFoundation for audio capture,
> which are Apple frameworks. There is no Windows or Linux build.

## What you get

- Live transcript with speaker labels (Deepgram diarization).
- Captures microphone and system audio together, so you transcribe the whole call:
  both your own voice and the people you're talking to.
- A compact native window that stays out of the way.
- Automatic session saving: transcript, session metadata, and a compressed `.m4a`
  recording under `~/Documents/Meeting Companion/`.
- A menu-bar tray icon for quick transcript copy.

## Requirements

- macOS 11 or newer
- [Zig](https://ziglang.org/download/) 0.16.0
- [Node.js](https://nodejs.org) 20 or newer (ships with `npm` and `npx`)
- A Deepgram API key. Sign up at [console.deepgram.com](https://console.deepgram.com)
  and create one; new accounts include free credit.

## Quick start (build from source)

```sh
git clone https://github.com/malakhov-dmitrii/meeting-companion.git
cd meeting-companion

# Install dependencies (root + frontend). zig build does this for you, but you
# can run it explicitly:
npm install
npm install --prefix frontend

# Build and launch the app
zig build run
```

`zig build run` installs the `zero-native` framework and the frontend automatically,
builds the native shell, and opens the window.

On first launch, macOS asks for Microphone and Screen Recording permission. Both are
required; screen recording is how macOS exposes system audio. Grant them in System
Settings → Privacy & Security, then relaunch.

## Your Deepgram API key

You have three ways to provide it, checked in this order:

1. In the app (easiest): open the app's settings and paste your key. It is saved to
   `config.env` for you. Nothing else to do.
2. An environment variable, useful for development:
   ```sh
   export MEETING_COMPANION_DEEPGRAM_API_KEY=your_key_here
   # DEEPGRAM_API_KEY also works
   ```
3. A `config.env` file, edited by hand:
   - Development: `.local/config.env`
   - Installed app: `~/Library/Application Support/Meeting Companion/config.env`
   ```
   MEETING_COMPANION_DEEPGRAM_API_KEY=your_key_here
   ```

The key stays on your machine. It is only sent to Deepgram, in the `Authorization`
header of the transcription WebSocket.

## Prebuilt download (unsigned)

Each release on the [Releases page](https://github.com/malakhov-dmitrii/meeting-companion/releases)
includes a prebuilt build. These builds are not signed or notarized by Apple, so
Gatekeeper will block the first launch. To open it, either right-click the app and
choose Open (then Open again in the dialog), or strip the quarantine flag from a
terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/Meeting Companion.app"
```

If you'd rather not run an unsigned binary, build from source instead. It produces the
same result.

## How it works

Two processes:

1. **Native shell** (Zig, built on [zero-native](https://github.com/vercel-labs/zero-native)).
   Draws the window and the UI. When you start a meeting it launches the sidecar and
   polls it for transcript updates to render.
2. **Sidecar** (Node, `scripts/live/run-live-session.mjs`). Captures the microphone
   (AVFoundation) and system audio (ScreenCaptureKit), mixes them to 16kHz mono PCM,
   and streams that to Deepgram over a WebSocket. It writes transcript events and a
   final session artifact to disk; the shell reads those.

The shell never fabricates transcript text. If live capture isn't available yet, the UI
shows an empty/loading state rather than placeholder content.

Saved files:

- Internal (app data): `~/Library/Application Support/Meeting Companion/sessions/`
- Readable copies under `~/Documents/Meeting Companion/<session-id>/`: `transcript.txt`,
  `session.json`, and `audio.m4a`.

## Running the sidecar on its own

You can transcribe without the GUI. This streams live audio, prints the Deepgram URL
(key redacted), and writes a session artifact:

```sh
MEETING_COMPANION_DEEPGRAM_API_KEY=... npm run live:deepgram -- --duration-ms 15000
```

Test the Deepgram path with a deterministic audio file instead of a live source:

```sh
say -o /tmp/proof.aiff "meeting companion deepgram live proof action item"
DEEPGRAM_API_KEY=... npm run live:deepgram -- \
  --duration-ms 12000 --session-id file-proof --input-file /tmp/proof.aiff
```

Useful flags:

- `--device "mic-system"`: default input plus system audio (the default).
- `--device "screen-loopback"`: system audio only.
- `--mic-device "Built-in Microphone"`: pick a specific input for `mic-system`.
- `--artifact-dir .local/sessions`: where session files are written.
- `--public-artifact-dir "$HOME/Documents/Meeting Companion"`: mirror readable copies.
- `--audio-storage-format m4a|wav` and `--audio-bit-rate 32000`: recording format.

## Development

```sh
npm run test:live              # sidecar unit tests
npm run check --prefix frontend
zig build test                 # native shell tests
zig build dev                  # native shell with the frontend dev server (live reload)
zig build -Doptimize=ReleaseSafe package   # build a local .app bundle
```

If you keep a `zero-native` checkout somewhere other than `node_modules`, point the
build at it with `-Dzero-native-path=/path/to/zero-native`.

## License

[MIT](LICENSE). Built on [zero-native](https://github.com/vercel-labs/zero-native)
(Apache-2.0).
