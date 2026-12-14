const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function createApp(duration = 30, options = {}) {
    const elements = new Map()
    function createElement() {
        return {
            value: '1',
            srcObject: null,
            paused: true,
            listeners: {},
            children: [],
            attributes: {},
            addEventListener(type, listener) { this.listeners[type] = listener },
            setAttribute(name, value) { this.attributes[name] = value },
            append(...children) { this.children.push(...children) },
            appendChild(child) { this.children.push(child) },
            replaceChildren() { this.children = [] },
            play() {
                if (options.playError) return Promise.reject(options.playError)
                this.paused = false
                return Promise.resolve()
            },
            pause() { this.paused = true },
            removeAttribute(name) { delete this[name] },
            load() {},
            querySelectorAll(selector) {
                const className = selector.split('.')[1]
                return this.children.flatMap((row) => row.children.filter((child) => child.className === className))
            },
        }
    }
    const document = {
        getElementById(id) {
            if (id === 'songSelect') return null
            if (!elements.has(id)) {
                elements.set(id, createElement())
            }
            return elements.get(id)
        },
        createElement(tag) {
            const element = createElement()
            if (tag === 'audio') elements.set('audioOutput', element)
            return element
        },
        addEventListener() {},
    }
    const sources = []
    const streamDestination = { stream: {} }
    const connections = []
    const gainConnections = []
    const audio = {
        currentTime: 0,
        state: 'running',
        destination: {},
        createMediaStreamDestination: options.noStream ? undefined : () => streamDestination,
        createGain() {
            const node = {
                connect(target) {
                    gainConnections.push([node, target])
                    return target
                },
                gain: {
                    value: 1,
                    setValueCurveAtTime() {},
                    cancelScheduledValues() {},
                    setValueAtTime() {},
                    linearRampToValueAtTime() {},
                },
            }
            return node
        },
        createStereoPanner() {
            return { pan: { value: 0 }, connect(node) { connections.push(node) } }
        },
        createBufferSource() {
            const source = {
                stops: [],
                playbackRate: { value: 1 },
                connect() {},
                disconnect() {},
                start(...args) { this.startArgs = args },
                stop(time) { this.stops.push(time) },
            }
            sources.push(source)
            return source
        },
    }
    const context = vm.createContext({
        document,
        window: {
            location: { search: options.search || '', href: `https://example.test/${options.search || ''}` },
            AudioContext: class {},
            OfflineAudioContext: options.OfflineAudioContext || class {},
            Worker: options.Worker,
        },
        performance: options.performance || { now: () => 0 },
        navigator: { platform: '', userAgent: '', ...options.navigator },
        MediaMetadata: options.MediaMetadata,
        TypeError,
        URLSearchParams,
        URL,
        Blob,
        localStorage: options.localStorage,
        console: options.console || console,
        fetch: options.fetch || (async () => ({ ok: true, text: async () => '' })),
        setTimeout: () => 1,
        clearTimeout() {},
        setInterval: () => 1,
        clearInterval() {},
        audio,
        duration,
    })
    const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8')
    vm.runInContext(source, context)
    vm.runInContext(`
        Math.random = () => 0.5
        audioContext = audio
        trackBuffers = [{ duration }]
        gainNodes = [{}]
    `, context)
    const changeSpeed = (value) => {
        const slider = elements.get('speedControl')
        slider.value = value
        // The audio follows the slider when it is released, which fires `change` after the last `input`.
        slider.listeners.input({ target: slider })
        slider.listeners.change({ target: slider })
    }
    return { context, audio, sources, elements, changeSpeed, streamDestination, connections, gainConnections }
}

test('speed labels use one decimal place for integer speeds', () => {
    const app = createApp()

    app.changeSpeed('1')
    assert.equal(app.elements.get('speedLabel').textContent, '1.0x')

    app.changeSpeed('2')
    assert.equal(app.elements.get('speedLabel').textContent, '2.0x')
})

test('loop button repeats the playing song without stopping or restarting the audio', () => {
    const app = createApp(10)
    const loopButton = app.elements.get('loopToggle')

    assert.equal(loopButton.textContent, '🔁')
    loopButton.listeners.click()
    assert.equal(loopButton.textContent, '🔁')
    assert.equal(loopButton.attributes['aria-pressed'], 'true')
    assert.equal(app.elements.get('audioOutput').loop, true)

    app.context.startPlayback()
    assert.equal(app.sources.length, 1)
    assert.equal(app.sources[0].loop, true)
    const previousSourceCount = app.sources.length

    // The source loops by itself, so passing the end of the song neither restarts nor stops anything.
    app.audio.currentTime = 12.05
    app.context.updateTrackProgress()
    assert.equal(vm.runInContext('isPlaying', app.context), true)
    assert.equal(app.sources.length, previousSourceCount)
    assert.deepEqual(app.sources[0].stops, [])
    assert.ok(Math.abs(vm.runInContext('getCurrentPlayhead()', app.context) - 2) < 1e-9)

    // Turning the loop off restarts the sources at the same wrapped position, and they no longer loop.
    loopButton.listeners.click()
    assert.equal(loopButton.textContent, '🔁')
    assert.equal(loopButton.attributes['aria-pressed'], 'false')
    assert.equal(app.elements.get('audioOutput').loop, false)
    assert.deepEqual(app.sources[0].stops, [0])
    assert.equal(app.sources.length, previousSourceCount + 1)
    assert.equal(app.sources.at(-1).loop, false)
    assert.ok(Math.abs(app.sources.at(-1).startArgs[1] - 2) < 1e-9)
    assert.equal(vm.runInContext('isPlaying', app.context), true)
})

test('granular grains wrap around the end of the song while looping', () => {
    const app = createApp(1)
    app.elements.get('loopToggle').listeners.click()
    app.changeSpeed('0.6')
    app.context.startPlayback()
    const previousCount = app.sources.length

    // The 1 s song ends after about 1.7 s of audio time at 0.6x; keep scheduling well past that.
    for (let tick = 1; tick <= 120; tick++) {
        app.audio.currentTime = tick * 0.025
        vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
    }
    const wrapped = app.sources.slice(previousCount)
    assert.ok(wrapped.length > 0)
    assert.ok(app.sources.at(-1).startArgs[0] > 2, 'grains must keep coming after the end of the song')
    assert.ok(app.sources.every((source) => source.startArgs[1] >= 0 && source.startArgs[1] < 1))
    assert.notEqual(vm.runInContext('granularEngine.timer', app.context), null)
    assert.ok(Math.abs(vm.runInContext('getCurrentPlayhead()', app.context) - ((3 - 0.05) * 0.6) % 1) < 1e-9)
})

test('dragging the speed slider only previews the speed until it is released', () => {
    const app = createApp()
    app.context.startPlayback()
    const slider = app.elements.get('speedControl')
    const sourceCount = app.sources.length

    for (const value of ['0.8', '0.6', '1.4']) {
        slider.value = value
        slider.listeners.input({ target: slider })
        assert.equal(app.elements.get('speedLabel').textContent, `${Number(value).toFixed(1)}x`)
    }
    assert.equal(vm.runInContext('activePlaybackSpeed', app.context), 1)
    assert.equal(app.sources.length, sourceCount)

    slider.listeners.change({ target: slider })
    assert.equal(vm.runInContext('activePlaybackSpeed', app.context), 1.4)
    assert.ok(app.sources.length > sourceCount)
})

test('pausing fades the mix out before stopping the sources, and starting fades it back in', async () => {
    const app = createApp()
    const events = []
    const createGain = app.audio.createGain
    app.audio.createGain = () => {
        const node = createGain()
        node.gain.cancelScheduledValues = (time) => events.push(['cancel', time])
        node.gain.setValueAtTime = (value, time) => events.push(['set', value, time])
        node.gain.linearRampToValueAtTime = (value, time) => events.push(['ramp', value, time])
        return node
    }
    const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`)
    vm.runInContext('gainNodes = []', app.context)
    await app.context.setupAudio()

    app.context.startPlayback()
    // Starting first stops whatever was playing (a no-op fade here), then fades the new sources in.
    const fadeIn = events.slice(-3)
    assert.deepEqual(fadeIn.map(([kind]) => kind), ['cancel', 'set', 'ramp'])
    close(fadeIn[0][1], 0.05)
    assert.equal(fadeIn[1][1], 0)
    close(fadeIn[1][2], 0.05)
    assert.equal(fadeIn[2][1], 1)
    close(fadeIn[2][2], 0.06)

    events.length = 0
    app.audio.currentTime = 1
    app.context.stop()
    assert.deepEqual(events.map(([kind]) => kind), ['cancel', 'set', 'ramp'])
    close(events[0][1], 1)
    close(events[1][2], 1)
    assert.equal(events[2][1], 0)
    close(events[2][2], 1.015)
    assert.equal(app.sources[0].stops.length, 1)
    close(app.sources[0].stops[0], 1.02)

    // Granular grains are stopped at the same moment, once the fade has finished.
    app.changeSpeed('0.6')
    app.context.startPlayback()
    const grains = app.sources.slice(1)
    assert.ok(grains.length > 0)
    app.audio.currentTime = 2
    app.context.stopSourceNodes()
    assert.ok(grains.every((grain) => grain.stops.length === 2))
    for (const grain of grains) {
        close(grain.stops[1], 2.02)
    }
})

test('changing speed while paused applies it when playback starts', () => {
    const app = createApp()
    app.changeSpeed('0.6')
    assert.equal(app.elements.get('speedLabel').textContent, '0.6x')
    assert.equal(app.sources.length, 0)

    app.context.startPlayback()
    assert.equal(vm.runInContext('activePlaybackSpeed', app.context), 0.6)
    assert.ok(app.sources.length > 0)
    assert.equal(vm.runInContext('granularEngine.speed', app.context), 0.6)
})

test('media session follows playback, seeking, speed, and song changes', async () => {
    const handlers = {}
    const positions = []
    const mediaSession = {
        setActionHandler(action, handler) { handlers[action] = handler },
        setPositionState(state) { positions.push(state) },
    }
    const app = createApp(30, {
        navigator: { mediaSession },
        MediaMetadata: class { constructor(data) { Object.assign(this, data) } },
    })
    vm.runInContext("songFolder = 'My Song'", app.context)
    app.context.startPlayback()
    assert.equal(mediaSession.metadata.title, 'My Song')
    assert.equal(mediaSession.metadata.artist, 'Brighton Swing Choir')
    assert.equal(mediaSession.metadata.album, 'Choir Practice Helper')
    assert.equal(mediaSession.metadata.artwork[0].src, './bsclogo_216x216.png')
    assert.equal(mediaSession.playbackState, 'playing')
    assert.equal(positions.at(-1).duration, 30)
    const firstMetadata = mediaSession.metadata

    app.audio.currentTime = 3.05
    handlers.pause()
    assert.equal(mediaSession.playbackState, 'paused')
    assert.ok(Math.abs(positions.at(-1).position - 3) < 1e-9)
    app.changeSpeed('0.6')
    assert.equal(positions.at(-1).playbackRate, 0.6)

    handlers.seekforward({ seekOffset: 4 })
    assert.ok(Math.abs(positions.at(-1).position - 7) < 1e-9)
    handlers.seekbackward({})
    assert.equal(positions.at(-1).position, 0)
    handlers.seekto({ seekTime: 12 })
    assert.equal(positions.at(-1).position, 12)
    await handlers.play()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(mediaSession.playbackState, 'playing')
    assert.equal(positions.at(-1).playbackRate, 0.6)
    // Resuming the same song must not replace the metadata (which refetches the artwork).
    assert.equal(mediaSession.metadata, firstMetadata)

    handlers.seekto({ seekTime: 20 })
    assert.equal(mediaSession.playbackState, 'playing')
    assert.ok(Math.abs(positions.at(-1).position - 20) < 1e-9)
    handlers.seekto({ seekTime: 100 })
    assert.equal(mediaSession.playbackState, 'paused')
    assert.equal(positions.at(-1).position, 30)
    app.context.resetUiForNewSong()
    assert.equal(mediaSession.playbackState, 'none')
    assert.equal(mediaSession.metadata, null)
    assert.equal(positions.at(-1), undefined)

    vm.runInContext("songFolder = 'Another Song'; trackBuffers = [{ duration }]; gainNodes = [{}]", app.context)
    app.context.startPlayback()
    assert.equal(mediaSession.metadata.title, 'Another Song')
    handlers.stop()
    assert.equal(mediaSession.playbackState, 'paused')
    assert.equal(positions.at(-1).position, 0)
})

test('plays the mixer directly and keeps a silent media element in step with it', async () => {
    const app = createApp()
    vm.runInContext('gainNodes = []', app.context)
    await app.context.setupAudio()
    const output = app.elements.get('audioOutput')
    // The panner feeds the shared mix-fade node, which is the only thing connected to the destination.
    assert.equal(app.connections.length, 1)
    const mixFade = app.connections[0]
    const toDestination = app.gainConnections.filter(([, target]) => target === app.audio.destination)
    assert.equal(toDestination.length, 1)
    assert.equal(toDestination[0][0], mixFade)

    await app.context.playPause()
    assert.equal(output.paused, false)
    assert.equal(vm.runInContext('isPlaying', app.context), true)
    app.audio.currentTime = 3.05
    output.paused = true
    output.listeners.pause()
    assert.equal(vm.runInContext('isPlaying', app.context), false)
    assert.ok(Math.abs(vm.runInContext('playhead', app.context) - 3) < 1e-9)

    output.paused = false
    output.listeners.play()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(vm.runInContext('isPlaying', app.context), true)
    const slider = app.elements.get('trackProgress')
    slider.value = '50'
    slider.listeners.input({ target: slider })
    assert.equal(output.paused, false)
    slider.listeners.change({ target: slider })
    assert.equal(vm.runInContext('isPlaying', app.context), true)
    app.context.stop()
    assert.equal(output.paused, true)
})

test('the silent track matches the song length, follows seeks and speed, and is released on song change', async () => {
    const app = createApp(30)
    vm.runInContext(`URL = { createObjectURL: (blob) => { const url = 'blob:' + (++globalThis.counter); globalThis.blobs.push(blob); return url }, revokeObjectURL: (url) => globalThis.revoked.push(url) }`, app.context)
    app.context.counter = 0
    app.context.blobs = []
    app.context.revoked = []
    vm.runInContext('gainNodes = []', app.context)
    const output = app.elements.get('audioOutput')

    await app.context.playPause()
    assert.equal(output.src, 'blob:1')
    assert.deepEqual(Array.from(app.context.revoked), [])
    const wav = Buffer.from(await app.context.blobs[0].arrayBuffer())
    assert.equal(wav.readUInt32LE(24), 8000)
    assert.equal(wav.readUInt32LE(40), 30 * 8000 * 2)
    assert.equal(wav.readUInt16LE(34), 16)
    const peak = Math.max(...Array.from({ length: 8000 }, (_, index) => Math.abs(wav.readInt16LE(44 + index * 2))))
    assert.ok(peak > 50 && peak < 200, `expected an inaudible but non-zero signal, got peak ${peak}`)
    assert.equal(wav.length, 44 + 30 * 8000 * 2)
    assert.equal(output.paused, false)

    app.audio.currentTime = 5
    const slider = app.elements.get('trackProgress')
    slider.value = '50'
    slider.listeners.input({ target: slider })
    slider.listeners.change({ target: slider })
    assert.equal(output.currentTime, 15)
    app.changeSpeed('0.6')
    assert.equal(output.playbackRate, 0.6)

    app.audio.currentTime = 10.05
    output.currentTime = 1
    output.listeners.timeupdate()
    assert.ok(Math.abs(output.currentTime - 18) < 1e-9)
    assert.ok(Math.abs(output.currentTime - vm.runInContext('getCurrentPlayhead()', app.context)) < 1e-9)
    const aligned = output.currentTime
    output.currentTime = aligned + 0.1
    output.listeners.timeupdate()
    assert.equal(output.currentTime, aligned + 0.1)

    app.audio.currentTime = 100
    output.currentTime = 0
    output.listeners.timeupdate()
    assert.equal(output.currentTime, 30)

    app.context.resetUiForNewSong()
    assert.deepEqual(Array.from(app.context.revoked), ['blob:1'])
    assert.equal(output.src, undefined)
})

test('the fixed-rate diagnostic keeps the silent track at 1x, looping and free-running', async () => {
    const positions = []
    const mediaSession = { setActionHandler() {}, setPositionState(state) { positions.push(state) } }
    const app = createApp(30, { search: '?silentTrackRate=fixed', navigator: { mediaSession } })
    vm.runInContext("URL = { createObjectURL: () => 'blob:fixed', revokeObjectURL() {} }", app.context)
    vm.runInContext('gainNodes = []', app.context)
    const output = app.elements.get('audioOutput')

    await app.context.playPause()
    assert.equal(output.src, 'blob:fixed')
    assert.equal(output.loop, true)
    assert.equal(output.playbackRate, 1)

    app.changeSpeed('0.6')
    assert.equal(vm.runInContext('activePlaybackSpeed', app.context), 0.6)
    assert.equal(output.playbackRate, 1)

    // Seeking and drift correction must not touch the free-running element.
    output.currentTime = 7
    app.audio.currentTime = 10.05
    output.listeners.timeupdate()
    assert.equal(output.currentTime, 7)
    const slider = app.elements.get('trackProgress')
    slider.value = '50'
    slider.listeners.input({ target: slider })
    slider.listeners.change({ target: slider })
    assert.equal(output.currentTime, 7)

    // Turning the song loop off must not let the element end before the slower song does.
    app.elements.get('loopToggle').listeners.click()
    app.elements.get('loopToggle').listeners.click()
    output.listeners.timeupdate()
    assert.equal(output.loop, true)

    // The system controls still get the real speed from the Media Session position state.
    assert.equal(positions.at(-1).playbackRate, 0.6)
})

test('loading the tracks attaches the real-length silent track before the first tap', async () => {
    const app = createApp(30, {
        OfflineAudioContext: class {
            async decodeAudioData() { return { duration: 30 } }
        },
        fetch: async (url) => url === './songs/audio_paths.txt'
            ? { ok: true, text: async () => 'Test/soprano.opus' }
            : { ok: true, blob: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) },
    })
    vm.runInContext("songFolder = 'Test'; trackBuffers = []; gainNodes = []; URL = { createObjectURL: (blob) => { globalThis.blobs.push(blob); return 'blob:real' }, revokeObjectURL() {} }", app.context)
    app.context.blobs = []
    assert.equal(await app.context.setupAudio(), true)
    const output = app.elements.get('audioOutput')
    assert.equal(output.src, 'blob:real')
    assert.equal(app.context.blobs[0].size, 44 + 30 * 8000 * 2)
    assert.equal(output.loop, false)
    assert.equal(output.paused, true)
})

test('a short silent primer starts the media element before the song has loaded', async () => {
    const app = createApp(30, { playError: new Error('blocked') })
    vm.runInContext("trackBuffers = []; URL = { createObjectURL: (blob) => { globalThis.blobs.push(blob); return 'blob:primer' }, revokeObjectURL() {} }", app.context)
    app.context.blobs = []
    await app.context.playPause()
    assert.equal(app.elements.get('audioOutput').src, 'blob:primer')
    assert.equal(app.context.blobs[0].size, 44 + 8000 * 2)
    assert.equal(app.elements.get('audioOutput').loop, true)
})
test('loading tracks does not wait for a suspended audio context to resume', async () => {
    const app = createApp()
    app.audio.state = 'suspended'
    app.audio.resume = () => new Promise(() => {})
    vm.runInContext('gainNodes = []', app.context)
    assert.equal(await app.context.setupAudio(), true)
})

test('reports media element playback failures without starting the mixer', async () => {
    const app = createApp(30, { playError: new Error('blocked') })
    await app.context.playPause()
    assert.equal(vm.runInContext('isPlaying', app.context), false)
    assert.equal(app.sources.length, 0)
    assert.match(app.elements.get('audioStatus').textContent, /Unable to start audio playback/)
})

test('stopping while audio output is starting prevents stale playback', async () => {
    const app = createApp()
    const output = app.elements.get('audioOutput')
    let finishPlay
    output.play = () => new Promise((resolve) => { finishPlay = resolve })
    const start = app.context.playPause()
    app.context.stop()
    finishPlay()
    await start
    assert.equal(vm.runInContext('isPlaying', app.context), false)
    assert.equal(app.sources.length, 0)
    assert.equal(output.paused, true)
})

test('a native pause during loading prevents the mixer from starting', async () => {
    let finishDownload
    const download = new Promise((resolve) => { finishDownload = resolve })
    const app = createApp(30, {
        OfflineAudioContext: class {
            async decodeAudioData() { return { duration: 30 } }
        },
        fetch: async (url) => url === './songs/audio_paths.txt'
            ? { ok: true, text: async () => 'Test/soprano.opus' }
            : download,
    })
    vm.runInContext("songFolder = 'Test'; trackBuffers = []; gainNodes = []", app.context)
    const start = app.context.playPause()
    await new Promise((resolve) => setImmediate(resolve))
    const output = app.elements.get('audioOutput')
    assert.equal(output.paused, false)
    output.paused = true
    output.listeners.pause()
    finishDownload({ ok: true, blob: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) })
    await start
    assert.equal(vm.runInContext('isPlaying', app.context), false)
    assert.equal(app.sources.length, 0)
    assert.equal(output.paused, true)
})

test('media session reports when a song finishes naturally', () => {
    const positions = []
    const mediaSession = {
        setActionHandler() {},
        setPositionState(state) { positions.push(state) },
    }
    const app = createApp(30, {
        navigator: { mediaSession },
        MediaMetadata: class { constructor(data) { Object.assign(this, data) } },
    })
    app.context.startPlayback()
    const playPause = app.elements.get('playPause')
    assert.equal(playPause.attributes['aria-label'], 'Pause audio')
    app.audio.currentTime = 31
    app.context.updateTrackProgress()
    assert.equal(mediaSession.playbackState, 'paused')
    assert.equal(positions.at(-1).position, 30)
    // The play button must not keep announcing "Pause audio" once the song has finished.
    assert.equal(playPause.attributes['aria-label'], 'Play audio')
    assert.equal(playPause.attributes['aria-pressed'], 'false')
})

test('the progress slider announces the position as spoken text, not a percentage', () => {
    const app = createApp(125)
    app.context.updateTrackProgress()
    const slider = app.elements.get('trackProgress')
    assert.equal(slider.attributes['aria-valuetext'], '0:00 of 2:05')
    assert.equal(app.elements.get('progressLabel').textContent, '0:00 / 2:05')

    slider.value = '50'
    slider.listeners.input({ target: slider })
    assert.equal(slider.attributes['aria-valuetext'], '1:02 of 2:05')
})

test('the full mono preset centres every track, however many there are', async () => {
    const app = createApp()
    vm.runInContext('trackBuffers = Array.from({ length: 8 }, () => ({ duration })); gainNodes = []', app.context)
    app.context.createPanningControls()
    app.context.initializePanningSliders()
    await app.context.setupAudio()
    const panners = vm.runInContext('panners', app.context)
    assert.equal(panners.length, 8)
    assert.ok(panners.some((panner) => panner.pan.value !== 0))

    app.elements.get('presetFullMono').listeners.click()
    assert.ok(panners.every((panner) => panner.pan.value === 0))
})

const SETTINGS_KEY = 'choirPracticeHelper.settings'

function createStorage(settings) {
    const data = new Map(settings ? [[SETTINGS_KEY, JSON.stringify(settings)]] : [])
    return {
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => { data.set(key, String(value)) },
        saved: () => JSON.parse(data.get(SETTINGS_KEY) || '{}'),
    }
}

async function loadSong(app, files) {
    vm.runInContext(`
        songFiles = ${JSON.stringify(files)}
        trackBuffers = songFiles.map(() => ({ duration }))
        gainNodes = []
        backingVolume = 0.2
    `, app.context)
    const rows = app.context.buildTrackControlRows()
    app.context.initializeMuteButtons()
    app.context.initializeTrackVolumeSliders()
    app.context.initializePresetButtons()
    app.context.createPanningControls()
    app.context.initializePanningSliders()
    await app.context.setupAudio()
    return rows
}

test('remembers the hero voice and applies it to each later song that has that voice', async () => {
    const storage = createStorage()
    const app = createApp(30, { localStorage: storage })

    let rows = await loadSong(app, ['./songs/A/sop-a.opus', './songs/A/alto-a.opus', './songs/A/tenor-a.opus'])
    assert.equal(vm.runInContext('heroTrackIndex', app.context), -1)
    rows[1].presetButton.listeners.click()
    assert.equal(storage.saved().heroVoice, 'alto')

    // The next song lists its voices in another order: the same voice becomes the hero.
    app.context.resetUiForNewSong()
    rows = await loadSong(app, ['./songs/B/bass-b.opus', './songs/B/tenor-b.opus', './songs/B/alto-b.opus'])
    assert.equal(vm.runInContext('heroTrackIndex', app.context), 2)
    assert.equal(rows[2].presetButton.attributes['aria-pressed'], 'true')
    const gains = vm.runInContext('gainNodes', app.context)
    assert.equal(gains[2].gain.value, 1)
    assert.equal(gains[0].gain.value, 0.2)

    // Clearing the hero voice is remembered too.
    rows[2].presetButton.listeners.click()
    assert.equal(storage.saved().heroVoice, null)
    app.context.resetUiForNewSong()
    await loadSong(app, ['./songs/C/sop-c.opus', './songs/C/alto-c.opus'])
    assert.equal(vm.runInContext('heroTrackIndex', app.context), -1)
})

test('restores the saved speed and backing volume on load and saves changes to them', () => {
    const storage = createStorage({ speed: 0.8, backingVolume: 0.35 })
    const app = createApp(30, { localStorage: storage })
    assert.equal(vm.runInContext('playbackSpeed', app.context), 0.8)
    assert.equal(app.elements.get('speedControl').value, 0.8)
    assert.equal(app.elements.get('speedLabel').textContent, '0.8x')
    assert.equal(vm.runInContext('backingVolume', app.context), 0.35)
    assert.equal(app.elements.get('backingVolume').value, 0.35)

    app.changeSpeed('1.4')
    assert.deepEqual(storage.saved(), { speed: 1.4, backingVolume: 0.35 })

    vm.runInContext('heroTrackIndex = 0; gainNodes = []', app.context)
    const backing = app.elements.get('backingVolume')
    backing.value = '0.5'
    backing.listeners.input()
    assert.equal(storage.saved().backingVolume, 0.5)
})

test('unusable or unwritable saved settings are ignored', () => {
    const storage = { getItem: () => '{not json', setItem() { throw new Error('storage is full') } }
    const app = createApp(30, { localStorage: storage })
    assert.equal(vm.runInContext('playbackSpeed', app.context), 1)
    app.changeSpeed('0.8')
    assert.equal(vm.runInContext('playbackSpeed', app.context), 0.8)
})

test('unsupported media session actions do not prevent other controls from registering', () => {
    const handlers = {}
    const mediaSession = {
        setActionHandler(action, handler) {
            if (action === 'seekbackward') throw new TypeError('unsupported')
            handlers[action] = handler
        },
    }
    createApp(30, { navigator: { mediaSession } })
    assert.equal(typeof handlers.play, 'function')
    assert.equal(typeof handlers.seekto, 'function')
})

test('changing speed during playback restarts at the current position and cancels old grains', () => {
    const app = createApp()
    app.context.startPlayback()
    app.audio.currentTime = 2.05
    app.changeSpeed('0.6')
    assert.equal(app.sources[0].stops.length, 1)
    assert.ok(Math.abs(vm.runInContext('playhead', app.context) - 2) < 1e-9)

    const oldGrains = app.sources.slice(1)
    assert.ok(oldGrains.length > 0)
    for (const grain of oldGrains) {
        const [time, position] = grain.startArgs
        assert.ok(Math.abs(position - (2 + (time - 2.1) * 0.6)) < 1e-9)
    }
    app.audio.currentTime = 4.1
    app.changeSpeed('1.4')
    assert.ok(oldGrains.every((source) => source.stops.length === 2 && source.stops[1] === undefined))
    assert.ok(Math.abs(vm.runInContext('playhead', app.context) - 3.2) < 1e-9)
    assert.equal(vm.runInContext('granularEngine.speed', app.context), 1.4)

    const newGrains = app.sources.slice(1 + oldGrains.length)
    assert.ok(newGrains.length > 0)
    for (const grain of newGrains) {
        const [time, position] = grain.startArgs
        assert.ok(Math.abs(position - (3.2 + (time - 4.15) * 1.4)) < 1e-9)
    }
    app.changeSpeed('1')
    assert.ok(newGrains.every((source) => source.stops.length === 2 && source.stops[1] === undefined))
    assert.ok(Math.abs(app.sources.at(-1).startArgs[1] - 3.2) < 1e-9)
    assert.equal(vm.runInContext('activePlaybackSpeed', app.context), 1)
})

test('direct-rate diagnostic plays each track at the requested speed and preserves the playhead', () => {
    const app = createApp(30, { search: '?speedDiagnostic=rate' })
    vm.runInContext('trackBuffers = [{ duration }, { duration }]; gainNodes = [{}, {}]', app.context)
    app.changeSpeed('0.6')
    app.context.startPlayback()

    assert.equal(app.sources.length, 2)
    assert.ok(app.sources.every((source) => source.playbackRate.value === 0.6))
    assert.ok(app.sources.every((source) => source.startArgs[0] === 0.05 && source.startArgs[1] === 0))
    assert.equal(vm.runInContext('granularEngine', app.context), null)

    app.audio.currentTime = 2.05
    app.changeSpeed('1.4')
    assert.equal(app.sources.length, 4)
    assert.ok(app.sources.slice(0, 2).every((source) => source.stops.length === 1))
    assert.ok(app.sources.slice(2).every((source) => source.playbackRate.value === 1.4))
    assert.ok(app.sources.slice(2).every((source) => Math.abs(source.startArgs[1] - 1.2) < 1e-9))
    assert.equal(vm.runInContext('granularEngine', app.context), null)

    app.context.stop()
    assert.ok(app.sources.slice(2).every((source) => source.stops.length === 1))
})

test('finishing grain scheduling leaves the last grains playing', () => {
    const app = createApp(0.02)
    app.changeSpeed('1.4')
    app.context.startPlayback()
    assert.ok(app.sources.length > 0)
    assert.ok(app.sources.every((source) => source.stops.length === 1 && source.stops[0] > 0))
})

test('lighter grains stay overlapping and limit node creation across five tracks', () => {
    const app = createApp()
    vm.runInContext(`
        trackBuffers = Array.from({ length: 5 }, () => ({ duration }))
        gainNodes = Array.from({ length: 5 }, () => ({}))
        let seed = 123456789
        Math.random = () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            return seed / 4294967296
        }
    `, app.context)
    app.changeSpeed('0.6')
    app.context.startPlayback()
    for (let tick = 1; tick <= 400; tick++) {
        app.audio.currentTime = tick * 0.025
        vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
    }

    assert.ok(app.sources.length >= 1050 && app.sources.length <= 1350, `unexpected source count: ${app.sources.length}`)
    for (let index = 0; index < app.sources.length; index += 5) {
        const [start, , duration] = app.sources[index].startArgs
        assert.ok(Math.abs(duration - 0.12) < 1e-9)
        assert.ok(app.sources.slice(index, index + 5).every((source) => source.startArgs[0] === start))
        if (index > 0) {
            const previous = app.sources[index - 5].startArgs
            assert.ok(start < previous[0] + previous[2], 'successive grains must overlap')
        }
    }
})

test('granular profiling is opt-in and reports timings, branches and scheduling delay', () => {
    let clock = 0
    const messages = []
    const testConsole = Object.create(console)
    testConsole.info = (message, data) => messages.push([message, JSON.parse(data)])
    const app = createApp(30, {
        search: '?grainProfile=1',
        performance: { now: () => clock++ },
        console: testConsole,
    })
    vm.runInContext('trackBuffers = [{ duration }, { duration: 0.01 }, { duration }]; gainNodes = [{}, {}, null]', app.context)
    app.changeSpeed('0.6')
    app.context.startPlayback()
    app.sources[0].onended()
    clock += 100
    app.audio.currentTime = 11
    vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
    app.context.stopSourceNodes()

    const reports = messages.filter(([message]) => message === 'Granular profile').map(([, data]) => data)
    assert.deepEqual(reports.map((report) => report.reason), ['periodic', 'stop'])
    const report = reports[1]
    assert.equal(report.speed, 0.6)
    assert.equal(report.tracks, 3)
    assert.equal(report.branches.schedulerCalls, 2)
    assert.equal(report.branches.lateBatches, 1)
    assert.equal(report.branches.sourcesEnded, 1)
    assert.ok(report.branches.missingGain > 0)
    assert.ok(report.branches.pastBufferEnd > 0)
    assert.ok(report.branches.sourcesStopped > 0)
    assert.ok(report.maxTimerDelayMs > 0)
    assert.ok(report.maxActiveSources > 0)
    assert.ok(report.timings.scheduleAheadLoop.calls >= 2)
    assert.ok(report.timings.envelopeSetup.totalMs > 0)
    assert.ok(report.timings.sourceSetup.totalMs > 0)
    assert.ok(report.timings.sourceStartAndStop.totalMs > 0)
    assert.ok(report.timings.stop.totalMs > 0)

    const unprofiled = createApp(30, { performance: { now: () => { throw new Error('profiling should be disabled') } } })
    unprofiled.changeSpeed('0.6')
    unprofiled.context.startPlayback()
    unprofiled.context.stopSourceNodes()
    assert.equal(vm.runInContext('granularEngine.diagnostics', unprofiled.context), null)
})

test('granular profiling detects sources scheduled late and the end-of-track branch', () => {
    const reports = []
    const testConsole = Object.create(console)
    testConsole.info = (message, data) => reports.push(JSON.parse(data))
    const app = createApp(0.02, { search: '?grainProfile=1', console: testConsole })
    const createBufferSource = app.audio.createBufferSource
    app.audio.createBufferSource = () => {
        const source = createBufferSource()
        app.audio.currentTime = 1
        return source
    }

    app.changeSpeed('1.4')
    app.context.startPlayback()
    app.context.stopSourceNodes()

    const report = reports.at(-1)
    assert.ok(report.branches.lateSources > 0)
    assert.ok(report.minSourceLeadMs < 0)
    assert.ok(report.branches.shortenedGrains > 0)
    assert.equal(report.branches.endOfTrack, 1)
})

for (const speed of [0.6, 0.8]) {
    test(`granular playback at ${speed}x recovers from delayed timers without scheduling stale grains`, () => {
        const warnings = []
        const logs = []
        const testConsole = Object.create(console)
        testConsole.warn = (...args) => warnings.push(args)
        testConsole.debug = (...args) => logs.push(args)
        const app = createApp(30, { console: testConsole })
        vm.runInContext('trackBuffers = [{ duration }, { duration }]; gainNodes = [{}, {}]', app.context)
        app.changeSpeed(String(speed))
        app.context.startPlayback()

        app.audio.currentTime = 0.15
        vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
        assert.equal(warnings.length, 0)

        const previousCount = app.sources.length
        app.audio.currentTime = 3
        vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
        const recovered = app.sources.slice(previousCount)
        assert.ok(recovered.length > 0 && recovered.length <= 40, `unexpected source count: ${recovered.length}`)
        for (let index = 0; index < recovered.length; index += 2) {
            const [time, position] = recovered[index].startArgs
            assert.ok(time >= 3)
            assert.ok(Math.abs(position - (time - 0.05) * speed) < 1e-9)
            assert.deepEqual(recovered[index + 1].startArgs, recovered[index].startArgs)
        }
        assert.match(warnings[0][0], /fell behind/)
        assert.ok(warnings[0][1].latenessSeconds > 2)

        app.audio.currentTime = 4
        vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
        assert.equal(warnings.length, 1)
        app.audio.currentTime = 11
        vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
        assert.equal(warnings.length, 2)
        assert.ok(logs.some(([message, details]) => message === 'Granular scheduler status' && details.lateBatches === 3))

        app.context.stopSourceNodes()
        assert.ok(logs.some(([message, details]) => message === 'Granular playback stopped' && details.lateBatches === 3))
    })
}

test('a delayed granular scheduler does not restart playback after the song end', () => {
    const app = createApp(1)
    app.changeSpeed('0.6')
    app.context.startPlayback()
    const previousCount = app.sources.length
    app.audio.currentTime = 3
    vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
    assert.equal(app.sources.length, previousCount)
    assert.equal(vm.runInContext('granularEngine.timer', app.context), null)
})

test('panning sliders update their audio tracks, including after changing songs', async () => {
    const app = createApp()
    vm.runInContext('trackBuffers = [{ duration }, { duration }]; gainNodes = []', app.context)
    app.context.createPanningControls()
    app.context.initializePanningSliders()
    let sliders = app.elements.get('panningControls').querySelectorAll('input.pan')

    sliders[0].value = '-0.5'
    sliders[0].listeners.input({ target: sliders[0] })
    await app.context.setupAudio()
    let panners = vm.runInContext('panners', app.context)
    assert.equal(panners[0].pan.value, -0.5)
    assert.equal(panners[1].pan.value, -1)

    sliders[1].value = '0.75'
    sliders[1].listeners.input({ target: sliders[1] })
    assert.equal(panners[0].pan.value, -0.5)
    assert.equal(panners[1].pan.value, 0.75)

    app.context.updatePanningValues(0, 0)
    assert.equal(panners[0].pan.value, 0)
    assert.equal(panners[1].pan.value, 0)

    app.context.resetUiForNewSong()
    vm.runInContext('trackBuffers = [{ duration }, { duration }]', app.context)
    app.context.createPanningControls()
    app.context.initializePanningSliders()
    await app.context.setupAudio()
    sliders = app.elements.get('panningControls').querySelectorAll('input.pan')
    panners = vm.runInContext('panners', app.context)
    sliders[0].value = '-1'
    sliders[0].listeners.input({ target: sliders[0] })
    assert.equal(panners[0].pan.value, -1)
    assert.equal(panners[1].pan.value, -1)
})

test('track and panning controls use each song file voice and control the matching track', async () => {
    const app = createApp()
    const audioPaths = fs.readFileSync(path.join(__dirname, '..', 'songs', 'audio_paths.txt'), 'utf8').split(/\r?\n/)
    app.context.audioPaths = audioPaths

    function selectSong(folder) {
        app.context.folder = folder
        vm.runInContext(`
            songFiles = getSongFilesFromAudioPaths(audioPaths, folder)
            trackBuffers = songFiles.map(() => ({ duration }))
            gainNodes = []
            backingVolume = 0.2
        `, app.context)
        const rows = app.context.buildTrackControlRows()
        app.context.initializeMuteButtons()
        app.context.initializeTrackVolumeSliders()
        app.context.initializePresetButtons()
        app.context.createPanningControls()
        app.context.initializePanningSliders()
        return rows
    }

    let rows = selectSong('Do You Love Me')
    assert.deepEqual(Array.from(rows, ({ row }) => row.children[0].textContent), ['S', 'A', 'T', 'B', 'Top', 'Mid', 'Bot'])
    let panRows = app.elements.get('panningControls').children
    assert.deepEqual(panRows.slice(4).map((row) => row.children[0].textContent), ['Top Left', 'Mid Left', 'Bot Left'])
    assert.equal(panRows[4].children[1].attributes['aria-label'], 'Top pan')
    await app.context.setupAudio()

    rows[4].volumeSlider.value = '0.4'
    rows[4].volumeSlider.listeners.input({ target: rows[4].volumeSlider })
    let gains = vm.runInContext('gainNodes', app.context)
    assert.equal(gains[4].gain.value, 0.4)
    assert.equal(gains[5].gain.value, 1)

    rows[4].muteButton.listeners.click()
    assert.equal(gains[4].gain.value, 0)
    // The label stays the same; aria-pressed carries the state.
    assert.equal(rows[4].muteButton.attributes['aria-label'], 'Mute top')
    assert.equal(rows[4].muteButton.attributes['aria-pressed'], 'true')
    rows[4].muteButton.listeners.click()
    rows[5].presetButton.listeners.click()
    assert.equal(gains[5].gain.value, 1)
    assert.equal(gains[4].gain.value, 0.2)
    assert.equal(rows[5].presetButton.attributes['aria-label'], 'Set middle as hero voice')
    assert.equal(rows[5].presetButton.attributes['aria-pressed'], 'true')

    rows[0].presetButton.listeners.click()
    const backingSlider = app.elements.get('backingVolume')
    backingSlider.value = '0.3'
    backingSlider.listeners.input()
    assert.equal(gains[0].gain.value, 1)
    assert.equal(gains[5].gain.value, 0.3)
    rows[0].presetButton.listeners.click()
    assert.equal(gains[5].gain.value, 1)

    app.context.resetUiForNewSong()
    rows = selectSong('All I Want For Xmas')
    assert.deepEqual(Array.from(rows, ({ row }) => row.children[0].textContent), ['S', 'A', 'T', 'B', 'V'])
    panRows = app.elements.get('panningControls').children
    assert.equal(panRows[4].children[0].textContent, 'V Left')
    assert.equal(rows[4].muteButton.attributes['aria-label'], 'Mute voice')
})

test('play retries a failed audio load and starts playback when it succeeds', async () => {
    let downloadAttempts = 0
    const app = createApp(30, {
        OfflineAudioContext: class {
            async decodeAudioData() { return { duration: 30 } }
        },
        fetch: async (url) => {
            if (url === './songs/audio_paths.txt') {
                return { ok: true, text: async () => 'Test/soprano.opus' }
            }
            downloadAttempts += 1
            return downloadAttempts === 1
                ? { ok: false, status: 503 }
                : { ok: true, blob: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) }
        },
    })
    vm.runInContext("songFolder = 'Test'; trackBuffers = []; gainNodes = []", app.context)
    app.elements.get('stop').disabled = true

    await app.context.playPause()
    assert.equal(downloadAttempts, 1)
    assert.equal(app.sources.length, 0)
    assert.equal(app.elements.get('stop').disabled, true)
    assert.match(app.elements.get('audioStatus').textContent, /Unable to load audio for Test.*503/)

    await app.context.playPause()
    assert.equal(downloadAttempts, 2)
    assert.equal(app.sources.length, 1)
    assert.equal(vm.runInContext('isPlaying', app.context), true)
    assert.equal(app.elements.get('stop').disabled, false)
    assert.match(app.elements.get('audioStatus').textContent, /Loaded 1 audio tracks for Test/)

    await app.context.playPause()
    assert.equal(vm.runInContext('isPlaying', app.context), false)
    await app.context.playPause()
    assert.equal(vm.runInContext('isPlaying', app.context), true)
    assert.equal(downloadAttempts, 2)
})

test('play does not start a stale load after the selected song changes', async () => {
    let finishDownload
    const download = new Promise((resolve) => { finishDownload = resolve })
    const app = createApp(30, {
        OfflineAudioContext: class {
            async decodeAudioData() { return { duration: 30 } }
        },
        fetch: async (url) => url === './songs/audio_paths.txt'
            ? { ok: true, text: async () => 'Test/soprano.opus' }
            : download,
    })
    vm.runInContext("songFolder = 'Test'; trackBuffers = []; gainNodes = []", app.context)
    const play = app.context.playPause()
    await new Promise((resolve) => setImmediate(resolve))

    vm.runInContext("songFolder = 'Other'", app.context)
    app.context.resetUiForNewSong()
    finishDownload({ ok: true, blob: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) })
    await play
    assert.equal(app.sources.length, 0)
    assert.equal(app.elements.get('stop').disabled, true)
    assert.equal(app.elements.get('audioStatus').textContent, '')
})

test('volumes, mutes and pans set by hand are remembered per voice and applied to later songs', async () => {
    const storage = createStorage()
    const app = createApp(30, { localStorage: storage })

    let rows = await loadSong(app, ['./songs/A/sop-a.opus', './songs/A/alto-a.opus', './songs/A/tenor-a.opus'])
    rows[1].volumeSlider.value = '0.4'
    rows[1].volumeSlider.listeners.input({ target: rows[1].volumeSlider })
    rows[2].muteButton.listeners.click()
    let sliders = app.elements.get('panningControls').querySelectorAll('input.pan')
    sliders[0].value = '0.25'
    sliders[0].listeners.input({ target: sliders[0] })
    assert.deepEqual(storage.saved().voiceVolumes, { alto: 0.4 })
    assert.deepEqual(storage.saved().mutedVoices, { tenor: true })
    assert.deepEqual(storage.saved().voicePans, { soprano: 0.25 })

    // The next song lists its voices in another order; each voice gets its own saved values.
    app.context.resetUiForNewSong()
    rows = await loadSong(app, ['./songs/B/tenor-b.opus', './songs/B/alto-b.opus', './songs/B/sop-b.opus', './songs/B/bass-b.opus'])
    const gains = vm.runInContext('gainNodes', app.context)
    const panners = vm.runInContext('panners', app.context)
    assert.deepEqual(Array.from(gains, (gain) => gain.gain.value), [0, 0.4, 1, 1])
    assert.equal(rows[1].volumeSlider.value, 0.4)
    assert.equal(rows[0].muteButton.attributes['aria-pressed'], 'true')
    assert.equal(rows[0].muteButton.textContent, '🔇')
    assert.equal(panners[2].pan.value, 0.25)
    // A voice without a saved pan keeps the default choir-stereo position.
    assert.equal(panners[3].pan.value, -1)

    // Unmuting is remembered too.
    rows[0].muteButton.listeners.click()
    assert.deepEqual(storage.saved().mutedVoices, { tenor: false })
})

test('a pan preset is remembered and clears the hero voice and hand-set volumes and pans', async () => {
    const storage = createStorage({ heroVoice: 'alto', voiceVolumes: { soprano: 0.3 }, voicePans: { alto: 0.5 } })
    const app = createApp(30, { localStorage: storage })
    await loadSong(app, ['./songs/A/sop-a.opus', './songs/A/alto-a.opus'])
    let gains = vm.runInContext('gainNodes', app.context)
    let panners = vm.runInContext('panners', app.context)
    // Hand-set values go on top of the hero mix.
    assert.equal(vm.runInContext('heroTrackIndex', app.context), 1)
    assert.deepEqual(Array.from(gains, (gain) => gain.gain.value), [0.3, 1])
    assert.equal(panners[1].pan.value, 0.5)

    app.elements.get('presetFullMono').listeners.click()
    assert.deepEqual(storage.saved(), { heroVoice: null, voiceVolumes: {}, voicePans: {}, panPreset: 'fullMono' })

    app.context.resetUiForNewSong()
    await loadSong(app, ['./songs/B/sop-b.opus', './songs/B/alto-b.opus', './songs/B/bass-b.opus'])
    gains = vm.runInContext('gainNodes', app.context)
    panners = vm.runInContext('panners', app.context)
    assert.equal(vm.runInContext('heroTrackIndex', app.context), -1)
    assert.ok(gains.every((gain) => gain.gain.value === 1))
    assert.ok(panners.every((panner) => panner.pan.value === 0))
})

test('the loop setting and the last song picked are remembered', () => {
    const storage = createStorage({ loop: true, song: 'Be My Baby' })
    const app = createApp(30, { localStorage: storage })
    assert.equal(vm.runInContext('isLooping', app.context), true)
    assert.equal(app.elements.get('loopToggle').attributes['aria-pressed'], 'true')
    assert.equal(vm.runInContext('songFolder', app.context), 'Be My Baby')

    app.elements.get('loopToggle').listeners.click()
    assert.equal(storage.saved().loop, false)

    // A song in the link wins over the saved one.
    const linked = createApp(30, { localStorage: storage, search: '?s=Accentuate' })
    assert.equal(vm.runInContext('songFolder', linked.context), 'Accentuate')
})

test('grains are longest at slow speeds and keep the 8/3 overlap that matches the 1.0x level', () => {
    const app = createApp()
    const grainAt = (speed) => vm.runInContext(`getGrainDurationSeconds(${speed})`, app.context)
    assert.ok(Math.abs(grainAt(0.6) - 0.12) < 1e-9)
    assert.ok(Math.abs(grainAt(0.5) - 0.12) < 1e-9)
    assert.ok(Math.abs(grainAt(1.5) - 0.08) < 1e-9)
    assert.ok(Math.abs(grainAt(2) - 0.08) < 1e-9)
    assert.ok(grainAt(0.8) < 0.12 && grainAt(0.8) > grainAt(1.4))

    app.changeSpeed('2')
    app.context.startPlayback()
    const engine = vm.runInContext('granularEngine', app.context)
    assert.ok(Math.abs(engine.grainDuration - 0.08) < 1e-9)
    assert.ok(Math.abs(engine.grainDuration / engine.grainPeriod - 8 / 3) < 1e-9)
    assert.ok(app.sources.every((source) => Math.abs(source.startArgs[2] - 0.08) < 1e-9))
})

test('granular playback schedules 750 ms ahead and recovers far enough ahead of the audio thread', () => {
    const app = createApp()
    app.changeSpeed('0.6')
    app.context.startPlayback()
    const lastStart = () => app.sources.at(-1).startArgs[0]
    assert.ok(lastStart() > 0.7 && lastStart() < 0.75, `last grain at ${lastStart()}`)

    // Without a reported latency, the minimum lead applies.
    app.audio.currentTime = 3
    let previousCount = app.sources.length
    vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
    assert.ok(Math.abs(app.sources[previousCount].startArgs[0] - 3.04) < 1e-9)

    // A phone with a large render block gets twice its base latency.
    app.audio.baseLatency = 0.05
    app.audio.currentTime = 6
    previousCount = app.sources.length
    vm.runInContext('granularEngine.scheduleAheadLoop()', app.context)
    assert.ok(Math.abs(app.sources[previousCount].startArgs[0] - 6.1) < 1e-9)
})

test('the granular scheduler is woken by a worker timer, and falls back to page timers if the worker fails', () => {
    const workers = []
    class FakeWorker {
        constructor(url) {
            this.url = url
            this.messages = []
            this.terminated = false
            workers.push(this)
        }
        postMessage(message) { this.messages.push(message) }
        terminate() { this.terminated = true }
    }
    const app = createApp(30, { Worker: FakeWorker })
    const pageTimers = []
    vm.runInContext('setTimeout = (callback, delayMs) => { pageTimers.push({ callback, delayMs }); return pageTimers.length }', 
        Object.assign(app.context, { pageTimers }))
    app.changeSpeed('0.6')
    app.context.startPlayback()

    assert.equal(workers.length, 1)
    const worker = workers[0]
    assert.equal(worker.url, 'grain-timer-worker.js')
    const firstTimer = worker.messages.at(-1)
    assert.deepEqual({ type: firstTimer.type, delayMs: firstTimer.delayMs }, { type: 'set', delayMs: 25 })
    assert.equal(pageTimers.length, 0)

    // A tick from the worker runs the scheduler, which asks for the next tick.
    const previousCount = app.sources.length
    app.audio.currentTime = 0.5
    worker.onmessage({ data: firstTimer.id })
    assert.ok(app.sources.length > previousCount)
    const secondTimer = worker.messages.at(-1)
    assert.equal(secondTimer.type, 'set')
    assert.notEqual(secondTimer.id, firstTimer.id)

    // A stale tick for a timer that already fired does nothing.
    const countAfterTick = app.sources.length
    worker.onmessage({ data: firstTimer.id })
    assert.equal(app.sources.length, countAfterTick)

    // If the worker fails, the waiting tick moves to a page timer and later ticks stay there.
    worker.onerror({ message: 'failed to load' })
    assert.equal(worker.terminated, true)
    assert.equal(pageTimers.length, 1)
    assert.equal(pageTimers[0].delayMs, 0)
    pageTimers[0].callback()
    assert.equal(pageTimers.length, 2)
    assert.equal(pageTimers[1].delayMs, 25)
    assert.equal(workers.length, 1)

    app.context.stopSourceNodes()
    assert.equal(vm.runInContext('granularEngine.timer', app.context), null)
})

test('stopping granular playback clears its worker timer', () => {
    const messages = []
    class FakeWorker {
        postMessage(message) { messages.push(message) }
    }
    const app = createApp(30, { Worker: FakeWorker })
    app.changeSpeed('0.6')
    app.context.startPlayback()
    const timer = messages.at(-1)
    app.context.stopSourceNodes()
    assert.deepEqual({ ...messages.at(-1) }, { type: 'clear', id: timer.id })
})

test('the grain timer worker fires each timer once unless it is cleared', () => {
    const posted = []
    const timers = new Map()
    let nextTimer = 1
    const self = { postMessage: (id) => posted.push(id) }
    const workerContext = vm.createContext({
        self,
        setTimeout: (callback, delayMs) => { timers.set(nextTimer, { callback, delayMs }); return nextTimer++ },
        clearTimeout: (timer) => timers.delete(timer),
        Map,
    })
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'grain-timer-worker.js'), 'utf8'), workerContext)

    self.onmessage({ data: { type: 'set', id: 7, delayMs: 25 } })
    self.onmessage({ data: { type: 'set', id: 8, delayMs: 25 } })
    self.onmessage({ data: { type: 'clear', id: 8 } })
    assert.equal(timers.size, 1)
    const [timer] = timers.values()
    assert.equal(timer.delayMs, 25)
    timer.callback()
    assert.deepEqual(posted, [7])
})
