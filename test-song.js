window.testSong = (() => {
    const controls = document.getElementById('testSongControls')
    const route = document.getElementById('testSongRoute')
    const status = document.getElementById('testSongStatus')
    const playButton = document.getElementById('testSongPlay')
    const stopButton = document.getElementById('testSongStop')
    const progress = document.getElementById('testSongProgress')
    const timeLabel = document.getElementById('testSongTime')
    const volumeControls = document.getElementById('testSongVolumes')
    const volumes = Array.from(volumeControls.querySelectorAll('input'))
    const mediaContainer = document.getElementById('testSongMedia')

    let active = false
    let files = []
    let loadBuffers
    let currentRoute = 'plain'
    let tracks = []
    let gains = []
    let context = null
    let playing = false
    let starting = false
    let requestId = 0
    let position = 0

    function routeStatus() {
        return route.value === 'plain'
            ? 'Plain audio element: soprano only.'
            : 'Experimental mix: four audio elements through Web Audio.'
    }

    function formatTime(value) {
        const seconds = Math.floor(value)
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    }

    function updateSessionPosition(clear = false) {
        if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') {
            return
        }

        const track = tracks[0]
        if (!clear && (!active || !track)) {
            return
        }
        if (!clear && (!Number.isFinite(track.duration) || track.duration <= 0
            || !Number.isFinite(track.currentTime) || !Number.isFinite(track.playbackRate) || track.playbackRate === 0)) {
            clear = true
        }

        try {
            if (clear) {
                navigator.mediaSession.setPositionState()
            } else {
                navigator.mediaSession.setPositionState({
                    duration: track.duration,
                    position: Math.max(0, Math.min(track.duration, track.currentTime)),
                    playbackRate: track.playbackRate,
                })
            }
        } catch (error) {
            console.warn('Unable to update test Media Session position', error)
        }
    }

    function updateProgress() {
        const duration = tracks[0]?.duration
        const current = playing ? tracks[0].currentTime : position
        if (Number.isFinite(duration) && duration > 0) {
            progress.value = Math.min(100, 100 * current / duration)
            timeLabel.textContent = `${formatTime(current)} / ${formatTime(duration)}`
        } else {
            progress.value = 0
            timeLabel.textContent = '0:00 / 0:00'
        }
        updateSessionPosition()
    }

    function pause() {
        requestId += 1
        if (tracks[0]) {
            position = tracks[0].currentTime
        }
        playing = false
        starting = false
        tracks.forEach((track) => track.pause())
        playButton.textContent = 'Play'
        stopButton.disabled = position === 0
        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'paused'
        }
        updateProgress()
    }

    function stop() {
        pause()
        position = 0
        tracks.forEach((track) => { track.currentTime = 0 })
        stopButton.disabled = true
        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'none'
        }
        updateProgress()
    }

    function seek(target) {
        const duration = tracks[0]?.duration
        if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(target)) {
            return
        }
        position = Math.max(0, Math.min(duration, target))
        tracks.forEach((track) => {
            track.currentTime = Number.isFinite(track.duration) ? Math.min(position, track.duration) : position
        })
        updateProgress()
    }

    function disposeTracks() {
        pause()
        const oldTracks = tracks
        tracks = []
        oldTracks.forEach((track) => {
            track.removeAttribute('src')
            track.load()
        })
        mediaContainer.replaceChildren()
        gains = []
        if (context) {
            void context.close().catch((error) => console.error('Error closing test audio context', error))
            context = null
        }
    }

    function createTracks() {
        position = 0
        updateSessionPosition(true)
        const selectedFiles = route.value === 'plain' ? files.slice(0, 1) : files
        tracks = selectedFiles.map((file) => {
            const track = document.createElement('audio')
            track.preload = 'metadata'
            track.playsInline = true
            const updatePrimaryProgress = () => {
                if (track === tracks[0]) updateProgress()
            }
            track.addEventListener('loadedmetadata', updatePrimaryProgress)
            track.addEventListener('durationchange', updatePrimaryProgress)
            track.addEventListener('seeked', updatePrimaryProgress)
            track.addEventListener('ratechange', updatePrimaryProgress)
            track.addEventListener('timeupdate', () => {
                if (track === tracks[0]) updateProgress()
            })
            track.addEventListener('ended', () => {
                if (track === tracks[0] && playing) {
                    pause()
                }
            })
            track.addEventListener('pause', () => {
                if (active && tracks.includes(track) && track.paused && playing) pause()
            })
            track.addEventListener('play', () => {
                if (active && tracks.includes(track) && !track.paused && !playing && !starting) {
                    position = track.currentTime
                    void play()
                }
            })
            track.addEventListener('error', () => {
                if (!active || !tracks.includes(track)) return
                console.error('Test audio failed to load', file, track.error)
                pause()
                status.textContent = `Unable to load test audio: ${file}`
            })
            track.src = file
            return track
        })
        mediaContainer.replaceChildren(...tracks)
        volumeControls.hidden = route.value !== 'mixed'
        status.textContent = routeStatus()
        stopButton.disabled = true
        updateProgress()
    }

    async function play() {
        if (!active || playing || starting || tracks.length === 0) return

        const currentRequest = ++requestId
        starting = true
        try {
            if (route.value === 'mixed' && !context) {
                const AudioContextClass = window.AudioContext || window.webkitAudioContext
                if (!AudioContextClass) throw new Error('Web Audio API is not supported.')
                context = new AudioContextClass()
                try {
                    gains = tracks.map((track, index) => {
                        const source = context.createMediaElementSource(track)
                        const gain = context.createGain()
                        gain.gain.value = Number(volumes[index].value) / tracks.length
                        source.connect(gain).connect(context.destination)
                        return gain
                    })
                } catch (error) {
                    console.error('Unable to set up test audio mix', error)
                    disposeTracks()
                    createTracks()
                    status.textContent = 'Unable to set up the test audio mix.'
                    return
                }
            }

            const resume = context && context.state === 'suspended' ? context.resume() : Promise.resolve()
            const starts = tracks.map((track) => {
                track.currentTime = Number.isFinite(track.duration) ? Math.min(position, track.duration) : position
                return track.play()
            })
            await Promise.all([resume, ...starts])
            if (!active || currentRequest !== requestId) return
            playing = true
            playButton.textContent = 'Pause'
            stopButton.disabled = false
            status.textContent = routeStatus()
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
            console.error('Unable to start test audio', error)
            pause()
            status.textContent = 'Unable to start test audio. Please try again.'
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
            ['seekbackward', (details) => seek((tracks[0]?.currentTime || 0) - (details.seekOffset ?? 10))],
            ['seekforward', (details) => seek((tracks[0]?.currentTime || 0) + (details.seekOffset ?? 10))],
        ]
        actions.forEach(([action, handler]) => {
            try {
                navigator.mediaSession.setActionHandler(action, handler)
            } catch (error) {
                if (!(error instanceof TypeError)) throw error
                console.warn(`Test Media Session action "${action}" is not supported.`, error)
            }
        })
    }

    playButton.addEventListener('click', () => {
        if (currentRoute === 'silent') return
        if (playing || starting) pause()
        else void play()
    })
    stopButton.addEventListener('click', () => {
        if (currentRoute !== 'silent') stop()
    })
    progress.addEventListener('input', () => {
        if (currentRoute === 'silent') return
        const duration = tracks[0]?.duration
        if (Number.isFinite(duration)) seek(Number(progress.value) * duration / 100)
    })
    route.addEventListener('change', () => {
        if (!active) return
        if (currentRoute === 'silent') {
            window.silentTestSong.deactivate()
        } else {
            disposeTracks()
        }
        currentRoute = route.value
        if (currentRoute === 'silent') {
            window.silentTestSong.activate(loadBuffers)
        } else {
            createTracks()
            setupActions()
        }
    })
    volumes.forEach((slider, index) => slider.addEventListener('input', () => {
        if (gains[index]) gains[index].gain.value = Number(slider.value) / tracks.length
    }))

    return {
        activate(audioFiles, loadAudioBuffers) {
            active = true
            files = audioFiles
            loadBuffers = loadAudioBuffers
            currentRoute = 'plain'
            controls.hidden = false
            route.value = 'plain'
            createTracks()
            setupActions()
        },
        deactivate() {
            if (!active) return
            active = false
            if (currentRoute === 'silent') {
                window.silentTestSong.deactivate()
            } else {
                disposeTracks()
            }
            updateSessionPosition(true)
            controls.hidden = true
        },
    }
})()
