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
        SP --> DEST["AudioContext.destination"]
        AP --> DEST
        TP --> DEST
        BP --> DEST
        VP --> DEST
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
    JS -. "play, pause, position, speed" .-> MEDIA
    MEDIA -. "play, pause, timeupdate events" .-> JS
    JS -. "metadata, position, action handlers" .-> SESSION["Media Session / OS controls"]
    SESSION -. "user actions" .-> JS
```

Solid arrows show audio data or playback output; dashed arrows show control and synchronization, not audio connections.

- Each voice file is fetched and decoded into its own `AudioBuffer`. At 1.0x, one `AudioBufferSourceNode` per voice connects directly to that voice's volume `GainNode`.
- At other speeds, the normal granular engine repeatedly creates short `AudioBufferSourceNode` grains. Each grain passes through its own envelope `GainNode` before the voice's volume `GainNode`. The opt-in `speedDiagnostic=rate` mode instead uses one source per voice and changes pitch with speed.
- The generated WAV is played separately by the hidden `<audio>` element. It is **not** connected to the Web Audio mixer; its near-silent tone helps mobile browsers expose media controls. Its position and playback rate follow the Web Audio playhead.
- The five panners feed the same Web Audio destination. The browser combines that output with the separate audio-element output for the device.
