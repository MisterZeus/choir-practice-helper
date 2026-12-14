# Copilot repository instructions

## Project summary

This is a static, no-build choir practice web app served by GitHub Pages. It loads per-voice audio, mixes each voice with volume, mute, and pan controls, and supports seeking, looping, playback speed, Media Session controls, and background playback. There is no framework, bundler, package manifest, or lint step.

## Key files

- `index.html`: page structure and Content Security Policy.
- `style.css`: all presentation.
- `script.js`: application state, audio loading, Web Audio graph, playback, mix settings, caching, and Media Session integration.
- `AUDIO_ARCHITECTURE.md`: expected Web Audio and media-session architecture.
- `README.md`: user setup, browser behavior, and stuttering diagnostics.
- `songs/audio_paths.txt`: authoritative discovered audio-file list. The app does not scan directories.
- `tests/*.test.js`: Node built-in tests that load `script.js` in a `vm` context with browser fakes.
- `.github/workflows/test.yml`: Node 22 CI; the required status check is named `test`.

## Working with audio

- Keep source audio copyright-safe. The current Brighton Swing Choir recordings are `.opus`/`.aac` assets and must not be replaced with unapproved formats or sources.
- Preserve both formats for a song: use `.opus` for Ogg Opus-capable browsers and `.aac` for fallback browsers.
- Never assume every song has four tracks or every track uses a conventional filename. Preserve support for extra tracks and the existing `top`/`mid`/`bottom`/`voice` conventions.
- After adding or removing audio, regenerate `songs/audio_paths.txt`. On Windows, `songs/DirToText.bat` also runs the conversion scripts.
- Only `.opus` and `.aac` audio belong in source control. The repository ignores other source audio formats.
- Update `getVoiceOrder()` and `getOptimalVoicePanValues()` together when adding a voice naming convention or changing pan behavior.
- The hidden near-silent 30 Hz `<audio>` element is separate from the Web Audio mixer. It exists for mobile Media Session/background behavior; do not connect it to the Web Audio graph.
- Treat `AudioContext.currentTime` as the source of truth for the Web Audio playhead. Keep the silent media element synchronized.

## Playback architecture

- Each voice is fetched, decoded, and held as an `AudioBuffer`, then routed through a per-voice gain, stereo panner, and shared mix-fade gain before the destination.
- At 1.0x (and in the direct-rate diagnostic), playback uses one `AudioBufferSourceNode` per voice.
- At other speeds, the default granular engine schedules overlapping, jittered grains to preserve pitch. Its timing and node creation are sensitive, so avoid unrelated timing or graph changes.
- Mixing a pause, seek, restart, or loop transition should keep the short mix fade behavior so it does not introduce clicks.
- The URL song parameter and local settings are user-facing state:
  - `?s=<folder>` selects a song.
  - `grainProfile=1` enables granular profiling.
  - `speedDiagnostic=rate` changes pitch with speed for A/B diagnosis only.
  - `silentTrackRate=fixed` keeps the silent track at 1x for A/B diagnosis only.
- Do not silently remove diagnostic flags or change their behavior.

## State and caching

- Song selection is stored in the URL and as the last selected song in `localStorage`.
- Settings are stored under `choirPracticeHelper.settings`.
- Volumes, mutes, and pans are keyed by voice name and carry across songs. Apply mix state in this order: pan preset, hero voice, saved per-voice values, then mutes.
- A pan preset, hero action, or backing-volume change intentionally clears the per-voice values that it replaces.
- Compressed audio is cached for at most 40 files; decoded tracks are cached for at most 12 tracks, with oldest-song eviction. Preserve the existing cache behavior unless the task explicitly changes it.

## Commands

- Run all tests: `node --test tests/`
- Run one test file: `node --test tests/playback-speed.test.js`
- Run a named test: `node --test --test-name-pattern="<regex>" tests/`
- Run locally over HTTP: `python -m http.server`
- Do not open the app through `file://`; `fetch('./songs/audio_paths.txt')` requires HTTP.
- CI and local tests require Node 22-compatible APIs; CI uses Node 22.

## Test conventions

- Tests use hand-written fakes for `document`, `AudioContext`, `fetch`, Media Session, the media element, and timers.
- Top-level names in `script.js` are exposed to tests through `vm.runInContext`. Renaming top-level variables/functions or introducing load-time browser APIs can require fake or test updates.
- Add focused behavior tests beside the existing suite. Cover the smallest failing behavior and update the matching fake when browser capabilities are involved.
- `content-security-policy.test.js` requires the GoatCounter script integrity hash in `index.html` to appear in the CSP `script-src` directive. Update both together.
- Run the smallest relevant test file first, then `node --test tests/` for cross-cutting playback or audio-loading changes.

## Change discipline

- Prefer surgical changes that preserve the existing no-build architecture.
- Read `AUDIO_ARCHITECTURE.md` before changing playback nodes or scheduling.
- Be careful with `sourceNodes`, `granularEngine`, the shared fade gain, and silent-track synchronization; these are lifecycle-sensitive and can cause stale starts, clicks, or out-of-sync playback.
- Preserve accessibility labels and spoken progress text. The rewind/fast-forward value and `SEEK_SKIP_SECONDS` must remain aligned.
- If a task changes the GoatCounter SRI, CSP, audio format fallback, cache limits, voice ordering, or local setting shape, add or update the relevant test.
