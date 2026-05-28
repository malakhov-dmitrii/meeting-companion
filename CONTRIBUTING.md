# Contributing

Thanks for your interest in Meeting Companion.

## Before you start

This is a macOS-only app. You need macOS 11+, Zig 0.16.0, and Node.js 20+. See the
[README](README.md) for setup.

## Workflow

1. Fork and branch off `main`.
2. Make your change.
3. Run the full test suite (below) and make sure it passes.
4. Open a pull request describing what changed and why.

## Tests

Run all three before opening a PR:

```sh
npm run test:live              # Node sidecar
npm run check --prefix frontend # frontend type/lint checks
zig build test                 # native shell
```

## Ground rules

- Never write fabricated or placeholder transcript/session data. Persistence must
  reflect real captured audio. If capture is unavailable, surface an empty/loading/error
  state instead.
- Keep the window compact; the small default size is intentional.
- Don't commit secrets. The Deepgram key lives in `config.env` (gitignored) or an
  environment variable, never in source.

## Reporting bugs

Open an issue with your macOS version, what you did, what you expected, and what
happened. Console output from `npm run live:deepgram` helps for transcription problems.
