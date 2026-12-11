const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function createApp() {
    function element() {
        return {
            listeners: {},
            children: [],
            value: '1',
            currentTime: 0,
            paused: true,
            addEventListener(type, handler) { this.listeners[type] = handler },
            dispatch(type) { this.listeners[type]?.() },
            play() { this.paused = false; return Promise.resolve() },
            pause() { this.paused = true },
            removeAttribute() {},
            load() {},
            replaceChildren(...children) { this.children = children },
            querySelectorAll() { return this.children },
        }
    }
    const ids = ['testSongStatus', 'testSongPlay', 'testSongStop', 'testSongProgress',
        'testSongTime', 'testSongVolumes', 'testSongMedia']
    const elements = Object.fromEntries(ids.map((id) => [id, element()]))
    elements.testSongVolumes.children = Array.from({ length: 4 }, element)
    const contexts = []
    class AudioContext {
        constructor() {
            this.state = 'running'
            this.currentTime = 100
            this.destination = {}
            this.sources = []
            contexts.push(this)
        }
        createGain() { return { gain: { value: 0 }, connect() {} } }
        createBufferSource() {
            const source = {
                connect() {},
                disconnect() { this.disconnected = true },
                start(...args) { this.started = args },
                stop() { this.stopped = true },
            }
            this.sources.push(source)
            return source
        }
        resume() { this.state = 'running'; return Promise.resolve() }
        close() { this.closed = true; return Promise.resolve() }
    }
    const handlers = {}
    const positionStates = []
    const mediaSession = {
        setActionHandler(action, handler) { handlers[action] = handler },
        setPositionState(state) { positionStates.push({ ...state }) },
    }
    const blobs = []
    const revoked = []
    const URL = {
        createObjectURL(blob) { blobs.push(blob); return `blob:test-${blobs.length}` },
        revokeObjectURL(url) { revoked.push(url) },
    }
    const window = { AudioContext }
    const document = {
        visibilityState: 'visible',
        listeners: {},
        getElementById: (id) => elements[id],
        createElement: element,
        addEventListener(type, handler) { this.listeners[type] = handler },
    }
    const context = vm.createContext({ window, document, navigator: { mediaSession }, URL, Blob, console, TypeError })
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'silent-test-song.js'), 'utf8'), context)
    return { song: window.silentTestSong, elements, contexts, handlers, positionStates, blobs, revoked, mediaSession, document }
}

function deferred() {
    let resolve
    let reject
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
    return { promise, resolve, reject }
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const buffers = Array.from({ length: 4 }, (_, index) => ({ duration: 60, index }))

test('waits for all decoded tracks, creates a duration-matched silent WAV and starts voices together', async () => {
    const app = createApp()
    const load = deferred()
    const activation = app.song.activate(() => load.promise)
    assert.equal(app.elements.testSongPlay.disabled, true)
    app.elements.testSongPlay.dispatch('click')
    assert.equal(app.contexts.length, 0)
    load.resolve(buffers)
    await activation

    const wav = new DataView(await app.blobs[0].arrayBuffer())
    assert.equal(app.blobs[0].type, 'audio/wav')
    assert.equal(wav.getUint32(24, true), 8000)
    assert.equal(wav.getUint32(40, true), 60 * 8000)
    assert.equal(wav.getUint8(44), 128)
    assert.equal(app.elements.testSongPlay.disabled, false)
    assert.deepEqual(app.positionStates.at(-1), { duration: 60, position: 0, playbackRate: 1 })

    app.elements.testSongPlay.dispatch('click')
    await tick()
    const context = app.contexts[0]
    assert.equal(context.sources.length, 4)
    assert.ok(context.sources.every((source) => source.started[0] === 100.05))
    assert.ok(context.sources.every((source) => source.started[1] === 0.05))
    assert.deepEqual(context.sources.map((source) => source.buffer), buffers)
    assert.equal(app.mediaSession.playbackState, 'playing')

    app.handlers.seekto({ seekTime: 25 })
    assert.ok(context.sources.slice(0, 4).every((source) => source.stopped))
    assert.ok(context.sources.slice(4).every((source) => source.started[0] === 100.05 && source.started[1] === 25.05))
    assert.equal(app.positionStates.at(-1).position, 25)
    app.handlers.pause()
    assert.ok(context.sources.slice(4).every((source) => source.stopped))
    assert.equal(app.elements.testSongMedia.children[0].paused, true)
    assert.equal(app.mediaSession.playbackState, 'paused')
    app.handlers.stop()
    assert.equal(app.positionStates.at(-1).position, 0)
    app.song.deactivate()
    assert.equal(context.closed, true)
    assert.deepEqual(app.revoked, ['blob:test-1'])
    assert.equal(app.elements.testSongMedia.children.length, 0)
})

test('switching away during loading ignores the stale result', async () => {
    const app = createApp()
    const oldLoad = deferred()
    const first = app.song.activate(() => oldLoad.promise)
    const oldAudio = app.elements.testSongMedia.children[0]
    app.song.deactivate()
    const second = app.song.activate(async () => buffers)
    await second
    oldLoad.resolve(buffers)
    await first
    oldAudio.dispatch('error')
    assert.equal(app.blobs.length, 1)
    assert.match(app.elements.testSongStatus.textContent, /Ready/)
    assert.equal(app.elements.testSongMedia.children.length, 1)
    app.song.deactivate()
})

test('resynchronizes the Web Audio mix when the silent track clock drifts', async () => {
    const app = createApp()
    await app.song.activate(async () => buffers)
    app.elements.testSongPlay.dispatch('click')
    await tick()
    const context = app.contexts[0]
    context.currentTime = 105
    const audio = app.elements.testSongMedia.children[0]
    audio.currentTime = 7
    audio.dispatch('timeupdate')
    assert.ok(context.sources.slice(0, 4).every((source) => source.stopped))
    assert.ok(context.sources.slice(4).every((source) => source.started[0] === 105.05 && source.started[1] === 7.05))
    assert.equal(app.positionStates.at(-1).position, 7)
    app.song.deactivate()
})

test('resumes and resynchronizes an interrupted context when returning to the page', async () => {
    const app = createApp()
    await app.song.activate(async () => buffers)
    app.elements.testSongPlay.dispatch('click')
    await tick()
    const context = app.contexts[0]
    context.state = 'interrupted'
    context.currentTime = 105
    app.elements.testSongMedia.children[0].currentTime = 10
    app.document.listeners.visibilitychange()
    await tick()
    assert.equal(context.state, 'running')
    assert.ok(context.sources.slice(0, 4).every((source) => source.stopped))
    assert.ok(context.sources.slice(4).every((source) => source.started[1] === 10.05))
    app.song.deactivate()
})

test('a rejected silent media play leaves all voices stopped', async () => {
    const app = createApp()
    await app.song.activate(async () => buffers)
    app.elements.testSongMedia.children[0].play = () => Promise.reject(new Error('blocked'))
    app.elements.testSongPlay.dispatch('click')
    await tick()
    assert.match(app.elements.testSongStatus.textContent, /Unable to start/)
    assert.equal(app.contexts[0].sources.length, 0)
    assert.equal(app.mediaSession.playbackState, 'paused')
    app.song.deactivate()
})

test('reports loading failure and does not start partial playback', async () => {
    const app = createApp()
    await app.song.activate(async () => { throw new Error('download failed') })
    assert.match(app.elements.testSongStatus.textContent, /Unable to load/)
    assert.equal(app.elements.testSongPlay.disabled, true)
    app.elements.testSongPlay.dispatch('click')
    assert.equal(app.contexts.length, 0)
    app.song.deactivate()
})
