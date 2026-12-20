const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function deferred() {
    let resolve
    let reject
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise
        reject = rejectPromise
    })
    return { promise, resolve, reject }
}

function fakeAudioBuffer(numberOfChannels, length, sampleRate, fill = 0) {
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length).fill(fill))
    return {
        numberOfChannels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (channel) => channels[channel],
    }
}

function createApp(audioPaths = 'Test/soprano.opus\nTest/alto.opus\nTest/tenor.opus', { canPlayOpus = true, playbackSampleRate } = {}) {
    const decodingContexts = []
    const downloads = []
    const decodes = []
    const element = { value: '1', addEventListener() { }, appendChild() { }, setAttribute() { } }
    const document = {
        getElementById(id) { return id === 'songSelect' ? null : element },
        createElement() { return { addEventListener() { }, canPlayType: () => (canPlayOpus ? 'maybe' : '') } },
        addEventListener() { },
    }
    class OfflineAudioContext {
        constructor(numberOfChannels, length, sampleRate) {
            decodingContexts.push({ numberOfChannels, length, sampleRate })
        }
        createBuffer(numberOfChannels, length, sampleRate) {
            return fakeAudioBuffer(numberOfChannels, length, sampleRate)
        }
        decodeAudioData(data) {
            const operation = deferred()
            decodes.push({ data, ...operation })
            return operation.promise
        }
    }
    const context = vm.createContext({
        document,
        window: {
            location: { search: '', href: 'https://example.test/' },
            OfflineAudioContext,
            ...(playbackSampleRate ? { AudioContext: class { constructor() { this.sampleRate = playbackSampleRate } } } : {}),
        },
        navigator: { platform: '', userAgent: '' },
        URLSearchParams,
        URL,
        console,
        fetch(url) {
            if (url === './songs/audio_paths.txt') {
                return Promise.resolve({
                    ok: true,
                    text: async () => audioPaths,
                })
            }
            const operation = deferred()
            downloads.push({ url, ...operation })
            return operation.promise
        },
    })
    const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8')
    vm.runInContext(source, context)
    return { context, downloads, decodes, decodingContexts }
}

function finishDownload(download) {
    download.resolve({
        ok: true,
        blob: async () => ({ arrayBuffer: async () => download.url }),
    })
}

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('downloads concurrently, decodes as each finishes, and preserves track order', async () => {
    const { context, downloads, decodes } = createApp()
    const result = context.preloadSongAudioBuffers('Test')
    const sharedResult = context.preloadSongAudioBuffers('Test')
    await tick()

    assert.equal(downloads.length, 3)
    finishDownload(downloads[1])
    await tick()
    assert.deepEqual(decodes.map(({ data }) => data), [downloads[1].url])

    finishDownload(downloads[2])
    finishDownload(downloads[0])
    await tick()
    assert.equal(decodes.length, 3)

    let finished = false
    result.then(() => { finished = true })
    decodes[0].resolve('alto')
    decodes[1].resolve('tenor')
    await tick()
    assert.equal(finished, false)
    decodes[2].resolve('soprano')

    assert.deepEqual(Array.from(await result), ['soprano', 'alto', 'tenor'])
    assert.deepEqual(Array.from(await sharedResult), ['soprano', 'alto', 'tenor'])
    assert.equal(downloads.length, 3)
})

test('decodes at the playback sample rate, or 48 kHz when it is unknown', async () => {
    for (const [playbackSampleRate, expected] of [[44100, 44100], [undefined, 48000]]) {
        const { context, downloads, decodingContexts } = createApp(undefined, { playbackSampleRate })
        context.preloadSongAudioBuffers('Test')
        await tick()
        assert.ok(downloads.length > 0)
        assert.deepEqual(decodingContexts.map(({ sampleRate }) => sampleRate), [expected])
    }
})

test('pads shorter voices with silence at the end to the longest voice', async () => {
    const { context, downloads, decodes } = createApp()
    const result = context.preloadSongAudioBuffers('Test')
    await tick()
    downloads.forEach(finishDownload)
    await tick()

    const soprano = fakeAudioBuffer(2, 100, 48000, 0.5)
    const alto = fakeAudioBuffer(2, 70, 48000, 0.25)
    const tenor = fakeAudioBuffer(2, 100, 48000, 0.75)
    decodes[0].resolve(soprano)
    decodes[1].resolve(alto)
    decodes[2].resolve(tenor)

    const buffers = await result
    assert.deepEqual(Array.from(buffers, (buffer) => buffer.length), [100, 100, 100])
    assert.equal(buffers[0], soprano)
    assert.equal(buffers[2], tenor)
    assert.equal(buffers[1].sampleRate, 48000)
    assert.equal(buffers[1].numberOfChannels, 2)
    for (let channel = 0; channel < 2; channel += 1) {
        const data = buffers[1].getChannelData(channel)
        assert.ok(data.subarray(0, 70).every((sample) => sample === 0.25))
        assert.ok(data.subarray(70).every((sample) => sample === 0))
    }
})

test('waits for other decodes on failure and reuses downloaded blobs on retry', async () => {
    const { context, downloads, decodes } = createApp('Test/soprano.aac\nTest/alto.aac\nTest/tenor.aac', { canPlayOpus: false })
    const result = context.preloadSongAudioBuffers('Test')
    await tick()
    downloads.forEach(finishDownload)
    await tick()

    let finished = false
    result.then(() => { finished = true }, () => { finished = true })
    decodes[0].reject(new Error('decode failed'))
    decodes[1].resolve('alto')
    await tick()
    assert.equal(finished, false)
    decodes[2].resolve('tenor')
    await assert.rejects(result, /Could not decode audio track 1/)

    const retry = context.preloadSongAudioBuffers('Test')
    await tick()
    assert.equal(downloads.length, 3)
    assert.equal(decodes.length, 6)
    decodes.slice(3).forEach(({ resolve }) => resolve('decoded'))
    assert.equal((await retry).length, 3)
})

test('retries downloads after a fetch failure', async () => {
    const { context, downloads, decodes } = createApp()
    const result = context.preloadSongAudioBuffers('Test')
    await tick()
    downloads[0].resolve({ ok: false, status: 404 })
    finishDownload(downloads[1])
    finishDownload(downloads[2])
    await tick()
    decodes.forEach(({ resolve }) => resolve('decoded'))
    await assert.rejects(result, /Could not fetch .*: 404/)

    const retry = context.preloadSongAudioBuffers('Test')
    await tick()
    assert.equal(downloads.length, 6)
    downloads.slice(3).forEach(finishDownload)
    await tick()
    decodes.slice(2).forEach(({ resolve }) => resolve('decoded'))
    assert.equal((await retry).length, 3)
})

function songPaths(songCount, tracksPerSong) {
    return Array.from({ length: songCount }, (_, song) =>
        Array.from({ length: tracksPerSong }, (_, track) => `Song${song}/track${track}.opus`).join('\n')
    ).join('\n')
}

async function finishLoad(app, folder) {
    const downloadStart = app.downloads.length
    const decodeStart = app.decodes.length
    const result = app.context.preloadSongAudioBuffers(folder)
    await tick()
    app.downloads.slice(downloadStart).forEach(finishDownload)
    await tick()
    app.decodes.slice(decodeStart).forEach(({ resolve }) => resolve('decoded'))
    return result
}

test('keeps only the latest song decoded and decodes others again from the cached compressed files', async () => {
    const app = createApp(songPaths(2, 4))
    await finishLoad(app, 'Song0')
    await finishLoad(app, 'Song1')
    assert.deepEqual(Array.from(vm.runInContext('decodedAudioBufferCache.keys()', app.context)), ['Song1|.opus'])

    await app.context.preloadSongAudioBuffers('Song1')
    assert.equal(app.decodes.length, 8)

    await finishLoad(app, 'Song0')
    assert.deepEqual(Array.from(vm.runInContext('decodedAudioBufferCache.keys()', app.context)), ['Song0|.opus'])
    assert.equal(app.downloads.length, 8)
    assert.equal(app.decodes.length, 12)
})

test('compressed cache evicts oldest songs at 40 files even after cache hits', async () => {
    const app = createApp(songPaths(11, 4))
    for (let song = 0; song < 10; song += 1) {
        await finishLoad(app, `Song${song}`)
    }
    await app.context.prefetchSongAudioBuffers('Song0')
    await finishLoad(app, 'Song10')
    assert.equal(vm.runInContext('songAudioBufferPrefetches.size', app.context), 10)
    assert.equal(vm.runInContext('Array.from(songAudioBufferPrefetches.values()).reduce((sum, entry) => sum + entry.count, 0)', app.context), 40)
    assert.equal(vm.runInContext("songAudioBufferPrefetches.has('Song0|.opus')", app.context), false)

    const retry = app.context.prefetchSongAudioBuffers('Song0')
    await tick()
    assert.equal(app.downloads.length, 48)
    app.downloads.slice(44).forEach(finishDownload)
    await Promise.all(await retry)
})

test('concurrent loads keep only the latest song decoded without duplicating pending work', async () => {
    const audioPaths = [
        ...Array.from({ length: 3 }, (_, song) =>
            Array.from({ length: 4 }, (_, track) => `Song${song}/track${track}.opus`).join('\n')),
        Array.from({ length: 7 }, (_, track) => `Song3/track${track}.opus`).join('\n'),
    ].join('\n')
    const app = createApp(audioPaths)
    const loads = Array.from({ length: 4 }, (_, song) => app.context.preloadSongAudioBuffers(`Song${song}`))
    await tick()
    assert.equal(app.downloads.length, 19)
    assert.deepEqual(Array.from(vm.runInContext('decodedAudioBufferCache.keys()', app.context)), [
        'Song3|.opus',
    ])

    const shared = app.context.preloadSongAudioBuffers('Song0')
    await tick()
    assert.equal(app.downloads.length, 19)
    app.downloads.forEach(finishDownload)
    await tick()
    app.decodes.forEach(({ resolve }) => resolve('decoded'))
    await Promise.all([...loads, shared])
    assert.equal(vm.runInContext("decodedAudioBufferCache.has('Song0|.opus')", app.context), false)
    assert.equal(vm.runInContext('Array.from(decodedAudioBufferCache.values()).reduce((sum, entry) => sum + entry.count, 0)', app.context), 7)
})

test('a song with many voices is kept decoded and shares in-flight work', async () => {
    const app = createApp(songPaths(1, 13))
    const first = app.context.preloadSongAudioBuffers('Song0')
    const second = app.context.preloadSongAudioBuffers('Song0')
    await tick()
    assert.equal(app.downloads.length, 13)
    assert.deepEqual(Array.from(vm.runInContext('decodedAudioBufferCache.keys()', app.context)), ['Song0|.opus'])
    app.downloads.forEach(finishDownload)
    await tick()
    assert.equal(app.decodes.length, 13)
    app.decodes.forEach(({ resolve }) => resolve('decoded'))
    assert.equal((await first).length, 13)
    assert.equal((await second).length, 13)

    await app.context.preloadSongAudioBuffers('Song0')
    assert.equal(app.downloads.length, 13)
    assert.equal(app.decodes.length, 13)
})

test('oversized compressed songs share in-flight downloads but are not retained', async () => {
    const app = createApp(songPaths(1, 41))
    const first = app.context.prefetchSongAudioBuffers('Song0')
    const second = app.context.prefetchSongAudioBuffers('Song0')
    await tick()
    assert.equal(app.downloads.length, 41)
    assert.equal(vm.runInContext('songAudioBufferPrefetches.size', app.context), 0)
    app.downloads.forEach(finishDownload)
    await Promise.all(await first)
    await Promise.all(await second)

    const retry = app.context.prefetchSongAudioBuffers('Song0')
    await tick()
    assert.equal(app.downloads.length, 82)
    app.downloads.slice(41).forEach(finishDownload)
    await Promise.all(await retry)
})

test('picks .aac when the browser cannot play Ogg Opus', async () => {
    const { context } = createApp('Test/soprano.opus\nTest/soprano.aac', { canPlayOpus: false })
    assert.equal(vm.runInContext('audioFileExtension', context), '.aac')
})

test('switches to .aac when Opus cannot be decoded, and drops the cached Opus audio', async () => {
    const app = createApp('Test/soprano.opus\nTest/alto.opus\nTest/soprano.aac\nTest/alto.aac')
    const { context, downloads, decodes } = app
    const result = context.preloadSongAudioBuffers('Test')
    await tick()
    downloads.forEach(finishDownload)
    await tick()
    decodes[0].reject(new Error('EncodingError'))
    decodes[1].resolve('alto')
    await assert.rejects(result, (error) => error.name === 'AudioDecodeError' && error.extension === '.opus')

    assert.equal(vm.runInContext('audioFileExtension', context), '.aac')
    assert.equal(vm.runInContext("songAudioBufferPrefetches.has('Test|.opus')", context), false)

    const decoded = await finishLoad(app, 'Test')
    assert.deepEqual(downloads.slice(2).map(({ url }) => url), ['./songs/Test/soprano.aac', './songs/Test/alto.aac'])
    assert.equal(decoded.length, 2)
})

test('a failed download does not switch formats', async () => {
    const { context, downloads, decodes } = createApp('Test/soprano.opus\nTest/soprano.aac')
    const result = context.preloadSongAudioBuffers('Test')
    await tick()
    downloads[0].resolve({ ok: false, status: 404 })
    await assert.rejects(result, /Could not fetch/)
    assert.equal(decodes.length, 0)
    assert.equal(vm.runInContext('audioFileExtension', context), '.opus')
})

test('describes pan positions in words for screen readers', () => {
    const { context } = createApp()
    const describe = (value) => vm.runInContext(`describePan(${JSON.stringify(value)})`, context)
    assert.equal(describe('-1'), '100% left')
    assert.equal(describe('-0.33'), '33% left')
    assert.equal(describe('0'), 'centre')
    assert.equal(describe('-0.004'), 'centre')
    assert.equal(describe('0.5'), '50% right')
})
