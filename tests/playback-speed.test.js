const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function createApp(duration = 30) {
    const elements = new Map()
    function createElement() {
        return {
            value: '1',
            listeners: {},
            children: [],
            attributes: {},
            addEventListener(type, listener) { this.listeners[type] = listener },
            setAttribute(name, value) { this.attributes[name] = value },
            append(...children) { this.children.push(...children) },
            appendChild(child) { this.children.push(child) },
            replaceChildren() { this.children = [] },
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
        createElement,
        addEventListener() {},
    }
    const sources = []
    const audio = {
        currentTime: 0,
        state: 'running',
        createGain() {
            return { connect(node) { return node }, gain: { setValueCurveAtTime() {} } }
        },
        createStereoPanner() {
            return { pan: { value: 0 }, connect() {} }
        },
        createBufferSource() {
            const source = {
                stops: [],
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
            location: { search: '', href: 'https://example.test/' },
            AudioContext: class {},
            OfflineAudioContext: class {},
        },
        navigator: { platform: '', userAgent: '' },
        URLSearchParams,
        URL,
        console,
        fetch: async () => ({ ok: true, text: async () => '' }),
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
        slider.listeners.input({ target: slider })
    }
    return { context, audio, sources, elements, changeSpeed }
}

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
        assert.ok(Math.abs(position - (2 + (time - 0.003 - 2.1) * 0.6)) < 1e-9)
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
        assert.ok(Math.abs(position - (3.2 + (time - 0.003 - 4.15) * 1.4)) < 1e-9)
    }
    app.changeSpeed('1')
    assert.ok(newGrains.every((source) => source.stops.length === 2 && source.stops[1] === undefined))
    assert.ok(Math.abs(app.sources.at(-1).startArgs[1] - 3.2) < 1e-9)
    assert.equal(vm.runInContext('activePlaybackSpeed', app.context), 1)
})

test('finishing grain scheduling leaves the last grains playing', () => {
    const app = createApp(0.02)
    app.changeSpeed('1.4')
    app.context.startPlayback()
    assert.ok(app.sources.length > 0)
    assert.ok(app.sources.every((source) => source.stops.length === 1 && source.stops[0] > 0))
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
    assert.equal(rows[4].muteButton.attributes['aria-label'], 'Unmute top')
    rows[4].muteButton.listeners.click()
    rows[5].presetButton.listeners.click()
    assert.equal(gains[5].gain.value, 1)
    assert.equal(gains[4].gain.value, 0.2)
    assert.equal(rows[5].presetButton.attributes['aria-label'], 'Clear middle as hero voice')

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
