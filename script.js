const rewindButton = document.getElementById('rewind')
const fastForwardButton = document.getElementById('fastForward')
const playPauseButton = document.getElementById('playPause')
const stopButton = document.getElementById('stop')
const audioStatus = document.getElementById('audioStatus')
// Created in script rather than written in the HTML.
const audioOutput = document.createElement('audio')
audioOutput.id = 'audioOutput'
audioOutput.preload = 'auto'
audioOutput.playsInline = true
document.getElementById('audioOutputContainer').appendChild(audioOutput)
const trackProgressContainer = document.getElementById('trackProgressContainer')
const speedContainer = document.getElementById('speedContainer')
const backingVolumeControl = document.getElementById('backingVolumeControl')
const panningControls = document.getElementById('panningControls')
const progressLabel = document.getElementById('progressLabel')
const trackProgressSlider = document.getElementById('trackProgress')
const loopToggleButton = document.getElementById('loopToggle')
const speedControl = document.getElementById('speedControl')
const speedLabel = document.getElementById('speedLabel')
const trackVolumes = document.getElementById('trackVolumes')
const panPresets = document.getElementById('panPresets')
const songSelect = document.getElementById('songSelect')
const fullMonoButton = document.getElementById('presetFullMono')
const fullStereoButton = document.getElementById('presetChoirStereo')
const leaderStereoButton = document.getElementById('presetLeaderStereo')
const backingVolumeSlider = document.getElementById('backingVolume')

let isLoadingAudio = false
let songFolder = "Accentuate"
let songLoadGeneration = 0

let muteButtons = []
let trackVolumeSliders = []
let presetButtons = []
let panningSliders = []

const voiceNamesByOrder = ['soprano', 'alto', 'tenor', 'bass', 'top', 'middle', 'bottom', 'voice']
const voiceLabels = { soprano: 'S', alto: 'A', tenor: 'T', bass: 'B', voice: 'V', top: 'Top', middle: 'Mid', bottom: 'Bot' }
// Keep the rewind and fast-forward aria-labels in index.html in step with this value.
const SEEK_SKIP_SECONDS = 5

// The singer's settings are remembered between visits and songs: their own part (hero voice), the practice speed,
// the backing level, the loop button, the last song picked, the pan preset and, per voice, volume, mute and pan.
const SETTINGS_KEY = 'choirPracticeHelper.settings'

function loadSavedSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY))
        return saved && typeof saved === 'object' ? saved : {}
    } catch (error) {
        return {}
    }
}

function saveSettings(changes) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...loadSavedSettings(), ...changes }))
    } catch (error) {
        // Storage can be unavailable or full (private browsing, blocked site data); the setting is just not remembered.
    }
}

// Volumes, mutes and pans are remembered per voice (soprano, alto, ...), so they carry over to every song with that voice.
function getSavedVoiceSettings(key) {
    const saved = loadSavedSettings()[key]
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
}

function saveVoiceSetting(key, voiceName, value) {
    saveSettings({ [key]: { ...getSavedVoiceSettings(key), [voiceName]: value } })
}

function restoreStateFromUrl() {
    const params = new URLSearchParams(window.location.search)

    // A song in the link wins; otherwise the last song picked comes back.
    const restoredSong = params.get('s') || loadSavedSettings().song
    const normalizedSong = typeof restoredSong === 'string' ? normalizeSongFolder(restoredSong) : ''

    if (normalizedSong) {
        songFolder = normalizedSong
    }
}

function updateUrlFromState() {
    const url = new URL(window.location.href)
    const params = url.searchParams

    if (songFolder) {
        params.set('s', String(songFolder))
    } else {
        params.delete('s')
    }

    url.search = params.toString() ? `?${params.toString()}` : ''
    window.history.replaceState({}, '', url.toString())
}

function resetUiForNewSong() {
    songLoadGeneration += 1
    playbackRequestId += 1
    isLoadingAudio = false
    stopSourceNodes()
    audioOutput.pause()
    clearSilentTrack()
    void releaseWakeLock()
    updateMediaSessionPlaybackState('none')
    if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null
        if ('setPositionState' in navigator.mediaSession) {
            navigator.mediaSession.setPositionState()
        }
    }

    trackBuffers = []

    sourceNodes = []
    gainNodes = []
    panners = []

    if (playPauseButton) {
        playPauseButton.textContent = '▶️'
        playPauseButton.setAttribute('aria-label', 'Play audio')
        playPauseButton.setAttribute('aria-pressed', 'false')
    }
    if (stopButton) {
        stopButton.disabled = true
        stopButton.textContent = '⏹️'
        stopButton.setAttribute('aria-label', 'Stop playback')
    }
    if (rewindButton) { rewindButton.disabled = true }
    if (fastForwardButton) { fastForwardButton.disabled = true }

    if (audioStatus) { audioStatus.textContent = '' }

    if (progressLabel) { progressLabel.textContent = '0:00 / 0:00' }
    if (trackProgressSlider) { trackProgressSlider.value = 0 }

    muteButtons = []
    mutedStates = []

    trackVolumeSliders = []
    if (trackVolumes) { trackVolumes.replaceChildren() }
    trackVolumeValues = []
    heroTrackIndex = -1

    presetButtons = []
    if (panPresets) { panPresets.hidden = true }

    if (backingVolumeControl) {
        backingVolumeControl.hidden = true
        if (typeof backingVolumeControl.setAttribute === 'function') {
            backingVolumeControl.setAttribute('aria-disabled', 'true')
        }
    }
    if (backingVolumeSlider) {
        backingVolumeSlider.disabled = true
    }

    if (speedContainer) { speedContainer.hidden = true }
    if (speedControl) { speedControl.value = 1 }
    if (speedLabel) { speedLabel.textContent = '1.0x' }
    playbackSpeed = 1
    activePlaybackSpeed = 1

    panningSliders = []
    if (panningControls) { panningControls.replaceChildren() }

    playhead = 0
    playbackStartedAt = 0
    isPlaying = false
    isPaused = true
    isSeeking = false
    resumePlaybackAfterSeeking = false

    clearInterval(progressTimer)
    progressTimer = null
}

function normalizePathValue(value) {
    return String(value || '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .replace(/\/$/, '')
}

function normalizeSongFolder(value) {
    return normalizePathValue(value)
        .replace(/^songs\//, '')
        .split('/')[0]
        .trim()
}

async function readAudioPaths() {
    const response = await fetch('./songs/audio_paths.txt')
    if (!response.ok) {
        throw new Error(`Could not read audio paths list: ${response.status}`)
    }

    return (await response.text())
        .split(/\r?\n/)
        .map((line) => normalizePathValue(line))
        .filter((line) => line && !line.startsWith('#'))
}

const audioPathsPromise = readAudioPaths()
const MAX_COMPRESSED_AUDIO_FILES = 40
const MAX_DECODED_AUDIO_TRACKS = 12
const songAudioBufferPrefetches = new Map()
const decodedAudioBufferCache = new Map()
const pendingAudioPrefetches = new Map()
const pendingAudioDecodes = new Map()

function cacheSongAudio(cache, cacheKey, entry, limit) {
    if (entry.count === 0 || entry.count > limit) {
        return
    }

    let cachedCount = Array.from(cache.values()).reduce((total, cached) => total + cached.count, 0)
    while (cachedCount + entry.count > limit) {
        const oldestKey = cache.keys().next().value
        cachedCount -= cache.get(oldestKey).count
        cache.delete(oldestKey)
    }
    cache.set(cacheKey, entry)
}

restoreStateFromUrl()

function getOptimalVoicePanValues(voiceCount, reverse = false) {
    if (voiceCount <= 1) {
        return [0]
    }

    const gap = 2 / (voiceCount - 1)
    const values = Array.from({ length: voiceCount }, (_, index) => -1 + index * gap)
    return reverse ? values.reverse() : values
}

function getVoiceOrder(file) {
    const lower = file.toLowerCase()

    if (lower.includes('soprano')) return 1
    if (lower.includes('alto')) return 2
    if (lower.includes('tenor')) return 3
    if (lower.includes('bass')) return 4
    if (lower.includes('top')) return 5
    if (lower.includes('middle')) return 6
    if (lower.includes('bottom')) return 7
    if (lower.includes('voice')) return 8

    if (lower.includes('sop')) return 1
    if (lower.includes('alt')) return 2
    if (lower.includes('ten')) return 3
    if (lower.includes('bas')) return 4
    if (lower.includes('mid')) return 6
    if (lower.includes('bot')) return 7

    return 9
}

function getSongFilesFromAudioPaths(audioPaths, targetFolder, extension = audioFileExtension) {
    return audioPaths
        .map((path) => normalizePathValue(path).replace(/^songs\//, ''))
        .filter((path) => {
            const [folderName] = path.split('/')
            return folderName === targetFolder
        })
        .filter((path) => path.toLowerCase().endsWith(extension.toLowerCase()))
        .map((path) => `./songs/${path}`)
        .sort((a, b) => getVoiceOrder(a) - getVoiceOrder(b))
}

// Fetch/decode progress is reported per cacheKey rather than per-call, since a song's audio is often already
// being fetched/decoded by a background prefetch by the time loadAudioBuffers() wants to show progress for it.
const songLoadProgressListeners = new Map()

function subscribeToLoadProgress(cacheKey, listener) {
    if (!songLoadProgressListeners.has(cacheKey)) {
        songLoadProgressListeners.set(cacheKey, new Set())
    }
    songLoadProgressListeners.get(cacheKey).add(listener)

    return () => {
        songLoadProgressListeners.get(cacheKey)?.delete(listener)
    }
}

function emitLoadProgress(cacheKey, phase, index, total) {
    songLoadProgressListeners.get(cacheKey)?.forEach((listener) => listener(phase, index, total))
}

function fetchAudioBlobs(urls, cacheKey, onFailure) {
    return urls.map(async (url, index) => {
        emitLoadProgress(cacheKey, 'download', index + 1, urls.length)

        try {
            const response = await fetch(url)
            if (!response.ok) {
                throw new Error(`Could not fetch ${url}: ${response.status}`)
            }

            return await response.blob()
        } catch (error) {
            onFailure()
            throw error
        }
    })
}

async function prefetchSongAudioBuffers(folder, extension = audioFileExtension) {
    const targetFolder = normalizeSongFolder(folder)
    if (!targetFolder) {
        return []
    }

    const cacheKey = `${targetFolder}|${extension}`
    const audioPaths = await audioPathsPromise
    const existing = songAudioBufferPrefetches.get(cacheKey) || pendingAudioPrefetches.get(cacheKey)
    if (existing) {
        return existing.promise
    }

    const songFilesForFolder = getSongFilesFromAudioPaths(audioPaths, targetFolder, extension)
    const entry = { count: songFilesForFolder.length, promise: null }
    const blobPromises = fetchAudioBlobs(songFilesForFolder, cacheKey, () => {
        if (songAudioBufferPrefetches.get(cacheKey) === entry) {
            songAudioBufferPrefetches.delete(cacheKey)
        }
    })
    entry.promise = Promise.resolve(blobPromises)
    pendingAudioPrefetches.set(cacheKey, entry)
    cacheSongAudio(songAudioBufferPrefetches, cacheKey, entry, MAX_COMPRESSED_AUDIO_FILES)
    void Promise.allSettled(blobPromises).then(() => {
        if (pendingAudioPrefetches.get(cacheKey) === entry) {
            pendingAudioPrefetches.delete(cacheKey)
        }
    })
    return entry.promise
}

function getSharedAudioContext() {
    if (!window.AudioContext && !window.webkitAudioContext) {
        throw new Error('Web Audio API is not supported in this browser.')
    }

    if (!audioContext) {
        audioContext = new (window.AudioContext || window.webkitAudioContext)()

        // Mobile OSes can suspend/interrupt the context (e.g. screen lock, phone call); resume it automatically if we were playing.
        audioContext.onstatechange = () => {
            console.log('AudioContext: state changed to', audioContext.state)
            if (isPlaying && (audioContext.state === 'suspended' || audioContext.state === 'interrupted')) {
                void audioContext.resume()
            }
        }
    }

    return audioContext
}

// A silent <audio> track as long as the song makes mobile browsers show OS media controls and keep playing with the
// screen locked. Web Audio stays the master clock (sample-accurate, tightly loaded); the silent track only follows it.
const SILENT_TRACK_SAMPLE_RATE = 8000
// Firefox Android appears to create its media notification only for audible media, so the track holds a 30 Hz sine at
// about -50 dBFS: far below what a phone speaker can reproduce, but not digital silence.
const SILENT_TRACK_TONE_HZ = 30
const SILENT_TRACK_TONE_AMPLITUDE = 100
const SILENT_TRACK_PRIMER_SECONDS = 1
const SILENT_TRACK_DRIFT_SECONDS = 0.25
// Diagnostic (?silentTrackRate=fixed): the media element stays at 1x, so the browser never has to time-stretch it while
// the mixer plays at another speed. It loops instead of following the playhead, and the system controls get their
// position from the Media Session position state.
const FIXED_SILENT_TRACK_RATE = new URLSearchParams(window.location.search).get('silentTrackRate') === 'fixed'

if (FIXED_SILENT_TRACK_RATE) {
    console.info('Silent track diagnostic enabled: the media element stays at 1x and is not kept in step with the playhead.')
}

let silentTrackUrl = null
let silentTrackDuration = 0

function createSilentWavBlob(duration) {
    const sampleCount = Math.round(duration * SILENT_TRACK_SAMPLE_RATE)
    if (!Number.isSafeInteger(sampleCount) || sampleCount < 1 || sampleCount > 0xffffffff - 36) {
        throw new Error('The song duration is not supported.')
    }
    const header = new ArrayBuffer(44)
    const view = new DataView(header)
    const writeText = (offset, text) => {
        for (let index = 0; index < text.length; index += 1) {
            view.setUint8(offset + index, text.charCodeAt(index))
        }
    }
    writeText(0, 'RIFF')
    const dataBytes = sampleCount * 2
    if (dataBytes > 0xffffffff - 36) {
        throw new Error('The song duration is not supported.')
    }
    view.setUint32(4, 36 + dataBytes, true)
    writeText(8, 'WAVEfmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true) // PCM
    view.setUint16(22, 1, true) // mono
    view.setUint32(24, SILENT_TRACK_SAMPLE_RATE, true)
    view.setUint32(28, SILENT_TRACK_SAMPLE_RATE * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeText(36, 'data')
    view.setUint32(40, dataBytes, true)
    const samples = new Int16Array(sampleCount)
    for (let index = 0; index < sampleCount; index += 1) {
        samples[index] = Math.round(SILENT_TRACK_TONE_AMPLITUDE * Math.sin(2 * Math.PI * SILENT_TRACK_TONE_HZ * index / SILENT_TRACK_SAMPLE_RATE))
    }
    return new Blob([header, samples], { type: 'audio/wav' })
}

// Returns true if the element's source changed. Before the song is decoded a short primer track is used, so that
// audioOutput.play() can still run inside the user's gesture.
function loadSilentTrack(songDuration) {
    const target = songDuration > 0 ? songDuration : SILENT_TRACK_PRIMER_SECONDS
    if (silentTrackUrl && silentTrackDuration === target) {
        return false
    }
    const previousUrl = silentTrackUrl
    silentTrackUrl = URL.createObjectURL(createSilentWavBlob(target))
    silentTrackDuration = target
    // Loop the primer so it never ends, and drops the media notification, while the song is still loading.
    audioOutput.loop = FIXED_SILENT_TRACK_RATE || !(songDuration > 0) || isLooping
    audioOutput.src = silentTrackUrl
    if (previousUrl) {
        URL.revokeObjectURL(previousUrl)
    }
    return true
}

function clearSilentTrack() {
    if (!silentTrackUrl) {
        return
    }
    URL.revokeObjectURL(silentTrackUrl)
    silentTrackUrl = null
    silentTrackDuration = 0
    audioOutput.removeAttribute('src')
    audioOutput.load()
}

function syncSilentTrack(position = getCurrentPlayhead()) {
    const songDuration = getTrackDuration()
    if (!silentTrackUrl || !(songDuration > 0) || silentTrackDuration !== songDuration) {
        return
    }
    try {
        if (FIXED_SILENT_TRACK_RATE) {
            // The element free-runs, so it must keep looping: at speeds below 1x the song outlasts the silent track.
            if (audioOutput.playbackRate !== 1) {
                audioOutput.playbackRate = 1
            }
            if (!audioOutput.loop) {
                audioOutput.loop = true
            }
            return
        }
        // Avoid redundant writes: touching playbackRate or currentTime right after play() can disturb the media notification.
        const target = Math.min(position, songDuration)
        if (audioOutput.playbackRate !== activePlaybackSpeed) {
            audioOutput.playbackRate = activePlaybackSpeed
        }
        if (!(Math.abs(audioOutput.currentTime - target) <= 0.05)) {
            audioOutput.currentTime = target
        }
    } catch (error) {
        console.warn('Unable to synchronize the silent media track.', error)
    }
}

let decodingAudioContext

// OfflineAudioContext can decode without a user gesture, unlike a real AudioContext.
function getDecodingAudioContext() {
    const OfflineAudioContextClass = window.OfflineAudioContext || window.webkitOfflineAudioContext
    if (!OfflineAudioContextClass) {
        throw new Error('Web Audio API is not supported in this browser.')
    }

    if (!decodingAudioContext) {
        decodingAudioContext = new OfflineAudioContextClass(1, 1, 44100)
    }

    return decodingAudioContext
}

class AudioDecodeError extends Error {
    constructor(message, extension, cause) {
        super(message, { cause })
        this.name = 'AudioDecodeError'
        this.extension = extension
    }
}

// canPlayType() reports what <audio> can play, but tracks are decoded by Web Audio, which may disagree. If Opus
// fails to decode, use AAC for the rest of the visit and drop the Opus downloads and decodes cached so far.
function switchToAacFallback(error) {
    if (audioFileExtension !== '.opus') {
        return
    }
    console.warn('Opus audio could not be decoded; switching to AAC.', error)
    audioFileExtension = '.aac'
    for (const cache of [songAudioBufferPrefetches, decodedAudioBufferCache]) {
        for (const key of Array.from(cache.keys())) {
            if (key.endsWith('|.opus')) {
                cache.delete(key)
            }
        }
    }
}

// Decodes buffers in the background so playback can start instantly once the user presses play.
// Subscribe via subscribeToLoadProgress(cacheKey, ...) to observe download/decode progress for a folder.
async function preloadSongAudioBuffers(folder) {
    const targetFolder = normalizeSongFolder(folder)
    if (!targetFolder) {
        return []
    }

    const extension = audioFileExtension
    const cacheKey = `${targetFolder}|${extension}`
    const audioPaths = await audioPathsPromise
    const existing = decodedAudioBufferCache.get(cacheKey) || pendingAudioDecodes.get(cacheKey)
    if (existing) {
        return existing.promise
    }

    const entry = { count: getSongFilesFromAudioPaths(audioPaths, targetFolder, extension).length, promise: null }
    entry.promise = (async () => {
        const context = getDecodingAudioContext()
        const audioBlobPromises = await prefetchSongAudioBuffers(targetFolder, extension)

        const results = await Promise.allSettled(audioBlobPromises.map(async (audioBlobPromise, index) => {
            const audioBlob = await audioBlobPromise
            emitLoadProgress(cacheKey, 'decode', index + 1, audioBlobPromises.length)

            // Firefox may detach buffers after decodeAudioData; decode from a fresh buffer each time.
            const arrayBuffer = await audioBlob.arrayBuffer()
            try {
                return await context.decodeAudioData(arrayBuffer)
            } catch (error) {
                throw new AudioDecodeError(`Could not decode audio track ${index + 1}.`, extension, error)
            }
        }))

        return results.map((result) => {
            if (result.status === 'rejected') {
                throw result.reason
            }
            return result.value
        })
    })().catch((error) => {
        if (decodedAudioBufferCache.get(cacheKey) === entry) {
            decodedAudioBufferCache.delete(cacheKey)
        }
        if (error instanceof AudioDecodeError && error.extension === '.opus') {
            switchToAacFallback(error)
        }
        throw error
    })
    pendingAudioDecodes.set(cacheKey, entry)
    cacheSongAudio(decodedAudioBufferCache, cacheKey, entry, MAX_DECODED_AUDIO_TRACKS)
    const clearPending = () => {
        if (pendingAudioDecodes.get(cacheKey) === entry) {
            pendingAudioDecodes.delete(cacheKey)
        }
    }
    void entry.promise.then(clearPending, clearPending)
    return entry.promise
}

async function populateSongSelect() {
    if (!songSelect) {
        return
    }

    const currentSelection = normalizeSongFolder(songSelect.value || songFolder)
    songSelect.replaceChildren()

    const placeholderOption = document.createElement('option')
    placeholderOption.value = ''
    placeholderOption.textContent = '-- Choose a song --'
    songSelect.appendChild(placeholderOption)

    try {
        const audioPaths = await audioPathsPromise
        const songFolders = [...new Set(audioPaths
            .map((path) => normalizeSongFolder(path))
            .filter(Boolean))].sort()

        if (songFolders.length === 0) {
            const fallbackOption = document.createElement('option')
            fallbackOption.value = ''
            fallbackOption.textContent = 'No songs found'
            fallbackOption.disabled = true
            songSelect.appendChild(fallbackOption)
            songSelect.value = ''
            return
        }

        songFolders.forEach((folderName) => {
            const option = document.createElement('option')
            option.value = folderName
            option.textContent = folderName
            songSelect.appendChild(option)
        })

        const selectedValue = songFolders.includes(currentSelection)
            ? currentSelection
            : songFolders[0]

        songFolder = selectedValue
        songSelect.value = selectedValue
        updateUrlFromState()
        void preloadSongAudioBuffers(songFolder)
        // Load the tracks now, so the first tap can start the real-length silent media track straight away.
        void setupAudio()
    } catch (error) {
        console.error('Error populating song select', error)
        const fallbackOption = document.createElement('option')
        fallbackOption.value = ''
        fallbackOption.textContent = 'No songs found'
        fallbackOption.disabled = true
        songSelect.appendChild(fallbackOption)
        songSelect.value = ''
    }
}

if (songSelect) {
    songSelect.addEventListener('change', async () => {
        const selectedSong = normalizeSongFolder(songSelect.value)
        if (!selectedSong) {
            return
        }

        songFolder = selectedSong
        saveSettings({ song: selectedSong })
        updateUrlFromState()
        resetUiForNewSong()

        void preloadSongAudioBuffers(songFolder)
        await setupAudio()
    })
}

function getExpectedTrackCount() {
    return trackBuffers.length || songFiles.length
}

function getTrackVoice(index) {
    const fileName = (songFiles[index] || '').split('/').pop()
    return voiceNamesByOrder[getVoiceOrder(fileName) - 1] || `Track ${index + 1}`
}

function createTrackControlRow(index, label, voiceName) {
    const row = document.createElement('div')
    row.className = 'trackControlRow'

    const labelElement = document.createElement('label')
    labelElement.textContent = label

    const muteButton = document.createElement('button')
    muteButton.type = 'button'
    muteButton.className = 'muteButton'
    muteButton.setAttribute('aria-label', `Mute ${voiceName}`)
    muteButton.setAttribute('aria-pressed', 'false')
    muteButton.textContent = '🔊'
    muteButton.addEventListener('click', () => {
        muteTrack(index)
        saveVoiceSetting('mutedVoices', voiceName, mutedStates[index] === true)
    })

    const volumeSlider = document.createElement('input')
    volumeSlider.type = 'range'
    volumeSlider.title = `${voiceName} Volume`
    volumeSlider.setAttribute('aria-label', `${voiceName} volume`)
    volumeSlider.className = 'trackVolume'
    volumeSlider.min = '0'
    volumeSlider.max = '1'
    volumeSlider.value = '1'
    volumeSlider.step = '0.05'
    volumeSlider.disabled = true
    volumeSlider.addEventListener('input', (event) => {
        changeVolume(event.target.value, index)
        saveVoiceSetting('voiceVolumes', voiceName, parseFloat(event.target.value))
    })

    const presetButton = document.createElement('button')
    presetButton.type = 'button'
    presetButton.className = 'presetButton'
    presetButton.setAttribute('aria-label', `Set ${voiceName} as hero voice`)
    presetButton.setAttribute('aria-pressed', 'false')
    presetButton.title = `Set ${voiceName} as hero voice`
    presetButton.textContent = '🦸'
    presetButton.addEventListener('click', () => {
        toggleHeroVoice(index)
        // The hero mix replaces any volumes and pans set by hand. Turning the hero off returns to choir stereo.
        saveSettings({
            heroVoice: heroTrackIndex === -1 ? null : getTrackVoice(heroTrackIndex),
            voiceVolumes: {},
            voicePans: {},
            ...(heroTrackIndex === -1 ? { panPreset: 'choirStereo' } : {}),
        })
    })

    row.append(labelElement, muteButton, volumeSlider, presetButton)
    return { row, muteButton, volumeSlider, presetButton }
}

function toggleHeroVoice(index) {
    const presetPanValues = Array.from({ length: getExpectedTrackCount() }, (_, voiceIndex) => voiceIndex === index
        ? 0
        : voiceIndex < index ? 1 : -1)
    const volumes = getHeroMixVolumes(index)

    if (heroTrackIndex === index) {
        heroTrackIndex = -1
        updateTrackVolumes(...getDefaultTrackVolumes())
        updatePanningValues(...getOptimalVoicePanValues(getExpectedTrackCount(), true))
        updateHeroPresetButtons()
        return
    }

    heroTrackIndex = index
    updateTrackVolumes(...volumes)
    updatePanningValues(...presetPanValues)
    updateHeroPresetButtons()
}

// Called once a song's controls and audio nodes exist. Each layer goes on top of the one before: the pan preset,
// then the hero voice, then any volumes and pans set by hand for this song's voices, then the mutes.
function applySavedMix() {
    try {
        const trackCount = getExpectedTrackCount()
        // The pan sliders start in choir stereo, so only a different saved preset needs applying.
        const presetName = loadSavedSettings().panPreset
        if (Object.hasOwn(PAN_PRESETS, presetName)) {
            updatePanningValues(...PAN_PRESETS[presetName](trackCount))
        }

        applySavedHeroVoice()

        const voices = Array.from({ length: trackCount }, (_, index) => getTrackVoice(index))
        const savedValue = (settings, voice, min, max) => {
            const value = parseFloat(settings[voice])
            return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null
        }

        const savedVolumes = getSavedVoiceSettings('voiceVolumes')
        updateTrackVolumes(...voices.map((voice, index) => savedValue(savedVolumes, voice, 0, 1) ?? trackVolumeValues[index]))

        const savedPans = getSavedVoiceSettings('voicePans')
        updatePanningValues(...voices.map((voice, index) => {
            const pan = savedValue(savedPans, voice, -1, 1)
            return pan ?? (panningSliders[index] ? panningSliders[index].value : 0)
        }))

        const savedMutes = getSavedVoiceSettings('mutedVoices')
        voices.forEach((voice, index) => {
            if (savedMutes[voice] === true && !mutedStates[index]) {
                muteTrack(index)
            }
        })
    } catch (error) {
        console.error('Error applying the saved mix', error)
    }
}

// Picks the singer's remembered part again, if this song has it.
function applySavedHeroVoice() {
    try {
        const voice = loadSavedSettings().heroVoice
        if (!voice || heroTrackIndex !== -1) {
            return
        }

        const index = Array.from({ length: getExpectedTrackCount() }, (_, trackIndex) => getTrackVoice(trackIndex))
            .indexOf(voice)
        if (index !== -1) {
            toggleHeroVoice(index)
        }
    } catch (error) {
        console.error('Error applying the saved hero voice', error)
    }
}

function buildTrackControlRows() {
    if (!trackVolumes) {
        return []
    }

    trackVolumes.replaceChildren()

    const rows = Array.from({ length: getExpectedTrackCount() }, (_, index) => {
        const voiceName = getTrackVoice(index)
        return createTrackControlRow(index, voiceLabels[voiceName] || voiceName, voiceName)
    })

    rows.forEach(({ row }) => {
        trackVolumes.appendChild(row)
    })

    return rows
}

function initializeMuteButtons() {
    const expectedMuteButtonCount = getExpectedTrackCount()
    muteButtons = Array.from(trackVolumes?.querySelectorAll('button.muteButton') || [])
        .slice(0, expectedMuteButtonCount)

    if (muteButtons.length !== expectedMuteButtonCount) {
        throw new Error(`Expected ${expectedMuteButtonCount} mute buttons, but found ${muteButtons.length}`)
    }
}

function initializeTrackVolumeSliders() {
    const expectedTrackVolumeSliderCount = getExpectedTrackCount()
    trackVolumeSliders = Array.from(trackVolumes?.querySelectorAll('input.trackVolume') || [])
        .slice(0, expectedTrackVolumeSliderCount)

    if (trackVolumeSliders.length !== expectedTrackVolumeSliderCount) {
        throw new Error(`Expected ${expectedTrackVolumeSliderCount} track volume sliders, but found ${trackVolumeSliders.length}`)
    }

    for (let index = 0; index < trackVolumeSliders.length; index += 1) {
        const slider = trackVolumeSliders[index]
        slider.disabled = false
    }
}

function initializePresetButtons() {
    const expectedPresetButtonCount = getExpectedTrackCount()
    presetButtons = Array.from(trackVolumes?.querySelectorAll('button.presetButton') || [])
        .slice(0, expectedPresetButtonCount)

    if (presetButtons.length !== expectedPresetButtonCount) {
        throw new Error(`Expected ${expectedPresetButtonCount} preset buttons, but found ${presetButtons.length}`)
    }
}

function createPanningControls() {
    if (!panningControls) {
        return []
    }

    panningControls.replaceChildren()

    return Array.from({ length: getExpectedTrackCount() }, (_, index) => {
        const voiceName = getTrackVoice(index)
        return {
            voiceName: voiceName.charAt(0).toUpperCase() + voiceName.slice(1),
            label: voiceLabels[voiceName] || voiceName,
        }
    }).map(({ voiceName, label }, index) => {
        const row = document.createElement('div')
        row.className = 'panControlRow'
        const leftLabel = document.createElement('span')
        leftLabel.textContent = `${label} Left`

        const slider = document.createElement('input')
        slider.type = 'range'
        slider.title = `${voiceName} Pan`
        slider.setAttribute('aria-label', `${voiceName} pan`)
        slider.className = 'pan'
        slider.min = '-1'
        slider.max = '1'
        slider.step = '0.01'
        slider.value = getOptimalVoicePanValues(getExpectedTrackCount(), true)[index]
        slider.disabled = true
        slider.addEventListener('input', (event) => {
            if (panners[index]) {
                panners[index].pan.value = parseFloat(event.target.value)
            }
            saveVoiceSetting('voicePans', getTrackVoice(index), parseFloat(event.target.value))
        })

        const rightLabel = document.createElement('span')
        rightLabel.textContent = 'Right'

        row.append(leftLabel, slider, rightLabel)
        panningControls.appendChild(row)
        return slider
    })
}

function initializePanningSliders() {
    const expectedPanningSliderCount = getExpectedTrackCount()

    panningSliders = Array.from(panningControls?.querySelectorAll('input.pan') || [])
        .slice(0, expectedPanningSliderCount)

    if (panningSliders.length !== expectedPanningSliderCount) {
        throw new Error(`Expected ${expectedPanningSliderCount} panning sliders, but found ${panningSliders.length}`)
    }

    for (let index = 0; index < panningSliders.length; index += 1) {
        const slider = panningSliders[index]
        slider.disabled = false
    }
}

// Prefer Opus (smaller files); fall back to AAC where Ogg Opus is unsupported (e.g. Safari before 18.4).
function canPlayOggOpus() {
    if (typeof audioOutput.canPlayType !== 'function') {
        return true
    }
    return audioOutput.canPlayType('audio/ogg; codecs="opus"') !== ''
}

// Can change to '.aac' at runtime: see switchToAacFallback().
let audioFileExtension = canPlayOggOpus() ? '.opus' : '.aac'

void preloadSongAudioBuffers(songFolder)

let songFiles = []

async function refreshSongFiles(targetFolder = songFolder) {
    if (!targetFolder) {
        return []
    }

    const normalizedFolder = normalizeSongFolder(targetFolder)
    const audioPaths = await audioPathsPromise

    return getSongFilesFromAudioPaths(audioPaths, normalizedFolder)
}

let heroTrackIndex = -1
let backingVolume = parseFloat(backingVolumeSlider.value)

let audioContext
let isStartingPlayback = false
let playbackRequestId = 0
let trackBuffers = []
let gainNodes = []
let panners = []
let sourceNodes = []
let isPlaying = false
let isLooping = false
let isPaused = true
let isSeeking = false
let resumePlaybackAfterSeeking = false
let playhead = 0.0
let playbackStartedAt = 0.0
let progressTimer = null
let trackVolumeValues = []
let mutedStates = []
let playbackSpeed = 1.0
let activePlaybackSpeed = 1.0
let granularEngine = null
let wakeLock = null

// Stopping sources mid-waveform is heard as a click, so the mix passes through one more GainNode that ramps down before
// pausing, seeking and restarting stop the sources, and ramps back up whenever playback starts.
const FADE_OUT_SECONDS = 0.015
const FADE_IN_SECONDS = 0.01
const FADE_STOP_MARGIN_SECONDS = 0.005
let fadeGainNode = null

// Ramps the mix up from silence over the first moments of a start at the given context time.
function fadeInMix(when) {
    if (!fadeGainNode) {
        return
    }

    try {
        const gain = fadeGainNode.gain
        // Keep the fade-out of the sources being replaced; only drop events at or after the new start.
        gain.cancelScheduledValues(when)
        gain.setValueAtTime(0, when)
        gain.linearRampToValueAtTime(1, when + FADE_IN_SECONDS)
    } catch (error) {
        console.warn('Unable to fade the mix in.', error)
    }
}

// Ramps the mix down to silence. Returns the context time at which the sources can be stopped, or 0 when there is no
// fade (the sources should then be stopped immediately).
function fadeOutMix() {
    if (!fadeGainNode || !audioContext) {
        return 0
    }

    try {
        const now = audioContext.currentTime
        const gain = fadeGainNode.gain
        gain.cancelScheduledValues(now)
        // A ramp starts from the previous event, so anchor it at the current level.
        gain.setValueAtTime(gain.value, now)
        gain.linearRampToValueAtTime(0, now + FADE_OUT_SECONDS)
        return now + FADE_OUT_SECONDS + FADE_STOP_MARGIN_SECONDS
    } catch (error) {
        console.warn('Unable to fade the mix out.', error)
        return 0
    }
}

// Granular time-stretch: replays short overlapping grains at a scaled read-speed so pitch stays constant while tempo changes.
// A *fixed* grain period always beats with sustained vocal harmonics (audible as warbling), no matter how short it is,
// so on top of a high overlap ratio and a smooth Hann window, we randomize both the grain period and the read
// position per grain to remove the single beat frequency entirely rather than just shifting it.
// Grains are longest at the slowest speed, where each stretch of audio is repeated most, and shorter at fast speeds so
// consonants and note onsets are not smeared (SoundTouch's automatic mode follows the same pattern).
const GRAIN_DURATION_SLOW_MS = 120
const GRAIN_DURATION_FAST_MS = 80
const GRAIN_DURATION_SLOW_SPEED = 0.6
const GRAIN_DURATION_FAST_SPEED = 1.5
// Hann-windowed grains with randomized phases sum to the original power when duration / period = 8/3
// (mean of the squared window, 3/8, times the overlap). So the period follows the duration to keep the level matched to
// 1.0x playback; change this ratio only together with a gain correction of sqrt(period / (0.375 * duration)).
const GRAIN_OVERLAP_RATIO = 8 / 3
const GRAIN_PERIOD_JITTER_RATIO = 0.6
const GRAIN_POSITION_JITTER_MS = 8
// A long lookahead rides out main-thread pauses (much longer on phones). It delays nothing audible: volume, pan and mute
// act after the grains, and stopping cancels grains that are already scheduled.
const GRAIN_SCHEDULE_LOOKAHEAD_MS = 750
const GRAIN_SCHEDULE_INTERVAL_MS = 25
// After a late timer, the next grain starts at least this far ahead, so that it is still in the future by the time the
// audio thread renders it (phones render in larger blocks; see `getGrainRecoveryLeadSeconds`).
const GRAIN_MIN_RECOVERY_LEAD_MS = 40
const GRAIN_DIAGNOSTIC_INTERVAL_MS = 10000
const GRAIN_WARNING_INTERVAL_MS = 5000
const GRAIN_PROFILE_ENABLED = new URLSearchParams(window.location.search).get('grainProfile') === '1'
const DIRECT_SPEED_DIAGNOSTIC = new URLSearchParams(window.location.search).get('speedDiagnostic') === 'rate'

if (DIRECT_SPEED_DIAGNOSTIC) {
    console.info('Speed diagnostic enabled: direct playback changes pitch.')
}

const GRAIN_ENVELOPE_STEPS = 32
const GRAIN_ENVELOPE_CURVE = Float32Array.from(
    { length: GRAIN_ENVELOPE_STEPS },
    (_, index) => 0.5 * (1 - Math.cos((2 * Math.PI * index) / (GRAIN_ENVELOPE_STEPS - 1)))
)

function getGrainDurationSeconds(speed) {
    const progress = Math.min(1, Math.max(0,
        (speed - GRAIN_DURATION_SLOW_SPEED) / (GRAIN_DURATION_FAST_SPEED - GRAIN_DURATION_SLOW_SPEED)))
    return (GRAIN_DURATION_SLOW_MS + (GRAIN_DURATION_FAST_MS - GRAIN_DURATION_SLOW_MS) * progress) / 1000
}

function getGrainRecoveryLeadSeconds(audioContext) {
    return Math.max(GRAIN_MIN_RECOVERY_LEAD_MS / 1000, 2 * (audioContext.baseLatency || 0))
}

// One-shot timers for the granular scheduler. They run in a Worker (grain-timer-worker.js) when one can be started, so
// they keep their interval when the page is in the background; otherwise, or if the Worker fails, on the page itself.
const grainTimer = {
    worker: undefined, // undefined: not tried yet; null: not available
    pending: new Map(),
    nextId: 1,

    set(callback, delayMs) {
        const worker = this.getWorker()
        const handle = { id: this.nextId++, callback, timeoutId: null }
        if (worker) {
            this.pending.set(handle.id, handle)
            worker.postMessage({ type: 'set', id: handle.id, delayMs })
        } else {
            handle.timeoutId = setTimeout(callback, delayMs)
        }
        return handle
    },

    clear(handle) {
        if (!handle) { return }
        if (handle.timeoutId !== null) {
            clearTimeout(handle.timeoutId)
        } else if (this.pending.delete(handle.id) && this.worker) {
            this.worker.postMessage({ type: 'clear', id: handle.id })
        }
    },

    getWorker() {
        if (this.worker !== undefined) { return this.worker }
        this.worker = null
        if (!window.Worker) { return null }
        try {
            const worker = new window.Worker('grain-timer-worker.js')
            worker.onmessage = ({ data: id }) => {
                const handle = this.pending.get(id)
                if (handle) {
                    this.pending.delete(id)
                    handle.callback()
                }
            }
            worker.onerror = (error) => {
                console.warn('Grain timer worker failed; using page timers instead.', error && error.message)
                this.fallBack()
            }
            this.worker = worker
        } catch (error) {
            console.warn('Grain timer worker unavailable; using page timers instead.', error)
        }
        return this.worker
    },

    // Moves any waiting timers onto page timers, firing them straight away since their worker timing is lost.
    fallBack() {
        if (this.worker) { this.worker.terminate() }
        this.worker = null
        this.pending.forEach((handle) => {
            handle.timeoutId = setTimeout(handle.callback, 0)
        })
        this.pending.clear()
    },
}

function recordGrainTiming(profile, name, startedAt) {
    const elapsed = performance.now() - startedAt
    const timing = profile.timings[name] || { calls: 0, totalMs: 0, maxMs: 0 }
    timing.calls += 1
    timing.totalMs += elapsed
    timing.maxMs = Math.max(timing.maxMs, elapsed)
    profile.timings[name] = timing
}

class GranularEngine {
    constructor(audioContext) {
        this.audioContext = audioContext
        this.timer = null
        this.nextGrainTime = 0
        this.startPlayhead = 0
        this.startContextTime = 0
        this.speed = 1
        this.grainDuration = getGrainDurationSeconds(1)
        this.grainPeriod = this.grainDuration / GRAIN_OVERLAP_RATIO
        this.sources = new Set()
        this.diagnostics = null
    }

    start(startPlayhead, speed, startContextTime) {
        this.stop()
        const startedAt = GRAIN_PROFILE_ENABLED ? performance.now() : 0
        this.startPlayhead = startPlayhead
        this.speed = speed
        this.grainDuration = getGrainDurationSeconds(speed)
        this.grainPeriod = this.grainDuration / GRAIN_OVERLAP_RATIO
        this.startContextTime = startContextTime
        this.nextGrainTime = startContextTime
        this.diagnostics = {
            grains: 0,
            lateBatches: 0,
            maxLateness: 0,
            nextReport: startContextTime + GRAIN_DIAGNOSTIC_INTERVAL_MS / 1000,
            nextWarning: 0,
            profile: GRAIN_PROFILE_ENABLED ? {
                timings: {},
                branches: {
                    schedulerCalls: 0, lateBatches: 0, warnings: 0, reports: 0, endOfTrack: 0,
                    grains: 0, missingGain: 0, pastBufferEnd: 0, shortenedGrains: 0,
                    sourcesStarted: 0, lateSources: 0, sourcesEnded: 0, sourcesStopped: 0,
                    nonRunningContext: 0,
                },
                maxActiveSources: 0,
                minSourceLeadMs: null,
                maxTimerDelayMs: 0,
                nextTimerDue: null,
            } : null,
        }
        console.debug('Granular playback started', {
            speed, startPlayhead, tracks: trackBuffers.length,
            sampleRate: this.audioContext.sampleRate,
            grainDurationMs: this.grainDuration * 1000,
            grainPeriodMs: this.grainPeriod * 1000,
            lookaheadSeconds: GRAIN_SCHEDULE_LOOKAHEAD_MS / 1000,
            intervalMs: GRAIN_SCHEDULE_INTERVAL_MS,
            recoveryLeadSeconds: getGrainRecoveryLeadSeconds(this.audioContext),
            workerTimer: Boolean(grainTimer.getWorker()),
        })
        this.scheduleAheadLoop()
        if (this.diagnostics.profile) {
            recordGrainTiming(this.diagnostics.profile, 'start', startedAt)
        }
    }

    // Stops the grains at the given context time (so a fade can finish), or immediately when no time is given.
    stop(when) {
        const profile = this.diagnostics && this.diagnostics.profile
        const startedAt = profile ? performance.now() : 0
        grainTimer.clear(this.timer)
        this.timer = null
        this.sources.forEach((source) => {
            if (when) {
                source.stop(when)
            } else {
                source.stop()
            }
            if (profile) { profile.branches.sourcesStopped += 1 }
        })
        this.sources.clear()
        if (this.diagnostics) {
            if (profile) {
                recordGrainTiming(profile, 'stop', startedAt)
                this.reportProfile('stop')
            }
            console.debug('Granular playback stopped', {
                speed: this.speed,
                grains: this.diagnostics.grains,
                lateBatches: this.diagnostics.lateBatches,
                maxLatenessSeconds: this.diagnostics.maxLateness,
            })
            this.diagnostics = null
        }
    }

    reportProfile(reason) {
        const profile = this.diagnostics.profile
        console.info('Granular profile', JSON.stringify({
            reason, speed: this.speed, tracks: trackBuffers.length,
            audioTime: this.audioContext.currentTime, contextState: this.audioContext.state,
            visibility: document.visibilityState,
            sampleRate: this.audioContext.sampleRate,
            baseLatency: this.audioContext.baseLatency, outputLatency: this.audioContext.outputLatency,
            activeSources: this.sources.size,
            timings: profile.timings, branches: profile.branches,
            maxActiveSources: profile.maxActiveSources,
            minSourceLeadMs: profile.minSourceLeadMs,
            maxTimerDelayMs: profile.maxTimerDelayMs,
        }))
    }

    scheduleAheadLoop = () => {
        const diagnostics = this.diagnostics
        const profile = diagnostics.profile
        const startedAt = profile ? performance.now() : 0
        if (profile) {
            profile.branches.schedulerCalls += 1
            if (this.audioContext.state !== 'running') { profile.branches.nonRunningContext += 1 }
            if (profile.nextTimerDue !== null) {
                profile.maxTimerDelayMs = Math.max(profile.maxTimerDelayMs, startedAt - profile.nextTimerDue)
                profile.nextTimerDue = null
            }
        }
        const duration = getTrackDuration()
        const now = this.audioContext.currentTime

        if (this.nextGrainTime < now) {
            if (profile) { profile.branches.lateBatches += 1 }
            const lateness = now - this.nextGrainTime
            diagnostics.lateBatches += 1
            diagnostics.maxLateness = Math.max(diagnostics.maxLateness, lateness)
            if (now >= diagnostics.nextWarning) {
                if (profile) { profile.branches.warnings += 1 }
                console.warn('Granular scheduler fell behind; skipping stale grains', {
                    speed: this.speed,
                    latenessSeconds: lateness,
                    lateBatches: diagnostics.lateBatches,
                    activeSources: this.sources.size,
                    contextState: this.audioContext.state,
                })
                diagnostics.nextWarning = now + GRAIN_WARNING_INTERVAL_MS / 1000
            }
            this.nextGrainTime = now + getGrainRecoveryLeadSeconds(this.audioContext)
        }

        if (now >= diagnostics.nextReport) {
            if (profile) {
                profile.branches.reports += 1
                this.reportProfile('periodic')
            }
            console.debug('Granular scheduler status', {
                speed: this.speed,
                grains: diagnostics.grains,
                lateBatches: diagnostics.lateBatches,
                maxLatenessSeconds: diagnostics.maxLateness,
                activeSources: this.sources.size,
                contextState: this.audioContext.state,
            })
            diagnostics.nextReport = now + GRAIN_DIAGNOSTIC_INTERVAL_MS / 1000
        }

        while (this.nextGrainTime < now + GRAIN_SCHEDULE_LOOKAHEAD_MS / 1000) {
            const elapsedPosition = this.startPlayhead + (this.nextGrainTime - this.startContextTime) * this.speed

            if (duration > 0 && !isLooping && elapsedPosition >= duration) {
                if (profile) {
                    profile.branches.endOfTrack += 1
                    recordGrainTiming(profile, 'scheduleAheadLoop', startedAt)
                }
                this.timer = null
                return
            }

            // When looping, the grains keep coming and read the song again from its start.
            const bufferPosition = duration > 0 && isLooping ? elapsedPosition % duration : elapsedPosition
            this.scheduleGrain(this.nextGrainTime, bufferPosition)
            diagnostics.grains += 1
            this.nextGrainTime += this.grainPeriod * (1 + (Math.random() - 0.5) * GRAIN_PERIOD_JITTER_RATIO)
        }

        if (profile) {
            recordGrainTiming(profile, 'scheduleAheadLoop', startedAt)
            profile.nextTimerDue = performance.now() + GRAIN_SCHEDULE_INTERVAL_MS
        }
        this.timer = grainTimer.set(this.scheduleAheadLoop, GRAIN_SCHEDULE_INTERVAL_MS)
    }

    scheduleGrain(grainTime, bufferPosition) {
        const profile = this.diagnostics.profile
        const startedAt = profile ? performance.now() : 0
        if (profile) { profile.branches.grains += 1 }
        const jitteredPosition = Math.max(0, bufferPosition + (Math.random() - 0.5) * (GRAIN_POSITION_JITTER_MS / 1000))

        trackBuffers.forEach((buffer, index) => {
            const gainNode = gainNodes[index]
            if (!gainNode || jitteredPosition >= buffer.duration) {
                if (profile) {
                    if (!gainNode) { profile.branches.missingGain += 1 }
                    else { profile.branches.pastBufferEnd += 1 }
                }
                return
            }

            const grainDuration = Math.min(this.grainDuration, buffer.duration - jitteredPosition)
            if (profile && grainDuration < this.grainDuration) { profile.branches.shortenedGrains += 1 }

            const envelopeStartedAt = profile ? performance.now() : 0
            const envelope = this.audioContext.createGain()
            envelope.connect(gainNode)
            envelope.gain.setValueCurveAtTime(GRAIN_ENVELOPE_CURVE, grainTime, grainDuration)
            if (profile) { recordGrainTiming(profile, 'envelopeSetup', envelopeStartedAt) }

            const sourceStartedAt = profile ? performance.now() : 0
            const source = this.audioContext.createBufferSource()
            source.buffer = buffer
            source.connect(envelope)
            this.sources.add(source)
            source.onended = () => {
                if (profile) {
                    const endedAt = performance.now()
                    profile.branches.sourcesEnded += 1
                    this.sources.delete(source)
                    recordGrainTiming(profile, 'sourceEnded', endedAt)
                } else {
                    this.sources.delete(source)
                }
            }
            if (profile) { recordGrainTiming(profile, 'sourceSetup', sourceStartedAt) }
            if (profile) {
                const leadMs = (grainTime - this.audioContext.currentTime) * 1000
                profile.minSourceLeadMs = profile.minSourceLeadMs === null ? leadMs : Math.min(profile.minSourceLeadMs, leadMs)
                if (leadMs < 0) { profile.branches.lateSources += 1 }
                profile.maxActiveSources = Math.max(profile.maxActiveSources, this.sources.size)
            }
            const schedulingStartedAt = profile ? performance.now() : 0
            source.start(grainTime, jitteredPosition, grainDuration)
            source.stop(grainTime + grainDuration + 0.01)
            if (profile) {
                profile.branches.sourcesStarted += 1
                recordGrainTiming(profile, 'sourceStartAndStop', schedulingStartedAt)
            }
        })
        if (profile) { recordGrainTiming(profile, 'scheduleGrain', startedAt) }
    }
}

function setStatus(message) {
    if (audioStatus) {
        audioStatus.textContent = message
    }
}

function formatAudioLoadError(error, folder) {
    const baseMessage = `Unable to load audio for ${folder}.`

    if (!error || !error.message) {
        return baseMessage
    }

    return `${baseMessage} ${error.message}`
}

if (playPauseButton) {
    playPauseButton.addEventListener('click', () => {
        playPause()
    })
}

const PAN_PRESETS = {
    choirStereo: (trackCount) => getOptimalVoicePanValues(trackCount, true),
    fullMono: (trackCount) => new Array(trackCount).fill(0),
    leaderStereo: (trackCount) => getOptimalVoicePanValues(trackCount),
}

// A preset resets the whole mix, so it also forgets the hero voice and any volumes and pans set by hand.
function applyPanPreset(presetName) {
    heroTrackIndex = -1
    updateTrackVolumes(...getDefaultTrackVolumes())
    updatePanningValues(...PAN_PRESETS[presetName](getExpectedTrackCount()))
    updateHeroPresetButtons()
    saveSettings({ panPreset: presetName, heroVoice: null, voiceVolumes: {}, voicePans: {} })
}

function updateHeroPresetButtons() {
    // The label stays "Set X as hero voice"; aria-pressed says whether it is on.
    presetButtons.forEach((button, index) => {
        button.setAttribute('aria-pressed', heroTrackIndex === index ? 'true' : 'false')
    })
    updateBackingVolumeState()
}

function updateBackingVolumeState() {
    if (!backingVolumeControl || !backingVolumeSlider) {
        return
    }

    const isActive = heroTrackIndex !== -1
    backingVolumeSlider.disabled = !isActive
    if (typeof backingVolumeControl.setAttribute === 'function') {
        backingVolumeControl.setAttribute('aria-disabled', isActive ? 'false' : 'true')
    }
}

function getDefaultTrackVolumes(trackCount = getExpectedTrackCount()) {
    return new Array(trackCount).fill(1.0)
}

function getHeroMixVolumes(voiceIndex) {
    if (voiceIndex < 0 || voiceIndex >= getExpectedTrackCount()) {
        return null
    }

    const volumes = new Array(getExpectedTrackCount()).fill(backingVolume)
    volumes[voiceIndex] = 1.0
    return volumes
}

if (stopButton) {
    stopButton.addEventListener('click', () => {
        stop()
    })
}

if (rewindButton) {
    rewindButton.addEventListener('click', () => {
        rewind()
    })
}

if (fastForwardButton) {
    fastForwardButton.addEventListener('click', () => {
        fastForward()
    })
}

function rewind() {
    try {
        if (trackBuffers.length === 0) {
            return
        }

        const currentTime = getCurrentPlayhead()
        if (currentTime < SEEK_SKIP_SECONDS) {
            return
        }

        playhead = Math.max(0, currentTime - SEEK_SKIP_SECONDS)

        if (isPlaying) {
            startPlayback()
        } else {
            updateTrackProgress()
            updateMediaSessionPosition()
        }
    } catch (error) {
        console.error('Error during rewind', error)
    }
}

function fastForward() {
    try {
        if (trackBuffers.length === 0) {
            return
        }

        const duration = getTrackDuration()
        const currentTime = getCurrentPlayhead()
        if (currentTime > duration - SEEK_SKIP_SECONDS) {
            return
        }

        playhead = Math.min(duration, currentTime + SEEK_SKIP_SECONDS)

        if (isPlaying) {
            startPlayback()
        } else {
            updateTrackProgress()
            updateMediaSessionPosition()
        }
    } catch (error) {
        console.error('Error during fastForward', error)
    }
}

async function playPause() {
    if (isLoadingAudio || isStartingPlayback) {
        return
    }

    if (isPlaying) {
        pausePlayback()
        return
    }

    const loadGeneration = songLoadGeneration
    const requestId = ++playbackRequestId
    const isCurrentRequest = () => requestId === playbackRequestId && loadGeneration === songLoadGeneration
    isStartingPlayback = true
    try {
        getSharedAudioContext()
        const resumePromise = audioContext.state === 'suspended' ? audioContext.resume() : Promise.resolve()
        loadSilentTrack(getTrackDuration())
        await Promise.all([resumePromise, audioOutput.play()])
        if (!isCurrentRequest()) {
            return
        }

        if (!audioContext || trackBuffers.length === 0) {
            if (!await setupAudio()) {
                if (isCurrentRequest()) {
                    audioOutput.pause()
                }
                return
            }
        }

        if (!isCurrentRequest()) {
            return
        }

        if (audioContext.state === 'suspended') {
            await audioContext.resume()
        }

        if (!isCurrentRequest()) {
            return
        }

        // The song length is now known, so swap the primer for a silent track of the right length.
        if (loadSilentTrack(getTrackDuration())) {
            await audioOutput.play()
            if (!isCurrentRequest()) {
                return
            }
        }
        startPlayback()

        stopButton.disabled = false
        stopButton.textContent = '⏹️'
    } catch (error) {
        if (!isCurrentRequest()) {
            return
        }
        console.error('Error during audio setup', error)
        audioOutput.pause()
        setStatus('Unable to start audio playback. Please try again.')
    } finally {
        isStartingPlayback = false
    }
}

audioOutput.addEventListener('play', () => {
    if (!audioOutput.paused && !isPlaying && !isStartingPlayback && !isSeeking && trackBuffers.length > 0) {
        void playPause()
    }
})

audioOutput.addEventListener('pause', () => {
    if (!audioOutput.paused) {
        return
    }
    if (isStartingPlayback) {
        playbackRequestId += 1
    } else if (isPlaying) {
        pausePlayback()
    }
})

audioOutput.addEventListener('timeupdate', () => {
    if (isPlaying && !isSeeking && !isStartingPlayback) {
        const currentPlayhead = getCurrentPlayhead()
        if (Math.abs(audioOutput.currentTime - currentPlayhead) > SILENT_TRACK_DRIFT_SECONDS) {
            syncSilentTrack(currentPlayhead)
        }
    }
})

audioOutput.addEventListener('error', () => {
    console.error('Error playing silent media track', audioOutput.error)
    playbackRequestId += 1
    if (isPlaying) {
        pausePlayback()
    }
    setStatus('Unable to play the audio output.')
})

function stop() {
    try {
        playbackRequestId += 1
        stopSourceNodes()
        playhead = 0
        isPlaying = false
        isPaused = true
        audioOutput.pause()
        isSeeking = false
        resumePlaybackAfterSeeking = false
        clearInterval(progressTimer)
        playPauseButton.textContent = '▶️'
        playPauseButton.setAttribute('aria-label', 'Play audio')
        playPauseButton.setAttribute('aria-pressed', 'false')
        stopButton.disabled = true
        stopButton.textContent = '⏹️'
        updateTrackProgress()
        void releaseWakeLock()
        updateMediaSessionPlaybackState('paused')
        updateMediaSessionPosition()
    } catch (error) {
        console.error('Error during stop', error)
    }
}

async function requestWakeLock() {
    try {
        if (!('wakeLock' in navigator)) {
            console.log('Wake Lock: API not supported in this browser.')
            return
        }

        if (wakeLock) {
            return
        }

        wakeLock = await navigator.wakeLock.request('screen')
        console.log('Wake Lock: acquired.')

        wakeLock.addEventListener('release', () => {
            console.log('Wake Lock: released.')
            wakeLock = null
        })
    } catch (error) {
        console.error('Wake Lock: error acquiring lock', error)
    }
}

async function releaseWakeLock() {
    try {
        if (!wakeLock) {
            return
        }

        await wakeLock.release()
    } catch (error) {
        console.error('Wake Lock: error releasing lock', error)
    }
}

// The browser auto-releases the wake lock (and may suspend the AudioContext) when the tab is hidden; restore both once visible again.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isPlaying) {
        void requestWakeLock()
        if (audioContext && (audioContext.state === 'suspended' || audioContext.state === 'interrupted')) {
            void audioContext.resume()
        }
    }
})

function setupMediaSession() {
    if (!('mediaSession' in navigator)) {
        console.log('Media Session: API not supported in this browser.')
        return
    }

    const seek = (position) => {
        const duration = getTrackDuration()
        if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) {
            return
        }
        const target = Math.max(0, Math.min(duration, position))
        seekTrack(target / duration * 100, isPlaying && target < duration)
    }
    const handlers = [
        ['play', () => { if (isPaused) { void playPause() } }],
        ['pause', () => { if (isPlaying) { void playPause() } }],
        ['stop', () => stop()],
        ['seekbackward', (details) => seek(getCurrentPlayhead() - (details.seekOffset ?? 10))],
        ['seekforward', (details) => seek(getCurrentPlayhead() + (details.seekOffset ?? 10))],
        ['seekto', (details) => seek(details.seekTime)],
    ]
    for (const [action, handler] of handlers) {
        try {
            navigator.mediaSession.setActionHandler(action, handler)
        } catch (error) {
            if (!(error instanceof TypeError)) {
                throw error
            }
            console.warn(`Media Session: action "${action}" is not supported.`, error)
        }
    }
    console.log('Media Session: action handlers registered.')
}

function updateMediaSessionMetadata() {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
        return
    }

    // Replacing the metadata makes the browser fetch the artwork again, so
    // only build it when it is missing or the song has changed.
    const title = songFolder || 'Choir Practice Helper'
    if (navigator.mediaSession.metadata?.title === title) {
        return
    }

    navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'Brighton Swing Choir',
        album: 'Choir Practice Helper',
        artwork: [{ src: './bsclogo_216x216.png', sizes: '216x216', type: 'image/png' }],
    })
}

function updateMediaSessionPosition() {
    if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) {
        return
    }
    const duration = getTrackDuration()
    const position = getCurrentPlayhead()
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) {
        return
    }
    navigator.mediaSession.setPositionState({
        duration,
        position: Math.max(0, Math.min(duration, position)),
        playbackRate: isPlaying ? activePlaybackSpeed : playbackSpeed,
    })
}

function updateMediaSessionPlaybackState(state) {
    if (!('mediaSession' in navigator)) {
        return
    }

    if (navigator.mediaSession.playbackState === state) {
        return
    }

    navigator.mediaSession.playbackState = state
    console.log('Media Session: playback state set to', state)
}

setupMediaSession()

async function setupAudio() {
    const requestedSong = normalizeSongFolder(songFolder)
    const loadGeneration = songLoadGeneration

    try {
        getSharedAudioContext()

        // Resuming is left to playPause: without a user gesture, resume() can stay pending and would block loading.
        if (trackBuffers.length === 0) {
            await loadAudioBuffers(requestedSong, loadGeneration)
        }

        if (loadGeneration !== songLoadGeneration || requestedSong !== normalizeSongFolder(songFolder)) {
            return false
        }

        if (trackBuffers.length === 0) {
            throw new Error(`No decoded audio buffers loaded for ${songFolder}.`)
        }

        const trackCount = getExpectedTrackCount()
        if (trackVolumeValues.length !== trackCount) {
            trackVolumeValues = getDefaultTrackVolumes(trackCount)
            mutedStates = new Array(trackCount).fill(false)
        }

        const isNewMix = gainNodes.length === 0
        if (isNewMix) {
            if (!fadeGainNode) {
                fadeGainNode = audioContext.createGain()
                fadeGainNode.connect(audioContext.destination)
            }

            for (let index = 0; index < trackCount; index += 1) {
                const gainNode = audioContext.createGain()
                gainNode.gain.value = trackVolumeValues[index]

                const panner = audioContext.createStereoPanner()
                const panSlider = panningSliders[index]
                panner.pan.value = panSlider ? parseFloat(panSlider.value) : 0

                gainNode.connect(panner).connect(fadeGainNode)

                gainNodes[index] = gainNode
                panners[index] = panner
            }
        }

        if (isNewMix) {
            applySavedMix()
        }
        updateTrackProgress()
        return true
    } catch (error) {
        console.error('Error during setupAudio', error)
        if (loadGeneration === songLoadGeneration && requestedSong === normalizeSongFolder(songFolder)) {
            setStatus(formatAudioLoadError(error, requestedSong))
        }
        return false
    }
}

async function loadAudioBuffers(targetFolder = songFolder, loadGeneration = songLoadGeneration) {
    const requestedFolder = normalizeSongFolder(targetFolder)

    const isCurrentLoad = () =>
        loadGeneration === songLoadGeneration
        && requestedFolder === normalizeSongFolder(songFolder)

    try {
        isLoadingAudio = true
        playPauseButton.disabled = true
        if (isCurrentLoad()) {
            setStatus('Loading audio tracks...')
        }

        const refreshedSongFiles = await refreshSongFiles(requestedFolder)

        if (refreshedSongFiles.length === 0) {
            if (isCurrentLoad()) {
                setStatus(`No audio files found for ${requestedFolder}.`)
            }
            throw new Error(`No audio files found for ${requestedFolder}.`)
        }

        if (!isCurrentLoad()) {
            return
        }

        songFiles = refreshedSongFiles

        buildTrackControlRows()
        initializeMuteButtons()
        initializeTrackVolumeSliders()
        initializePresetButtons()
        createPanningControls()

        if (backingVolumeControl) {
            backingVolumeControl.hidden = false
        }

        panPresets.hidden = false
        trackProgressContainer.hidden = false
        if (speedContainer) { speedContainer.hidden = false }

        const cacheKey = `${requestedFolder}|${audioFileExtension}`
        const unsubscribeFromLoadProgress = subscribeToLoadProgress(cacheKey, (phase, index, total) => {
            if (!isCurrentLoad()) {
                return
            }
            const verb = phase === 'download' ? 'Downloading' : 'Decoding'
            setStatus(`${verb} audio track ${index} of ${total}...`)
        })

        let decodedBuffers
        try {
            decodedBuffers = await preloadSongAudioBuffers(requestedFolder)
        } finally {
            unsubscribeFromLoadProgress()
        }

        if (!isCurrentLoad()) {
            return
        }

        if (decodedBuffers.length !== songFiles.length) {
            throw new Error(`Expected ${songFiles.length} decoded buffers, but found ${decodedBuffers.length}`)
        }

        trackBuffers = decodedBuffers
        // Attach the silent media track now, so it is already loaded when the user taps Play.
        loadSilentTrack(getTrackDuration())
        initializePanningSliders()

        stopButton.textContent = '⏹️'

        setStatus(`Loaded ${songFiles.length} audio tracks for ${requestedFolder}.`)

    } catch (error) {
        if (error instanceof AudioDecodeError && error.extension !== audioFileExtension && isCurrentLoad()) {
            // Opus could not be decoded and switchToAacFallback() has run: load the AAC copies instead.
            return await loadAudioBuffers(targetFolder, loadGeneration)
        }
        console.error('Error during loadAudioBuffers', error)
        if (isCurrentLoad()) {
            setStatus(formatAudioLoadError(error, requestedFolder))
        }
        throw error
    } finally {
        if (isCurrentLoad()) {
            isLoadingAudio = false
            playPauseButton.disabled = false
        }
    }
}

function startPlayback() {
    try {
        if (trackBuffers.length === 0) {
            return
        }

        if (audioContext.state === 'suspended') {
            return
        }

        const duration = getTrackDuration()
        if (duration > 0 && playhead >= duration) {
            playhead = 0
        }

        stopSourceNodes()
        activePlaybackSpeed = playbackSpeed
        playbackStartedAt = audioContext.currentTime + 0.05
        const when = playbackStartedAt
        fadeInMix(when)

        if (DIRECT_SPEED_DIAGNOSTIC || Math.abs(activePlaybackSpeed - 1) < 0.001) {
            sourceNodes = []
            trackBuffers.forEach((buffer, index) => {
                const source = audioContext.createBufferSource()
                source.buffer = buffer
                // A looping source restarts at the sample, with no gap, unlike restarting from the progress timer.
                source.loop = isLooping
                if (DIRECT_SPEED_DIAGNOSTIC) { source.playbackRate.value = activePlaybackSpeed }
                source.connect(gainNodes[index])
                source.start(when, playhead)
                sourceNodes.push(source)
            })
        } else {
            if (!granularEngine) {
                granularEngine = new GranularEngine(audioContext)
            }
            granularEngine.start(playhead, activePlaybackSpeed, when)
        }

        syncSilentTrack(playhead)

        isPlaying = true
        isPaused = false
        isSeeking = false
        playPauseButton.textContent = '⏸️'
        playPauseButton.setAttribute('aria-label', 'Pause audio')
        playPauseButton.setAttribute('aria-pressed', 'true')
        stopButton.disabled = false
        clearInterval(progressTimer)
        progressTimer = setInterval(updateTrackProgress, 250)
        void requestWakeLock()
        updateMediaSessionMetadata()
        updateMediaSessionPlaybackState('playing')
        updateMediaSessionPosition()
    } catch (error) {
        console.error('Error during startPlayback', error)
    }
}

function pausePlayback(keepOutputPlaying = false) {
    try {
        if (!isPlaying) {
            return
        }

        playhead = getCurrentPlayhead()
        stopSourceNodes()
        isPlaying = false
        isPaused = true
        if (!keepOutputPlaying) {
            audioOutput.pause()
        }
        clearInterval(progressTimer)
        playPauseButton.textContent = '▶️'
        playPauseButton.setAttribute('aria-label', 'Play audio')
        playPauseButton.setAttribute('aria-pressed', 'false')
        void releaseWakeLock()
        updateMediaSessionPlaybackState('paused')
        updateMediaSessionPosition()
    } catch (error) {
        console.error('Error during pause', error)
    }
}

function stopSourceNodes() {
    try {
        // With a fade, the sources keep playing for a few milliseconds while the mix ramps down.
        const stopTime = fadeOutMix()
        sourceNodes.forEach((source) => {
            try {
                source.stop(stopTime)
            } catch (error) {
                // Ignore sources that have already finished.
            }
            if (!stopTime) {
                try {
                    source.disconnect()
                } catch (error) {
                    // Ignore disconnect errors.
                }
            }
        })
        sourceNodes = []

        if (granularEngine) {
            granularEngine.stop(stopTime || undefined)
        }
    } catch (error) {
        console.error('Error during stopSourceNodes', error)
    }
}

function getTrackDuration() {
    try {
        return trackBuffers[0] ? trackBuffers[0].duration : 0
    } catch (error) {
        console.error('Error during getTrackDuration', error)
    }
}

function getCurrentPlayhead() {
    try {
        if (!isPlaying || !audioContext) {
            return playhead
        }
        const position = playhead + Math.max(0, audioContext.currentTime - playbackStartedAt) * activePlaybackSpeed
        const duration = getTrackDuration()
        // While looping the audio wraps around by itself, so the playhead wraps with it.
        return isLooping && duration > 0 ? position % duration : position
    } catch (error) {
        console.error('Error during getCurrentPlayhead', error)
    }
}

function showSpeedLabel(value) {
    const speed = parseFloat(value)
    if (!isNaN(speed) && speedLabel) {
        speedLabel.textContent = `${speed.toFixed(1)}x`
    }
}

function changeSpeed(value) {
    try {
        const speed = parseFloat(value)
        if (isNaN(speed)) {
            return
        }

        if (isPlaying) {
            playhead = getCurrentPlayhead()
        }

        playbackSpeed = speed
        showSpeedLabel(speed)

        if (isPlaying) {
            startPlayback()
        } else {
            updateMediaSessionPosition()
        }
        saveSettings({ speed })
    } catch (error) {
        console.error('Error during changeSpeed', error)
    }
}

function formatTime(time) {
    try {
        const minutes = Math.floor(time / 60)
        const seconds = Math.floor(time % 60)
        return `${minutes}:${seconds.toString().padStart(2, '0')}`
    } catch (error) {
        console.error('Error during formatTime', error)
    }
}

// The visible label is not announced (it changes several times a second); the slider carries the spoken position.
function showProgressText(currentTime, duration) {
    progressLabel.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`
    if (typeof trackProgressSlider.setAttribute === 'function') {
        trackProgressSlider.setAttribute('aria-valuetext', `${formatTime(currentTime)} of ${formatTime(duration)}`)
    }
}

function updateTrackProgress() {
    try {
        const duration = getTrackDuration()
        if (!duration) {
            return
        }

        let currentTime = isPlaying ? getCurrentPlayhead() : playhead
        if (currentTime >= duration) {
            if (isLooping) {
                playhead = 0
                currentTime = 0
                startPlayback()
            } else {
                currentTime = duration
                playhead = duration
                stopSourceNodes()
                isPlaying = false
                isPaused = true
                audioOutput.pause()
                clearInterval(progressTimer)
                playPauseButton.textContent = '▶️'
                playPauseButton.setAttribute('aria-label', 'Play audio')
                playPauseButton.setAttribute('aria-pressed', 'false')
                void releaseWakeLock()
                updateMediaSessionPlaybackState('paused')
                updateMediaSessionPosition()
            }
        }

        trackProgressSlider.value = (100 * currentTime) / duration

        showProgressText(currentTime, duration)

        if (rewindButton) {
            rewindButton.disabled = currentTime < SEEK_SKIP_SECONDS
        }
        if (fastForwardButton) {
            fastForwardButton.disabled = currentTime > duration - SEEK_SKIP_SECONDS
        }
    } catch (error) {
        console.error('Error during updateTrackProgress', error)
    }
}

function getVolumeSpeakerEmoji(value) {
    if (value < 0.2) {
        return '🔈'
    }
    if (value < 0.7) {
        return '🔉'
    }
    return '🔊'
}

function applyTrackVolumes(values) {
    values.forEach((value, index) => {
        trackVolumeValues[index] = value

        const targetGain = mutedStates[index] ? 0 : value

        if (gainNodes[index]) {
            gainNodes[index].gain.value = targetGain
        }
        if (trackVolumeSliders[index]) {
            trackVolumeSliders[index].value = value
        }

        if (!mutedStates[index] && muteButtons[index]) {
            muteButtons[index].textContent = getVolumeSpeakerEmoji(value)
        }
    })
}

function updateTrackVolumes(...values) {
    try {
        applyTrackVolumes(values.map((value) => parseFloat(value)))
    } catch (error) {
        console.error('Error during updateTrackVolumes', error)
    }
}

function changeVolume(value, voiceIndex) {
    try {
        const volume = parseFloat(value)
        if (voiceIndex >= 0 && voiceIndex < getExpectedTrackCount()) {
            const updatedVolumes = [...trackVolumeValues]
            updatedVolumes[voiceIndex] = volume
            applyTrackVolumes(updatedVolumes)
        }
    } catch (error) {
        console.error('Error during changeVolume', error)
    }
}

function updatePanningValues(...panValues) {
    panValues.forEach((panValue, index) => {
        const slider = panningSliders[index]
        if (slider) {
            slider.value = panValue
        }
    })

    panners.forEach((panner, index) => {
        const slider = panningSliders[index]
        if (panner && slider) {
            panner.pan.value = parseFloat(slider.value)
        }
    })
}

function seekTrack(value, resumePlayback) {
    try {
        if (resumePlayback === undefined) {
            resumePlayback = isPlaying
        }

        const percent = parseFloat(value)
        if (trackBuffers.length === 0) {
            return
        }

        const duration = getTrackDuration()

        if (!isNaN(duration) && duration > 0) {
            playhead = (percent / 100) * duration

            if (resumePlayback) {
                startPlayback()
            } else {
                updateTrackProgress()
                updateMediaSessionPosition()
            }
        }
    } catch (error) {
        console.error('Error during seekTrack', error)
    }
}

function muteTrack(index) {
    if (index < 0 || index >= mutedStates.length) {
        return
    }

    mutedStates[index] = !mutedStates[index]
    const button = muteButtons[index]
    if (button) {
        button.textContent = mutedStates[index] ? '🔇' : getVolumeSpeakerEmoji(trackVolumeValues[index])
        // The label stays "Mute X"; aria-pressed says whether it is on. Changing both would be announced twice.
        button.setAttribute('aria-pressed', mutedStates[index] ? 'true' : 'false')
    }
    if (trackVolumeSliders[index]) {
        trackVolumeSliders[index].disabled = mutedStates[index]
    }

    if (gainNodes[index]) {
        gainNodes[index].gain.value = mutedStates[index] ? 0 : trackVolumeValues[index]
    }
}

trackProgressSlider.addEventListener('input', (event) => {
    if (!isSeeking) {
        resumePlaybackAfterSeeking = isPlaying
        isSeeking = true
        pausePlayback(true)
    }
    showProgressText((event.target.value / 100) * getTrackDuration(), getTrackDuration())
    seekTrack(event.target.value, false)
})

trackProgressSlider.addEventListener('change', (event) => {
    seekTrack(event.target.value, resumePlaybackAfterSeeking)
    isSeeking = false
    resumePlaybackAfterSeeking = false
})

function updateLoopToggleButton() {
    loopToggleButton.textContent = '🔁'
    loopToggleButton.setAttribute('aria-pressed', isLooping ? 'true' : 'false')
}

loopToggleButton.addEventListener('click', () => {
    // Read the position before the flag changes, because looping makes the playhead wrap.
    const position = isPlaying ? getCurrentPlayhead() : playhead
    isLooping = !isLooping
    saveSettings({ loop: isLooping })
    updateLoopToggleButton()
    audioOutput.loop = !(getTrackDuration() > 0) || isLooping
    if (isPlaying) {
        // The running sources were started with the old setting, so restart them at the same position.
        playhead = position
        startPlayback()
    }
})
updateLoopToggleButton()

if (speedControl) {
    // Dragging only previews the speed. Playback restarts once, when the slider is released (or a key press lands),
    // instead of at every step the slider crosses.
    speedControl.addEventListener('input', (event) => {
        showSpeedLabel(event.target.value)
    })
    speedControl.addEventListener('change', (event) => {
        changeSpeed(event.target.value)
    })
}

fullMonoButton.addEventListener('click', () => applyPanPreset('fullMono'))
fullStereoButton.addEventListener('click', () => applyPanPreset('choirStereo'))
leaderStereoButton.addEventListener('click', () => applyPanPreset('leaderStereo'))

backingVolumeSlider.addEventListener('input', () => {
    if (heroTrackIndex === -1) {
        return
    }

    backingVolume = parseFloat(backingVolumeSlider.value)
    // The backing level sets every voice's volume, replacing any set by hand.
    saveSettings({ backingVolume, voiceVolumes: {} })

    const volumes = getHeroMixVolumes(heroTrackIndex)
    if (volumes) {
        updateTrackVolumes(...volumes)
    }
})

// The speed, backing level and loop come back when the page loads. The speed still returns to 1.0x when another song
// is picked, as before; the mix (hero voice, pan preset, per-voice settings) is re-applied to each song (applySavedMix).
function restoreSavedSettings() {
    const saved = loadSavedSettings()

    const savedSpeed = parseFloat(saved.speed)
    if (Number.isFinite(savedSpeed)) {
        // The slider clamps the value to its range and steps, so read it back.
        speedControl.value = savedSpeed
        const speed = parseFloat(speedControl.value)
        if (Number.isFinite(speed)) {
            playbackSpeed = speed
            speedLabel.textContent = `${speed.toFixed(1)}x`
        }
    }

    if (saved.loop === true) {
        isLooping = true
        updateLoopToggleButton()
    }

    const savedBacking = parseFloat(saved.backingVolume)
    if (Number.isFinite(savedBacking)) {
        backingVolumeSlider.value = savedBacking
        const volume = parseFloat(backingVolumeSlider.value)
        if (Number.isFinite(volume)) {
            backingVolume = volume
        }
    }
}

restoreSavedSettings()
updateTrackProgress()
updateBackingVolumeState()
populateSongSelect()
