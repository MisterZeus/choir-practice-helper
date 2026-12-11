const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function createTestSong(options = {}) {
    function element() {
        return {
            listeners: {},
            children: [],
            value: '1',
            currentTime: 0,
            duration: 60,
            playbackRate: 1,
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
    const ids = [
        'testSongControls', 'testSongRoute', 'testSongStatus', 'testSongPlay',
        'testSongStop', 'testSongProgress', 'testSongTime', 'testSongVolumes', 'testSongMedia',
    ]
    const elements = Object.fromEntries(ids.map((id) => [id, element()]))
    elements.testSongVolumes.children = Array.from({ length: 4 }, element)
    const contexts = []
    class AudioContext {
        constructor() {
            this.state = 'running'
            this.destination = {}
            this.sources = []
            contexts.push(this)
        }
        createMediaElementSource(track) {
            if (options.failSource) throw new Error('source unavailable')
            this.sources.push(track)
            return { connect(node) { return node } }
        }
        createGain() {
            return { gain: { value: 0 }, connect() {} }
        }
        close() { this.closed = true; return Promise.resolve() }
    }
    const handlers = {}
    const positionStates = []
    const mediaSession = {
        setActionHandler(action, handler) { handlers[action] = handler },
        setPositionState(state) { positionStates.push(state ? { ...state } : null) },
    }
    if (options.noPositionState) delete mediaSession.setPositionState
    const silentRoute = {
        activations: [],
        deactivateCount: 0,
        activate(loadBuffers) { this.activations.push(loadBuffers) },
        deactivate() { this.deactivateCount += 1 },
    }
    const window = { AudioContext, silentTestSong: silentRoute }
    const document = { getElementById: (id) => elements[id], createElement: element }
    const context = vm.createContext({ window, document, navigator: { mediaSession }, console, TypeError })
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'test-song.js'), 'utf8'), context)
    return { song: window.testSong, elements, contexts, handlers, mediaSession, positionStates, silentRoute }
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const files = ['soprano.opus', 'alto.opus', 'tenor.opus', 'bass.opus']

test('switches to the isolated silent route and restores the existing test routes', () => {
    const app = createTestSong()
    const loadBuffers = () => Promise.resolve([])
    app.song.activate(files, loadBuffers)
    app.elements.testSongRoute.value = 'silent'
    app.elements.testSongRoute.dispatch('change')
    assert.equal(app.silentRoute.activations[0], loadBuffers)
    assert.equal(app.elements.testSongMedia.children.length, 0)
    app.elements.testSongRoute.value = 'mixed'
    app.elements.testSongRoute.dispatch('change')
    assert.equal(app.silentRoute.deactivateCount, 1)
    assert.equal(app.elements.testSongMedia.children.length, 4)
    app.song.deactivate()
})

test('reports duration and position throughout playback and clears stale session data', async () => {
    const app = createTestSong()
    app.song.activate(files)
    const [track] = app.elements.testSongMedia.children
    track.duration = NaN
    track.dispatch('durationchange')
    assert.equal(app.positionStates.at(-1), null)
    track.duration = 125.5
    track.dispatch('loadedmetadata')
    assert.deepEqual(app.positionStates.at(-1), { duration: 125.5, position: 0, playbackRate: 1 })

    app.elements.testSongPlay.dispatch('click')
    await tick()
    track.currentTime = 12.5
    track.dispatch('timeupdate')
    assert.deepEqual(app.positionStates.at(-1), { duration: 125.5, position: 12.5, playbackRate: 1 })
    app.handlers.pause()
    app.handlers.seekto({ seekTime: 50 })
    assert.deepEqual(app.positionStates.at(-1), { duration: 125.5, position: 50, playbackRate: 1 })
    track.currentTime = 130
    track.dispatch('seeked')
    assert.equal(app.positionStates.at(-1).position, 125.5)
    app.handlers.stop()
    assert.equal(app.positionStates.at(-1).position, 0)
    app.song.deactivate()
    assert.equal(app.positionStates.at(-1), null)
})

test('mixed playback reports the primary track and resets position when routes change', async () => {
    const app = createTestSong()
    app.song.activate(files)
    app.elements.testSongRoute.value = 'mixed'
    app.elements.testSongRoute.dispatch('change')
    const tracks = app.elements.testSongMedia.children
    tracks[0].duration = 42
    tracks[0].dispatch('durationchange')
    app.elements.testSongPlay.dispatch('click')
    await tick()
    tracks[0].currentTime = 10
    tracks[1].currentTime = 20
    tracks[1].dispatch('timeupdate')
    assert.equal(app.positionStates.at(-1).position, 0)
    tracks[0].dispatch('timeupdate')
    assert.deepEqual(app.positionStates.at(-1), { duration: 42, position: 10, playbackRate: 1 })
    app.elements.testSongRoute.value = 'plain'
    app.elements.testSongRoute.dispatch('change')
    assert.deepEqual(app.positionStates.slice(-2), [null, { duration: 60, position: 0, playbackRate: 1 }])
})

test('playback works when the position state API is unavailable', async () => {
    const app = createTestSong({ noPositionState: true })
    app.song.activate(files)
    app.elements.testSongPlay.dispatch('click')
    await tick()
    assert.equal(app.elements.testSongMedia.children[0].paused, false)
    app.handlers.seekto({ seekTime: 30 })
    assert.equal(app.elements.testSongMedia.children[0].currentTime, 30)
})

test('plain test playback uses a single audio element without Web Audio', async () => {
    const app = createTestSong()
    app.song.activate(files)
    const [track] = app.elements.testSongMedia.children
    assert.equal(track.src, 'soprano.opus')
    assert.equal(app.elements.testSongMedia.children.length, 1)
    app.elements.testSongPlay.dispatch('click')
    await tick()
    assert.equal(track.paused, false)
    assert.equal(app.contexts.length, 0)
    assert.equal(app.mediaSession.playbackState, 'playing')
    track.currentTime = 20
    app.handlers.pause()
    assert.equal(track.paused, true)
    assert.equal(app.mediaSession.playbackState, 'paused')
    app.handlers.seekto({ seekTime: 30 })
    assert.equal(track.currentTime, 30)
    app.song.deactivate()
    assert.equal(app.elements.testSongMedia.children.length, 0)
    assert.equal(app.elements.testSongControls.hidden, true)
})

test('mixed test playback routes four audio elements through Web Audio and cleans up', async () => {
    const app = createTestSong()
    app.song.activate(files)
    const plainTrack = app.elements.testSongMedia.children[0]
    app.elements.testSongPlay.dispatch('click')
    await tick()
    app.elements.testSongRoute.value = 'mixed'
    app.elements.testSongRoute.dispatch('change')
    assert.equal(plainTrack.paused, true)

    const tracks = app.elements.testSongMedia.children
    assert.deepEqual(tracks.map((track) => track.src), files)
    app.elements.testSongPlay.dispatch('click')
    await tick()
    assert.equal(app.contexts.length, 1)
    assert.deepEqual(app.contexts[0].sources, tracks)
    assert.ok(tracks.every((track) => !track.paused))
    app.elements.testSongProgress.value = '50'
    app.elements.testSongProgress.dispatch('input')
    assert.ok(tracks.every((track) => track.currentTime === 30))
    tracks[0].paused = true
    tracks[0].dispatch('pause')
    assert.ok(tracks.every((track) => track.paused))
    app.song.deactivate()
    assert.equal(app.contexts[0].closed, true)
    assert.equal(app.elements.testSongMedia.children.length, 0)
})

test('a failed mixed graph is reported and its resources are released', async () => {
    const app = createTestSong({ failSource: true })
    app.song.activate(files)
    app.elements.testSongRoute.value = 'mixed'
    app.elements.testSongRoute.dispatch('change')
    app.elements.testSongPlay.dispatch('click')
    await tick()
    assert.match(app.elements.testSongStatus.textContent, /Unable to set up/)
    assert.equal(app.contexts[0].closed, true)
    assert.ok(app.elements.testSongMedia.children.every((track) => track.paused))
})
