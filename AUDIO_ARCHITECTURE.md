# Audio architecture

This example shows the five voices in **All I Want For Xmas**. Other songs can have a different number of voices.

```mermaid
flowchart LR
    subgraph inputs["Voice files and decoded buffers"]
        S["Soprano file<br/>AudioBuffer"]
        A["Alto file<br/>AudioBuffer"]
        T["Tenor file<br/>AudioBuffer"]
        B["Bass file<br/>AudioBuffer"]
        V["Voice file<br/>AudioBuffer"]
    end

    subgraph webaudio["Shared Web Audio context"]
        SS["Soprano AudioBufferSourceNode(s)"] -->|"direct"| SG["Soprano GainNode<br/>volume / mute"]
        SS -->|"granular"| SE["Soprano grain envelope GainNode(s)"] --> SG --> SP["Soprano StereoPannerNode"]
        AS["Alto AudioBufferSourceNode(s)"] -->|"direct"| AG["Alto GainNode<br/>volume / mute"]
        AS -->|"granular"| AE["Alto grain envelope GainNode(s)"] --> AG --> AP["Alto StereoPannerNode"]
        TS["Tenor AudioBufferSourceNode(s)"] -->|"direct"| TG["Tenor GainNode<br/>volume / mute"]
        TS -->|"granular"| TE["Tenor grain envelope GainNode(s)"] --> TG --> TP["Tenor StereoPannerNode"]
        BS["Bass AudioBufferSourceNode(s)"] -->|"direct"| BG["Bass GainNode<br/>volume / mute"]
        BS -->|"granular"| BE["Bass grain envelope GainNode(s)"] --> BG --> BP["Bass StereoPannerNode"]
        VS["Voice AudioBufferSourceNode(s)"] -->|"direct"| VG["Voice GainNode<br/>volume / mute"]
        VS -->|"granular"| VE["Voice grain envelope GainNode(s)"] --> VG --> VP["Voice StereoPannerNode"]
        SP --> FADE["Mix fade GainNode<br/>short ramps on stop / start"]
        AP --> FADE
        TP --> FADE
        BP --> FADE
        VP --> FADE
        FADE --> DEST["AudioContext.destination"]
    end

    S --> SS
    A --> AS
    T --> TS
    B --> BS
    V --> VS

    DEST --> OUT["Browser audio output<br/>speakers / headphones"]
    WAV["Generated near-silent WAV<br/>30 Hz tone"] --> BLOB["Blob URL"]
    BLOB --> MEDIA["Hidden audio element<br/>audioOutput"]
    MEDIA --> OUT

    CLOCK["AudioContext.currentTime"] -. "playhead clock" .-> JS["Playback control / synchronization"]
    JS -. "load WAV, play, pause" .-> MEDIA
    MEDIA -. "play, pause, error events" .-> JS
    JS -. "metadata, position, action handlers" .-> SESSION["Media Session / OS controls"]
    SESSION -. "user actions" .-> JS
```

Solid arrows show audio data or playback output; dashed arrows show control and synchronization, not audio connections.

- Each voice file is fetched and decoded into its own `AudioBuffer`. At 1.0x, one `AudioBufferSourceNode` per voice connects directly to that voice's volume `GainNode`.
- At other speeds, the normal granular engine repeatedly creates short `AudioBufferSourceNode` grains. Each grain passes through its own envelope `GainNode` before the voice's volume `GainNode`.
- The generated WAV is played separately by the hidden `<audio>` element. It is **not** connected to the Web Audio mixer; its near-silent tone helps mobile browsers expose media controls. The WAV is as long as the song; until the song is decoded, a 1-second placeholder is used so that `play()` can still run inside the user's tap. It always plays at 1x and loops, free-running; the Media Session position state carries the song's position and speed.
- The five panners feed one shared mix-fade `GainNode`, which feeds the Web Audio destination. Before pausing, seeking or restarting stops the sources, it ramps the mix down over about 15 ms, and it ramps back up over about 10 ms whenever playback starts, so stopping mid-waveform does not click. The browser combines the Web Audio output with the separate audio-element output for the device.
- When looping, direct sources are started with `loop = true` and the granular engine wraps its read position around the end of the song, so the song repeats without a gap. The playhead wraps with it. Turning looping on or off during playback restarts the sources at the same position.
