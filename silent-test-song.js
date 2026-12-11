window.silentTestSong = (() => {
    const status = document.getElementById('testSongStatus')
    const playButton = document.getElementById('testSongPlay')
    const stopButton = document.getElementById('testSongStop')
    const progress = document.getElementById('testSongProgress')
    const timeLabel = document.getElementById('testSongTime')
    const volumeControls = document.getElementById('testSongVolumes')
    const volumes = Array.from(volumeControls.querySelectorAll('input'))
    const mediaContainer = document.getElementById('testSongMedia')

    let active = false
    let ready = false
    let playing = false
    let starting = false
    let generation = 0
    let requestId = 0
    let audio
    let audioUrl
    let context
    let buffers = []
    let gains = []
    let sources = []
    let scheduledWhen = 0
    let scheduledOffset = 0

    function silentWav(duration) {
        const sampleRate = 8000
        const sampleCount = Math.round(duration * sampleRate)
        if (!Number.isSafeInteger(sampleCount) || sampleCount < 1 || sampleCount > 0xffffffff - 36) {
            throw new Error('The test song duration is not supported.')
        }
        const header = new ArrayBuffer(44)
        const view = new DataView(header)
        const writeText = (offset, text) => {
            for (let index = 0; index < text.length; index += 1) {
                view.setUint8(offset + index, text.charCodeAt(index))
            }
        }
        writeText(0, 'RIFF')
        view.setUint32(4, 36 + sampleCount, true)
        writeText(8, 'WAVEfmt ')
        view.setUint32(16, 16, true)
        view.setUint16(20, 1, true)
        view.setUint16(22, 1, true)
        view.setUint32(24, sampleRate, true)
        view.setUint32(28, sampleRate, true)
        view.setUint16(32, 1, true)
        view.setUint16(34, 8, true)
        writeText(36, 'data')
        view.setUint32(40, sampleCount, true)
        return new Blob([header, new Uint8Array(sampleCount).fill(128)], { type: 'audio/wav' })
    }

    function duration() {
        return buffers[0]?.duration || 0
    }

    function position() {
        return Math.max(0, Math.min(duration(), audio?.currentTime || 0))
    }

    function formatTime(value) {
        const seconds = Math.floor(value)
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    }

    function updateProgress() {
        if (!ready) return
        const current = position()
        progress.value = 100 * current / duration()
        timeLabel.textContent = `${formatTime(current)} / ${formatTime(duration())}`
        if ('mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
            try {
                navigator.mediaSession.setPositionState({ duration: duration(), position: current, playbackRate: 1 })
            } catch (error) {
                console.warn('Unable to update silent test Media Session position', error)
            }
        }
    }

    function stopSources() {
        sources.forEach((source) => {
            try {
                source.stop()
            } catch (error) {
                if (error.name !== 'InvalidStateError') throw error
            }
            source.disconnect()
        })
        sources = []
    }

    function scheduleSources() {
        stopSources()
        const leadTime = 0.05
        const when = context.currentTime + leadTime
        const offset = Math.min(duration(), position() + leadTime)
        scheduledWhen = when
        scheduledOffset = offset
        buffers.forEach((buffer, index) => {
            if (offset >= buffer.duration) return
            const source = context.createBufferSource()
            source.buffer = buffer
            source.connect(gains[index])
            source.start(when, offset)
            sources.push(source)
        })
    }

    function pause() {
        requestId += 1
        playing = false
        starting = false
        if (audio) audio.pause()
        stopSources()
        playButton.textContent = 'Play'
        stopButton.disabled = !ready || position() === 0
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
        updateProgress()
    }

    function stop() {
        pause()
        if (audio) audio.currentTime = 0
        stopButton.disabled = true
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none'
        updateProgress()
    }

    function seek(target) {
        if (!ready || !Number.isFinite(target)) return
        audio.currentTime = Math.max(0, Math.min(duration(), target))
        if (playing && context.state === 'running') scheduleSources()
        updateProgress()
    }

    async function play() {
        if (!active || !ready || playing || starting) return
        const currentRequest = ++requestId
        starting = true
        try {
            if (!context) {
                const AudioContextClass = window.AudioContext || window.webkitAudioContext
                if (!AudioContextClass) throw new Error('Web Audio API is not supported.')
                context = new AudioContextClass()
                gains = buffers.map((buffer, index) => {
                    const gain = context.createGain()
                    gain.gain.value = Number(volumes[index].value) / buffers.length
                    gain.connect(context.destination)
                    return gain
                })
            }
            if (position() >= duration()) audio.currentTime = 0
            const resume = context.state === 'suspended' || context.state === 'interrupted'
                ? context.resume()
                : Promise.resolve()
            const startMedia = audio.play()
            await Promise.all([resume, startMedia])
            if (!active || currentRequest !== requestId) return
            if (audio.paused) throw new Error('The silent media track was paused before playback started.')
            if (context.state !== 'running') throw new Error(`Audio context is ${context.state}.`)
            scheduleSources()
            playing = true
            playButton.textContent = 'Pause'
            stopButton.disabled = false
            status.textContent = 'Playing synchronized Web Audio with a silent media track.'
            if ('mediaSession' in navigator) {
                if (typeof MediaMetadata !== 'undefined') {
                    navigator.mediaSession.metadata = new MediaMetadata({
                        title: 'ZZ Test Song (Accentuate)',
                        artist: 'Brighton Swing Choir',
                        album: 'Choir Practice Helper',
                        artwork: [{ src: './bsclogo_216x216.png', sizes: '216x216', type: 'image/png' }],
                    })
                }
                navigator.mediaSession.playbackState = 'playing'
            }
            updateProgress()
        } catch (error) {
            if (!active || currentRequest !== requestId) return
            console.error('Unable to start silent test audio', error)
            pause()
            status.textContent = 'Unable to start the silent audio test. Please try again.'
        } finally {
            if (currentRequest === requestId) starting = false
        }
    }

    function setupActions() {
        if (!('mediaSession' in navigator)) return
        const actions = [
            ['play', () => { void play() }],
            ['pause', pause],
            ['stop', stop],
            ['seekto', (details) => seek(details.seekTime)],
            ['seekbackward', (details) => seek(position() - (details.seekOffset ?? 10))],
            ['seekforward', (details) => seek(position() + (details.seekOffset ?? 10))],
        ]
        actions.forEach(([action, handler]) => {
            try {
                navigator.mediaSession.setActionHandler(action, handler)
            } catch (error) {
                if (!(error instanceof TypeError)) throw error
                console.warn(`Silent test Media Session action "${action}" is not supported.`, error)
            }
        })
    }

    playButton.addEventListener('click', () => {
        if (!active) return
        if (playing || starting) pause()
        else void play()
    })
    stopButton.addEventListener('click', () => { if (active) stop() })
    progress.addEventListener('input', () => {
        if (active && ready) seek(Number(progress.value) * duration() / 100)
    })
    volumes.forEach((slider, index) => slider.addEventListener('input', () => {
        if (active && gains[index]) gains[index].gain.value = Number(slider.value) / buffers.length
    }))
    document.addEventListener('visibilitychange', () => {
        if (!active || !playing || document.visibilityState !== 'visible' || !context
            || (context.state !== 'suspended' && context.state !== 'interrupted')) {
            return
        }
        const suspendedContext = context
        void suspendedContext.resume().then(() => {
            if (active && playing && context === suspendedContext && context.state === 'running') {
                scheduleSources()
            }
        }).catch((error) => {
            console.error('Unable to resume silent test audio', error)
            if (active && context === suspendedContext) {
                status.textContent = 'Unable to resume Web Audio. Pause and play again.'
            }
        })
    })

    return {
        async activate(loadBuffers) {
            active = true
            ready = false
            const currentGeneration = ++generation
            playButton.disabled = true
            playButton.textContent = 'Play'
            stopButton.disabled = true
            progress.value = 0
            timeLabel.textContent = '0:00 / 0:00'
            volumeControls.hidden = false
            status.textContent = 'Loading and decoding all four tracks...'
            audio = document.createElement('audio')
            const currentAudio = audio
            audio.preload = 'metadata'
            audio.playsInline = true
            audio.addEventListener('timeupdate', () => {
                if (active && ready && audio === currentAudio) {
                    if (playing && context.state === 'running') {
                        const audioPosition = scheduledOffset + Math.max(0, context.currentTime - scheduledWhen)
                        if (Math.abs(position() - audioPosition) > 0.25) scheduleSources()
                    }
                    updateProgress()
                }
            })
            audio.addEventListener('seeked', () => {
                if (active && ready && audio === currentAudio) {
                    if (playing && context.state === 'running') scheduleSources()
                    updateProgress()
                }
            })
            audio.addEventListener('pause', () => {
                if (active && audio === currentAudio && audio.paused && playing) pause()
            })
            audio.addEventListener('play', () => {
                if (active && audio === currentAudio && !audio.paused && !playing && !starting) void play()
            })
            audio.addEventListener('ended', () => {
                if (active && audio === currentAudio && playing) pause()
            })
            audio.addEventListener('error', () => {
                if (!active || audio !== currentAudio) return
                console.error('Silent test audio failed', audio.error)
                pause()
                status.textContent = 'Unable to play the silent test track.'
            })
            mediaContainer.replaceChildren(audio)
            setupActions()
            if ('mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
                try {
                    navigator.mediaSession.setPositionState()
                } catch (error) {
                    console.warn('Unable to clear silent test Media Session position', error)
                }
            }
            try {
                const decoded = await loadBuffers()
                if (!active || currentGeneration !== generation) return
                if (decoded.length !== 4 || decoded.some((buffer) => !Number.isFinite(buffer.duration) || buffer.duration <= 0)) {
                    throw new Error('Expected four decoded audio tracks with valid durations.')
                }
                buffers = decoded
                audioUrl = URL.createObjectURL(silentWav(duration()))
                audio.src = audioUrl
                ready = true
                playButton.disabled = false
                status.textContent = 'Ready: all four tracks are decoded.'
                updateProgress()
            } catch (error) {
                if (!active || currentGeneration !== generation) return
                console.error('Unable to load silent test audio', error)
                status.textContent = 'Unable to load the test tracks. Switch routes to retry.'
            }
        },
        deactivate() {
            if (!active) return
            generation += 1
            pause()
            active = false
            ready = false
            if (audio) {
                audio.removeAttribute('src')
                audio.load()
            }
            mediaContainer.replaceChildren()
            if (audioUrl) URL.revokeObjectURL(audioUrl)
            audioUrl = undefined
            audio = undefined
            buffers = []
            gains = []
            if (context) {
                void context.close().catch((error) => console.error('Error closing silent test audio context', error))
                context = undefined
            }
            playButton.disabled = false
        },
    }
})()
