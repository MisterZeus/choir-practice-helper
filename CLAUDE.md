# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static, no-build web app (served via GitHub Pages) that helps choir singers practise their part by mixing per-voice audio tracks with adjustable volume, L/R panning, speed and looping. Everything lives in `index.html`, `style.css` and a single large `script.js` — no framework, no bundler, no `package.json`.

The exception is `abbr-tips.js` (started by `abbr-tips-init.js`), which shows an `<abbr title>`'s explanation in a pop-up when it is tapped. It is a copy of `js/abbr-tips.js` in MisterZeus/colour-dots: keep the two identical.

## Commands

- Run all tests (Node's built-in runner, no dependencies): `node --test "tests/**/*.test.js"` (a bare `tests/` folder is not accepted by Node 22)
- Run one file: `node --test tests/playback-speed.test.js`
- Run one test by name: `node --test --test-name-pattern="<regex>" "tests/**/*.test.js"`
- Run the app locally: serve the repo root over HTTP (e.g. `python -m http.server`) — `fetch` of `songs/audio_paths.txt` fails from `file://`.

There is no lint or build step. CI (`.github/workflows/test.yml`) runs the tests on Node 22 on every push and PR to `main`; its job is named `test`, which is the required status check on `main`.

## Architecture

**Song discovery.** The app does not list directories. It fetches `songs/audio_paths.txt`, a list of relative paths (one per line, Windows backslashes allowed). A song is a folder under `songs/`; its voices are the files in that folder with the chosen extension. **After adding/removing audio, regenerate `audio_paths.txt`** with `songs/DirToText.bat` (which also runs the AAC/Opus conversion scripts). Each song should have both `.opus` and `.aac` copies: browsers that can play Ogg Opus (`canPlayType`) get `.opus`, others (e.g. older Safari) get `.aac` (`audioFileExtension` in `script.js`).

**Voice ordering/panning.** `getVoiceOrder()` sorts tracks by filename keywords (soprano/sop, alto/alt, tenor/ten, bass/bas, top, mid, bottom, voice), and `getOptimalVoicePanValues()` spreads them evenly across the stereo field. New filename conventions may need a new keyword there.

**Audio graph.** See `AUDIO_ARCHITECTURE.md` for the diagram. In short: one shared `AudioContext`; each voice is decoded to an `AudioBuffer` → per-voice `GainNode` (volume/mute) → `StereoPannerNode` → shared mix-fade `GainNode` (short ramps on stop/start to avoid clicks) → destination.

- At 1.0x, one `AudioBufferSourceNode` per voice plays directly.
- At other speeds, a main-thread **granular engine** schedules short overlapping grains (each with its own envelope gain) to change tempo without changing pitch. Grain length depends on speed, and the grain spacing follows it at a fixed 8/3 overlap so the level matches 1.0x. Its scheduler ticks come from `grain-timer-worker.js` when a Worker can be started, and from `setTimeout` otherwise (as in the tests).
- Looping uses `loop = true` on direct sources, or a wrapping read position in the granular engine.

**Media Session / background playback.** A hidden `<audio>` element plays a generated near-silent 30 Hz WAV (a Blob URL; pure silence is ignored by Firefox Android). It is *not* connected to the Web Audio graph. It exists only so mobile OSes show lock-screen controls and keep playback alive, and it follows play/pause only: it always plays at 1x and loops, free-running (setting its `playbackRate` to the song speed made Firefox Android stutter). The lock-screen position and speed come from `navigator.mediaSession.setPositionState`. `AudioContext.currentTime` is the source of truth for the playhead.

**Caching.** Compressed downloads (≤40 files) are cached per song with oldest-song eviction (`cacheSongAudio`). Only the latest song asked for is kept decoded (`keepOnlyDecodedSong`), at the playback `AudioContext` sample rate; picking another song decodes it again from the cached compressed files.

**State.** Selected song is in the URL (`?s=<folder name>`, via `history.replaceState`), and the last song picked is saved for visits without `?s=`. Other settings persist in `localStorage` under one key (`saveSettings`/`loadSavedSettings`). Volume, mute and pan are saved per voice name (not per song), so they carry over to every song with that voice. `applySavedMix()` rebuilds a song's mix in layers: pan preset, then hero voice, then per-voice values, then mutes. A pan preset, the hero button or the backing slider clears the per-voice values it replaces.

## Tests

Tests load `script.js` into a `node:vm` context with hand-rolled fakes for `document`, `AudioContext`, `fetch`, etc. (each test file has its own `createApp()` harness). Top-level names in `script.js` are reached via `vm.runInContext('<expr>', app.context)`. So renaming top-level variables/functions or using new browser APIs at load time will usually need matching changes to the fakes. `content-security-policy.test.js` checks that the GoatCounter `<script>` in `index.html` (a pinned `gc.zgo.at/count*.js`) has an `integrity` hash and `crossorigin="anonymous"`, and that the CSP `script-src` allows the host `https://gc.zgo.at`. When bumping the GoatCounter version, update the `src` and `integrity` together.

## Notes

- `console-export-*.log` files in the root are local phone console captures (gitignored), and from the (resolved) phone-stuttering investigation.
- The audio is copyright Brighton Swing Choir. Only commit `.opus`/`.aac` audio (other formats are gitignored).
