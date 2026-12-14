# Choir Practice Helper

Helps a choir singer practice their part, by supplying different volume and Left/Right panning blends of all voices.

All audio is copyright Brighton Swing Choir.

On supported browsers and devices, the current song and playback controls also appear in the system media controls, such as a phone's lock screen. Availability and background playback depend on the browser and operating system.

Mixing stays in Web Audio, so all voices start together with sample accuracy. Alongside it the app plays a near-silent audio track (an inaudible 30 Hz tone; Firefox on Android ignores pure digital silence and shows no media player) as long as the song, kept in step with the playhead, seeks and playback speed. Mobile browsers treat that track as real media, which shows the system controls and keeps playing with the screen locked. Playback at speeds other than 1x also depends on background timers, which some browsers may throttle.

For speed-related audio problems, the browser console includes granular playback start, periodic status and stop diagnostics (debug level), and warnings when scheduling falls behind. A delayed scheduler skips stale grains to resynchronize, but severe timer throttling can still cause audible gaps.

## How to use this tool for your own choir

Follow these simple steps to create your own version:

### Step 1: Create a Copy of This Tool (Fork)

1. Go to <https://github.com/MisterZeus/choir-practice-helper>
2. Click the **Fork** button in the top-right corner (it looks like a branch)
3. GitHub will ask you to confirm – just click **Create fork**
4. You now have your own copy of this tool on GitHub!

### Step 2: Remove Brighton Swing Choir Songs

1. On your new GitHub page, go to the **songs** folder
2. You'll see all the song folders (like "Stay", "Santa Baby", etc.)
3. For each song from Brighton Swing Choir that you don't want:
   - Click on the song folder
   - Click the three dots menu **...** at the top right
   - Click **Delete directory**
   - Confirm the deletion

### Step 3: Add Your Own Choir's Songs

For each song you want to add to your practice tool:

1. Go to the **songs** folder in your GitHub copy
2. Click **Add file** → **Create new file**
3. In the filename box, type: `YourSongName/songpart-alto.aac` (replace "YourSongName" with your song's name, and "alto" with the voice part)
4. You'll need audio files for each voice part (alto, soprano, tenor, bass)

**Important:** You'll need audio files in both of these formats:

- `.aac` files (for browsers that cannot play Opus, such as Safari before version 18.4)
- `.opus` files (recommended – smaller file size)

Each song folder should contain files like:

- `songname-alto.opus` (or .aac)
- `songname-soprano.opus` (or .aac)
- `songname-tenor.opus` (or .aac)
- `songname-bass.opus` (or .aac)

### Step 4: Use Your Tool

1. On your GitHub copy, scroll to find the green **Code** button
2. Click it and copy the link shown
3. In your browser, go to: `https://your-github-username.github.io/choir-practice-helper/`
4. You can now see your own songs!

---

## For more technical help

The app caches up to 12 decoded tracks and 40 compressed audio files, evicting the oldest songs as needed. A song larger than a cache limit is played without retaining it in that cache. Currently playing and in-flight audio may temporarily use additional memory.

If you need help converting audio files to the right format, the `songs` folder contains these helper scripts:

- `ConvertToAAC.bat` – converts audio to AAC format
- `ConvertToOpusMono.bat` – converts audio to Opus format

## Investigating speed-related stuttering

Phone stuttering at speeds other than 1.0x is still being investigated. The granular engine schedules short overlapping grains on the main thread; a late scheduler can cause gaps, but the cause of the reported stuttering has not yet been established.

To collect a profile, add `grainProfile=1` to the page URL (for example, `?s=Accentuate&grainProfile=1`) and reload. Connect the phone to browser developer tools and enable **Info** and **Debug** console messages. Play the same song at an affected speed for at least 10 seconds, then stop or pause to capture the final report. Repeat with the screen visible and locked/backgrounded, noting the device, browser, song, speed, track count, and when stuttering occurs. Compare with playback at 1.0x; that path bypasses the granular engine and does not produce a granular profile. Remove the parameter and reload to turn profiling off.

Copy the `Granular profile` JSON messages and any `Granular scheduler fell behind` warnings. Reports are cumulative per playback run, printed every 10 seconds of audio-context time and on stop; browser throttling may delay periodic reports. The profile includes:

- `timings`: call counts, total and maximum main-thread milliseconds for the scheduler, grain scheduling, envelope setup, source setup, source start/stop, ended callbacks, and engine start/stop. Timings are inclusive and overlap; do not add them together.
- `branches`: scheduler, late-batch, warning, end-of-track, skipped/shortened grain, source lifecycle and non-running-context counts.
- `maxTimerDelayMs`: maximum wall-clock delay beyond the requested timer interval; `minSourceLeadMs` and `lateSources` show whether sources were scheduled after their intended audio time. `maxActiveSources` shows peak scheduled/active source count.
- Audio context state, sample rate, available latency values, and page visibility at reporting time.

Profiling itself adds overhead; compare with profiling disabled. Main-thread timings do not measure audio rendering on the browser's audio thread, and a clean scheduler profile alone cannot rule out rendering or device issues. Console output can contain song or browser details; review it before sharing.

For an A/B comparison, play the same passage at the same non-1.0x speed first with the normal URL, then reload with `speedDiagnostic=rate` added (for example, `?s=All+I+Want+For+Xmas&speedDiagnostic=rate`). The diagnostic uses one source per voice instead of granular synthesis and **changes pitch as well as speed**; it is not a pitch-preserving replacement. No granular profile is produced in this mode. Remove `speedDiagnostic=rate` and reload to restore normal playback. A difference between the two modes implicates the granular path but does not by itself distinguish synthesis artifacts from audio-rendering load.

The Android Firefox A/B capture below found stuttering at 0.6x in both modes, with clean playback at 1.0x. The one thing that differs between those speeds and is shared by both modes is the hidden media element, which normally has its `playbackRate` set to the song speed, so the browser time-stretches the near-silent track. To test that, add `silentTrackRate=fixed` (for example, `?s=All+I+Want+For+Xmas&silentTrackRate=fixed`) and reload. The element then stays at 1x and loops instead of following the playhead, and the system media controls take their position and speed from the Media Session position state. Play the same passage at the same non-1.0x speed with and without the parameter, and optionally combine it with `speedDiagnostic=rate`. If the stuttering goes away, the element's `playbackRate` is implicated. If it stays, that rules the element's speed out, but the element and its audio output path remain common to every mode, so a run with the element removed entirely would be the next step. In this mode the lock-screen position and speed depend on the browser honouring `setPositionState`, which may vary by browser, and the element's own position no longer matches the song. This diagnostic has only been exercised by the automated tests, not on a phone. Remove `silentTrackRate=fixed` and reload to restore normal playback.

The current settings (2026-12-14) depend on speed: 120 ms grains about 45 ms apart at 0.6x, shortening to 80 ms grains about 30 ms apart at 1.5x and above. They replace the fixed 160 ms / 60 ms settings, which in turn replaced the 120 ms / 30 ms settings used in the findings below. The duration-to-spacing ratio stays at 8/3 so the level matches 1.0x playback. The scheduler now looks 750 ms ahead instead of 250 ms. After a late timer it restarts at least 40 ms ahead (or twice `baseLatency`) instead of 10 ms. Its timer runs in a Worker (`grain-timer-worker.js`) when one can be started. The granular playback start message reports `grainDurationMs`, `grainPeriodMs`, `lookaheadSeconds`, `recoveryLeadSeconds` and `workerTimer`, so the console can confirm which version is running. Shorter grains create more nodes than 160 ms / 60 ms did (about a third more at 0.6x, twice as many at 1.5x and above), so compare `maxActiveSources` and phone stuttering with earlier captures.

### Local findings (2026-12-11)

In headless Edge 158 on Windows, **All I Want For Xmas** loaded five voice tracks and the near-silent media track. With profiling enabled and the page visible, approximately 12.5 seconds were tested at 1.0x, 0.6x, 0.8x, 1.4x and 2.0x; 0.6x was repeated twice and 0.8x once in a fresh browser session. The media element was playing and the audio context remained running. The 1.0x baseline bypassed the granular engine.

One 0.6x run recorded a 380 ms `envelopeSetup` maximum and four late sources (minimum lead -132 ms), without a scheduler-late warning. The two repeated 0.6x runs had no late sources and maxima of 2.1 ms and 1.6 ms for envelope setup. Other granular runs also had no late sources. Across the non-spike runs, envelope setup accounted for roughly 181–193 ms total per run, versus 71–79 ms for source setup. These are elapsed main-thread measurements and can include interruptions; the isolated spike does not establish which Web Audio operation caused it.

This was a short desktop, headless test, not an audible or phone test. Phone profiles, especially when stuttering occurs or the screen is locked, are still needed to determine whether scheduling delays, node setup, audio rendering, or something else is responsible.

### Android Firefox findings (2026-12-11)

A remote USB console capture of five-track playback recorded approximately 48 seconds at 0.6x and 16 seconds at 2.0x. Both runs reported a running audio context and visible page, no late scheduler batches or late sources, and at least 51 ms of source lead. Maximum timer delays were 16 ms and 13 ms respectively; maximum scheduler-call times were 10 ms and 5 ms. The 0.6x run scheduled 8,065 sources, peaking at 75 active/scheduled sources.

The listener reported stuttering during both steady-speed runs. These measurements do not show main-thread scheduling falling behind, but they do not measure audio-thread rendering or the sound produced by the granular algorithm. Rapid speed changes in the capture restarted playback several times; those transitions should be assessed separately from steady-speed playback. The capture does not establish locked-screen behavior.

With profiling disabled, a subsequent capture recorded about 22 seconds at 1.0x followed by 44 seconds at 0.6x, with zero late scheduler batches at 0.6x. The listener reported clean playback at 1.0x and continued stuttering at 0.6x. The speeds played different portions of the song. This makes profiling overhead alone an unlikely explanation, but the capture cannot distinguish audio-rendering load from artifacts in the granular algorithm.

After the silent-track drift correction, a further A/B capture recorded about 27 seconds of normal granular playback at 0.6x with zero late scheduler batches, followed by a separate direct-rate diagnostic run of about 28 seconds. The listener confirmed the direct-rate run was also at 0.6x and that both runs stuttered. This makes granular synthesis alone an unlikely explanation. The logs do not establish whether both runs covered the same passage or identify the cause; the near-silent media element and browser/device audio paths remain common to both.
