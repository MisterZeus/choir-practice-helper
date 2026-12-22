# Choir Practice Helper

Helps a choir singer practice their part, by supplying different volume and Left/Right panning blends of all voices.

All audio is copyright Brighton Swing Choir.

On supported browsers and devices, the current song and playback controls also appear in the system media controls, such as a phone's lock screen. Availability and background playback depend on the browser and operating system.

Mixing stays in Web Audio, so all voices start together with sample accuracy. Alongside it the app plays a near-silent audio track (an inaudible 30 Hz tone; Firefox on Android ignores pure digital silence and shows no media player) as long as the song. It always plays at 1x and loops; the lock-screen position and speed come from the Media Session API. Mobile browsers treat that track as real media, which shows the system controls and keeps playing with the screen locked. Playback at speeds other than 1x also depends on background timers, which some browsers may throttle.

At speeds other than 1.0x, a delayed scheduler skips stale grains to resynchronize, but severe timer throttling can still cause audible gaps.

## License

The code is available under the [Mozilla Public License 2.0](LICENSE). The license does not cover the audio in the `songs` folder or the Brighton Swing Choir logo, which are copyright Brighton Swing Choir, all rights reserved.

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

Each song is a folder inside **songs**, holding one audio file per voice part. For each song you want to add:

1. Go to the **songs** folder in your GitHub copy
2. Click **Add file** → **Upload files**
3. Drag in a folder named after your song (e.g. `Your Song Name`) containing the voice files. GitHub keeps the folder name.
4. Click **Commit changes**

**Important:** Each voice needs a copy in both of these formats:

- `.opus` files (smaller; used by most browsers)
- `.aac` files (used by browsers that cannot play Opus, such as older Safari)

Name the files after the voice part, because the app uses the name to order the voices and spread them from left to right. It recognises `soprano`/`sop`, `alto`/`alt`, `tenor`/`ten`, `bass`/`bas`, `top`, `middle`/`mid`, `bottom`/`bot` and `voice`. A song folder should look something like:

- `alto-yoursong.opus` and `alto-yoursong.aac`
- `soprano-yoursong.opus` and `soprano-yoursong.aac`
- `tenor-yoursong.opus` and `tenor-yoursong.aac`
- `bass-yoursong.opus` and `bass-yoursong.aac`

### Step 4: Update the Song List

The app only knows about songs listed in `songs/audio_paths.txt`, so **update it whenever you add or delete songs** (including after Step 2). It has one line per audio file, giving its path inside the **songs** folder, for example:

```text
Your Song Name\alto-yoursong.opus
Your Song Name\alto-yoursong.aac
```

To edit it on GitHub, open the file, click the pencil icon, make your changes and click **Commit changes**. On Windows, `songs/DirToText.bat` can rebuild the whole list for you (see below).

### Step 5: Turn On Your Website

1. On your GitHub copy, go to **Settings** → **Pages**
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**, choose the **main** branch and the **/ (root)** folder, then click **Save**
3. After a minute or two, go to `https://your-github-username.github.io/choir-practice-helper/` (replace `your-github-username` with your GitHub username)
4. You can now see your own songs!

### Optional: Remove the Visitor Counter

The page counts visits with GoatCounter, reporting to the original author's account. To stop that, delete the `<script data-goatcounter=...>` tag from `index.html`, and remove the `goatcounter` addresses and the `sha384-...` hash from the `Content-Security-Policy` line near the top of the same file.

The page also reports anything its `Content-Security-Policy` blocks to the original author's report-uri.com account. To stop that, delete the `csp-report-uri` block and the `<script src="csp-report.js">` tag from `index.html`, and remove `https://greeky.report-uri.com` from the `Content-Security-Policy` line.

---

## For more technical help

The app keeps only the current song decoded (uncompressed audio is about 33 MB per 3-minute voice), and caches up to 40 compressed audio files, evicting the oldest songs as needed. Switching back to an earlier song decodes it again from its cached compressed files, without downloading them again. A song with more than 40 files is played without retaining it in the compressed cache. Currently playing and in-flight audio may temporarily use additional memory.

If you need help converting audio files to the right format, the `songs` folder contains these Windows helper scripts. They need [ffmpeg](https://ffmpeg.org/) (`winget install ffmpeg`), convert every MP3, WAV, FLAC, M4A, OGG, WMA, AIFF or ALAC file under `songs`, and produce mono output:

- `ConvertToAAC.bat` – converts audio to AAC format
- `ConvertToOpusMono.bat` – converts audio to Opus format
- `DirToText.bat` – runs both conversions, then rebuilds `audio_paths.txt` from all the `.opus` and `.aac` files

## Speed-related stuttering (fixed 2026-12-14)

Phones stuttered at speeds other than 1.0x, and in Android Firefox the stuttering happened even with granular synthesis bypassed. The cause was the hidden near-silent media element: its `playbackRate` was set to the song speed, so the browser time-stretched it. The element now always plays at 1x and loops, free-running rather than following the playhead, and the system media controls take their position and speed from the Media Session position state. With that change, Android Firefox played without stuttering. The lock-screen position and speed now depend on the browser honouring `setPositionState`, and the element's own position no longer matches the song.

The URL flags used during the investigation (`grainProfile=1`, `speedDiagnostic=rate` and `silentTrackRate=fixed`) have been removed. The notes below record the investigation.

The current settings (2026-12-14) depend on speed: 120 ms grains about 45 ms apart at 0.6x, shortening to 80 ms grains about 30 ms apart at 1.5x and above. They replace the fixed 160 ms / 60 ms settings, which in turn replaced the 120 ms / 30 ms settings used in the findings below. The duration-to-spacing ratio stays at 8/3 so the level matches 1.0x playback. The scheduler now looks 750 ms ahead instead of 250 ms. After a late timer it restarts at least 40 ms ahead (or twice `baseLatency`) instead of 10 ms. Its timer runs in a Worker (`grain-timer-worker.js`) when one can be started. The granular playback start message reports `grainDurationMs`, `grainPeriodMs`, `lookaheadSeconds`, `recoveryLeadSeconds` and `workerTimer`, so the console can confirm which version is running. Shorter grains create more nodes than 160 ms / 60 ms did (about a third more at 0.6x, twice as many at 1.5x and above).

### Local findings (2026-12-11)

In headless Edge 158 on Windows, **All I Want For Xmas** loaded five voice tracks and the near-silent media track. With profiling enabled and the page visible, approximately 12.5 seconds were tested at 1.0x, 0.6x, 0.8x, 1.4x and 2.0x; 0.6x was repeated twice and 0.8x once in a fresh browser session. The media element was playing and the audio context remained running. The 1.0x baseline bypassed the granular engine.

One 0.6x run recorded a 380 ms `envelopeSetup` maximum and four late sources (minimum lead -132 ms), without a scheduler-late warning. The two repeated 0.6x runs had no late sources and maxima of 2.1 ms and 1.6 ms for envelope setup. Other granular runs also had no late sources. Across the non-spike runs, envelope setup accounted for roughly 181–193 ms total per run, versus 71–79 ms for source setup. These are elapsed main-thread measurements and can include interruptions; the isolated spike does not establish which Web Audio operation caused it.

This was a short desktop, headless test, not an audible or phone test. Phone profiles, especially when stuttering occurs or the screen is locked, are still needed to determine whether scheduling delays, node setup, audio rendering, or something else is responsible.

### Android Firefox findings (2026-12-11)

A remote USB console capture of five-track playback recorded approximately 48 seconds at 0.6x and 16 seconds at 2.0x. Both runs reported a running audio context and visible page, no late scheduler batches or late sources, and at least 51 ms of source lead. Maximum timer delays were 16 ms and 13 ms respectively; maximum scheduler-call times were 10 ms and 5 ms. The 0.6x run scheduled 8,065 sources, peaking at 75 active/scheduled sources.

The listener reported stuttering during both steady-speed runs. These measurements do not show main-thread scheduling falling behind, but they do not measure audio-thread rendering or the sound produced by the granular algorithm. Rapid speed changes in the capture restarted playback several times; those transitions should be assessed separately from steady-speed playback. The capture does not establish locked-screen behavior.

With profiling disabled, a subsequent capture recorded about 22 seconds at 1.0x followed by 44 seconds at 0.6x, with zero late scheduler batches at 0.6x. The listener reported clean playback at 1.0x and continued stuttering at 0.6x. The speeds played different portions of the song. This makes profiling overhead alone an unlikely explanation, but the capture cannot distinguish audio-rendering load from artifacts in the granular algorithm.

After the silent-track drift correction, a further A/B capture recorded about 27 seconds of normal granular playback at 0.6x with zero late scheduler batches, followed by a separate direct-rate diagnostic run of about 28 seconds. The listener confirmed the direct-rate run was also at 0.6x and that both runs stuttered. This makes granular synthesis alone an unlikely explanation. The logs do not establish whether both runs covered the same passage or identify the cause; the near-silent media element and browser/device audio paths remain common to both.
