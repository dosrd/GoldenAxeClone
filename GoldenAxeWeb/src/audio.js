import { TOUCH } from './platform.js';

/**
 * Sound engine.
 *
 * Mix: every effect goes to the effects bus (with a short reverb send so blows
 * sit in a space), music and ambience have their own buses, and everything
 * passes through one compressor so a crowded fight cannot clip.
 *
 * Recorded sounds listed in assets/audio/manifest.json are used where they
 * exist; any event without a recording falls back to the built-in synthesis,
 * so adding a file to the manifest is all it takes to replace a synth sound.
 */
const AUDIO_ROOT = 'assets/audio/';

// How each music mode plays the score: speed, brightness and level.
const MUSIC_MODES = {
    title:      { track: 'march', rate: 0.92, lowpass: 1500,  gain: 0.55 },
    wilderness: { track: 'march', rate: 1.0,  lowpass: 18000, gain: 0.85 },
    campfire:   { track: 'march', rate: 0.96, lowpass: 7000,  gain: 0.75 },
    forest:     { track: 'march', rate: 0.88, lowpass: 2400,  gain: 0.6 },
    boss:       { track: 'march', rate: 1.07, lowpass: 18000, gain: 1.0 },
    victory:    { track: 'march', rate: 1.0,  lowpass: 2600,  gain: 0.4 },
    triumph:    { track: 'march', rate: 1.0,  lowpass: 18000, gain: 0.95 },  // the gate is down and the people come out: the march in full
    vigil:      { track: 'march', rate: 0.84, lowpass: 1100,  gain: 0.4 },   // the night between chapters: slow, soft, far off
};

export class SoundEngine {
    constructor() {
        this.ctx = null;
        this.muted = false;
        this.musicVolume = 0.6;
        this.sfxVolume = 0.9;
        this.bgmTimer = null;
        this.bgmStep = 0;
        this.bgmMode = 'wilderness';
        this.bgmWanted = false;
        this.noiseBuf = null;
        this.driveCurve = null;
        this.samples = new Map();   // key -> AudioBuffer[]
        this.tracks = new Map();    // key -> { buffer, loopStart, loopEnd }
        this.lastSample = new Map();
        this.music = null;          // { src, filter, gain, track }
        this.ambience = null;
        this.ambienceKind = null;
        this._pan = 0;
        this._panNode = null;
    }

    ensureContext() {
        if (!this.ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (AC) {
                this.ctx = new AC();
                // Shared noise buffer for every synthesised effect.
                const len = Math.floor(this.ctx.sampleRate * 1.5);
                this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
                const d = this.noiseBuf.getChannelData(0);
                for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

                const samples = 1024;
                this.driveCurve = new Float32Array(samples);
                for (let i = 0; i < samples; i++) {
                    const x = (i * 2) / samples - 1;
                    this.driveCurve[i] = Math.tanh(x * 3.6);
                }
                this.buildBuses();
                this.loadAssets();
                this.applyAmbience();
                this.applyBgm();
            }
        }
        // Put away on a phone, the game stays silent (see touch.js).
        if (this.ctx && this.ctx.state === 'suspended' && !(TOUCH && document.hidden)) {
            this.ctx.resume().catch(() => {});
        }
    }

    buildBuses() {
        const ctx = this.ctx;
        this.limiter = ctx.createDynamicsCompressor();
        this.limiter.threshold.value = -13;
        this.limiter.knee.value = 8;
        this.limiter.ratio.value = 5;
        this.limiter.attack.value = 0.003;
        this.limiter.release.value = 0.22;
        this.master = ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 1;
        this.master.connect(this.limiter).connect(ctx.destination);

        this.sfxBus = ctx.createGain();
        this.sfxBus.gain.value = this.sfxVolume;
        this.sfxBus.connect(this.master);
        // Music and surroundings have one more control between them and the rest: see stepBack.
        this.behind = ctx.createGain();
        this.behind.connect(this.master);
        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = this.musicVolume;
        this.musicBus.connect(this.behind);
        this.ambBus = ctx.createGain();
        this.ambBus.gain.value = this.sfxVolume;
        this.ambBus.connect(this.behind);

        // Short generated room tail: decaying filtered noise, different in each ear.
        const dur = 1.5;
        const n = Math.floor(ctx.sampleRate * dur);
        const ir = ctx.createBuffer(2, n, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const d = ir.getChannelData(ch);
            let lp = 0;
            for (let i = 0; i < n; i++) {
                const t = i / n;
                lp += (Math.random() * 2 - 1 - lp) * (0.55 - 0.4 * t);
                d[i] = lp * Math.pow(1 - t, 2.6);
            }
        }
        const verb = ctx.createConvolver();
        verb.buffer = ir;
        const send = ctx.createGain();
        send.gain.value = 0.2;
        this.sfxBus.connect(send).connect(verb).connect(this.master);
    }

    async loadAssets() {
        try {
            const resp = await fetch(`${AUDIO_ROOT}manifest.json`);
            if (!resp.ok) return;
            const manifest = await resp.json();
            const decode = async (file) => {
                const r = await fetch(AUDIO_ROOT + file);
                if (!r.ok) throw new Error(`${file}: ${r.status}`);
                return this.ctx.decodeAudioData(await r.arrayBuffer());
            };
            const jobs = [];
            for (const [key, files] of Object.entries(manifest.sfx || {})) {
                jobs.push(Promise.all(files.map(decode)).then((bufs) => this.samples.set(key, bufs)));
            }
            for (const [key, def] of Object.entries(manifest.music || {})) {
                jobs.push(decode(def.file).then((buffer) => {
                    this.tracks.set(key, { buffer, loopStart: def.loopStart || 0, loopEnd: def.loopEnd || 0 });
                    this.applyBgm();
                }));
            }
            const results = await Promise.allSettled(jobs);
            for (const r of results) if (r.status === 'rejected') console.warn('Audio asset skipped:', r.reason);
        } catch (err) {
            console.warn('Recorded audio unavailable, using synthesis:', err);
        }
    }

    // ---- mix controls ----
    toggleMute() {
        this.setMuted(!this.muted);
        return this.muted;
    }

    setMuted(muted) {
        this.muted = muted;
        if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.03);
    }

    setMusicVolume(v) {
        this.musicVolume = v;
        if (this.musicBus) this.musicBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    }

    setSfxVolume(v) {
        this.sfxVolume = v;
        if (this.sfxBus) {
            this.sfxBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
            this.ambBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
        }
    }

    /**
     * While somebody speaks, the music and the surroundings step back; a breath after it they come forward again
     * (and stay where they are if the next one speaks before that).
     * @param {boolean} on
     * @param {number} [level] how much is left of them meanwhile
     */
    stepBack(on, level = 0.4) {
        if (!this.behind) return;
        const t = this.ctx.currentTime;
        const { gain } = this.behind;
        gain.cancelScheduledValues(t);
        if (on) gain.setTargetAtTime(level, t, 0.09);
        else gain.setTargetAtTime(1, t + 0.6, 0.5);
    }

    /** Place the next sound left or right: `sound.at(pan).playHit()`; pan is -1..1. */
    at(pan) {
        this._pan = Math.max(-1, Math.min(1, pan || 0));
        this._panNode = null;
        queueMicrotask(() => {
            this._pan = 0;
            this._panNode = null;
        });
        return this;
    }

    /** Where an effect connects: the effects bus, through a panner if `at()` was used. */
    out() {
        if (!this._pan || !this.ctx.createStereoPanner) return this.sfxBus;
        if (!this._panNode) {
            const p = this.ctx.createStereoPanner();
            p.pan.value = this._pan;
            p.connect(this.sfxBus);
            this._panNode = p;
        }
        return this._panNode;
    }

    /**
     * Play a recorded effect if one is loaded for `key`. Takes rotate so the same
     * file never plays twice in a row, with a little pitch variation on each.
     * @returns {boolean} false when there is no recording (caller should synthesise)
     */
    sample(key, { gain = 1, rate = 1, jitter = 0.07 } = {}) {
        const bufs = this.samples.get(key);
        if (!bufs || !bufs.length || !this.ctx) return false;
        let idx = Math.floor(Math.random() * bufs.length);
        if (bufs.length > 1 && idx === this.lastSample.get(key)) idx = (idx + 1) % bufs.length;
        this.lastSample.set(key, idx);
        const src = this.ctx.createBufferSource();
        src.buffer = bufs[idx];
        src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * jitter);
        const g = this.ctx.createGain();
        g.gain.value = gain;
        src.connect(g).connect(this.out());
        src.start();
        return true;
    }

    createDrive(amount = 1.0) {
        const shaper = this.ctx.createWaveShaper();
        shaper.curve = this.driveCurve;
        shaper.oversample = '2x';
        const pre = this.ctx.createGain();
        pre.gain.value = amount;
        pre.connect(shaper);
        return { input: pre, output: shaper };
    }

    /**
     * Razor-sharp steel sword swing + air rip + low handle whoosh.
     */
    playSlash(heavy = false) {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        if (heavy) {
            if (this.sample('swing_heavy', { gain: 1.0 }) || this.sample('swing', { gain: 1.15, rate: 0.74 })) return;
        } else if (this.sample('swing', { gain: 0.85 })) {
            return;
        }
        const t = this.ctx.currentTime;
        const jitter = 0.92 + Math.random() * 0.16;
        const dur = heavy ? 0.28 : 0.17;

        // 1. High-velocity air tear (sweeping resonant bandpass noise)
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const filt = this.ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.Q.value = heavy ? 2.4 : 2.0;
        filt.frequency.setValueAtTime((heavy ? 1150 : 1850) * jitter, t);
        filt.frequency.exponentialRampToValueAtTime((heavy ? 210 : 380) * jitter, t + dur);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(heavy ? 0.52 : 0.34, t + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

        src.connect(filt).connect(gain).connect(this.out());
        src.start(t, Math.random() * 0.4, dur + 0.02);

        // 2. Crisp steel blade whistle overtone
        const blade = this.ctx.createOscillator();
        const bg = this.ctx.createGain();
        blade.type = 'sawtooth';
        blade.frequency.setValueAtTime((heavy ? 720 : 1120) * jitter, t);
        blade.frequency.exponentialRampToValueAtTime((heavy ? 180 : 310) * jitter, t + dur * 0.85);
        const bf = this.ctx.createBiquadFilter();
        bf.type = 'bandpass';
        bf.frequency.value = 1400;
        bf.Q.value = 3.0;
        bg.gain.setValueAtTime(heavy ? 0.14 : 0.08, t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.9);
        blade.connect(bf).connect(bg).connect(this.out());
        blade.start(t);
        blade.stop(t + dur);
    }

    /**
     * Violent, brutal multi-layered sword strike impact:
     * 1) Sub-bass body/chest shockwave thud
     * 2) Waveshaped flesh/armor rending crunch noise
     * 3) Sharp metallic blade-bite slice screech
     * 4) Heavy steel shatter harmonics on knockdowns/crits!
     */
    playHit(heavy = false) {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        if (this.sample(heavy ? 'hit_heavy' : 'hit', { gain: heavy ? 1.0 : 0.85 })) return;
        const t = this.ctx.currentTime;
        const jitter = 0.88 + Math.random() * 0.24;
        const drive = this.createDrive(heavy ? 2.4 : 1.7);
        drive.output.connect(this.out());

        // Layer 1: Violent sub-bass punch drop
        const sub = this.ctx.createOscillator();
        const subG = this.ctx.createGain();
        sub.type = 'triangle';
        sub.frequency.setValueAtTime((heavy ? 185 : 220) * jitter, t);
        sub.frequency.exponentialRampToValueAtTime(heavy ? 28 : 42, t + (heavy ? 0.28 : 0.16));
        subG.gain.setValueAtTime(heavy ? 0.72 : 0.50, t);
        subG.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.30 : 0.18));
        sub.connect(subG).connect(drive.input);
        sub.start(t);
        sub.stop(t + (heavy ? 0.31 : 0.19));

        // Layer 2: Brutal meaty/armor crunch burst (driven low-mid noise)
        const crunch = this.ctx.createBufferSource();
        crunch.buffer = this.noiseBuf;
        const cf = this.ctx.createBiquadFilter();
        cf.type = 'bandpass';
        cf.frequency.setValueAtTime((heavy ? 880 : 1250) * jitter, t);
        cf.frequency.exponentialRampToValueAtTime(240, t + (heavy ? 0.22 : 0.13));
        cf.Q.value = 1.1;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(heavy ? 0.65 : 0.46, t);
        cg.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.24 : 0.14));
        crunch.connect(cf).connect(cg).connect(drive.input);
        crunch.start(t, Math.random() * 0.5, heavy ? 0.26 : 0.16);

        // Layer 3: Sharp wet metallic sword-slice rip
        const slice = this.ctx.createOscillator();
        const sf = this.ctx.createBiquadFilter();
        const sg = this.ctx.createGain();
        slice.type = 'sawtooth';
        slice.frequency.setValueAtTime((heavy ? 2100 : 2650) * jitter, t);
        slice.frequency.exponentialRampToValueAtTime(340 * jitter, t + (heavy ? 0.13 : 0.085));
        sf.type = 'highpass';
        sf.frequency.value = 700;
        sg.gain.setValueAtTime(heavy ? 0.26 : 0.18, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.14 : 0.095));
        slice.connect(sf).connect(sg).connect(this.out());
        slice.start(t);
        slice.stop(t + (heavy ? 0.15 : 0.10));

        // Layer 4: Ringing iron-armor shatter partials on heavy blows
        if (heavy) {
            const freqs = [490, 742, 1185, 1690];
            freqs.forEach((f0, idx) => {
                const o = this.ctx.createOscillator();
                const g = this.ctx.createGain();
                o.type = idx % 2 === 0 ? 'square' : 'triangle';
                o.frequency.setValueAtTime(f0 * jitter, t);
                o.frequency.exponentialRampToValueAtTime(f0 * 0.86 * jitter, t + 0.26);
                g.gain.setValueAtTime(0.11 / (idx + 1), t);
                g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
                o.connect(g).connect(this.out());
                o.start(t);
                o.stop(t + 0.29);
            });
        }
    }

    /**
     * Heavy resonant medieval iron shield clang when blocking a front attack or arrow!
     */
    playShieldBlock() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        if (this.sample('shield', { gain: 0.9 })) return;
        const t = this.ctx.currentTime;
        const jitter = 0.94 + Math.random() * 0.12;

        // 1. Resonant steel shield bell partials (metallic gong)
        const partials = [
            { f: 520, a: 0.24, d: 0.34 },
            { f: 815, a: 0.18, d: 0.28 },
            { f: 1290, a: 0.14, d: 0.24 },
            { f: 2040, a: 0.10, d: 0.18 },
            { f: 3120, a: 0.07, d: 0.14 },
        ];
        for (const p of partials) {
            const o = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            o.type = 'triangle';
            o.frequency.setValueAtTime(p.f * jitter, t);
            o.frequency.exponentialRampToValueAtTime(p.f * 0.96 * jitter, t + p.d);
            g.gain.setValueAtTime(p.a, t);
            g.gain.exponentialRampToValueAtTime(0.001, t + p.d);
            o.connect(g).connect(this.out());
            o.start(t);
            o.stop(t + p.d + 0.02);
        }

        // 2. Sharp metallic spark crackle transient
        const spark = this.ctx.createBufferSource();
        spark.buffer = this.noiseBuf;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2400;
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.32, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
        spark.connect(hp).connect(sg).connect(this.out());
        spark.start(t, Math.random() * 0.5, 0.09);

        // 3. Solid braced wooden/arm thud
        const thud = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(145, t);
        thud.frequency.exponentialRampToValueAtTime(45, t + 0.14);
        tg.gain.setValueAtTime(0.38, t);
        tg.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        thud.connect(tg).connect(this.out());
        thud.start(t);
        thud.stop(t + 0.16);
    }

    /**
     * Cataclysmic multi-layered elemental Hero Magic roar!
     */
    playMagic(element = 'fire') {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const dur = 1.45;
        const drive = this.createDrive(2.2);
        drive.output.connect(this.out());

        // Deep earthquake / thunder sub-roar
        const sub = this.ctx.createOscillator();
        const subG = this.ctx.createGain();
        sub.type = element === 'lightning' ? 'sawtooth' : 'triangle';
        sub.frequency.setValueAtTime(element === 'lightning' ? 760 : 135, t);
        sub.frequency.exponentialRampToValueAtTime(element === 'lightning' ? 62 : 30, t + dur);
        subG.gain.setValueAtTime(0.55, t);
        subG.gain.exponentialRampToValueAtTime(0.001, t + dur);
        sub.connect(subG).connect(drive.input);
        sub.start(t);
        sub.stop(t + dur);

        // Roaring elemental storm noise (lava eruption / dragon flame / thunder crack)
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const filt = this.ctx.createBiquadFilter();
        filt.type = element === 'lightning' ? 'bandpass' : 'lowpass';
        filt.frequency.setValueAtTime(element === 'lightning' ? 2200 : 1100, t);
        filt.frequency.exponentialRampToValueAtTime(element === 'lightning' ? 320 : 260, t + dur);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.55, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + dur);
        src.connect(filt).connect(ng).connect(drive.input);
        src.start(t, 0, dur);

        // Arcane power chord shimmer
        const chord = element === 'lightning' ? [440, 659, 880] : element === 'fire' ? [293.66, 440, 587.33] : [220, 329.63, 440];
        chord.forEach((f, idx) => {
            const o = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            o.type = 'sawtooth';
            o.frequency.setValueAtTime(f, t + idx * 0.04);
            g.gain.setValueAtTime(0.08, t + idx * 0.04);
            g.gain.exponentialRampToValueAtTime(0.001, t + 0.85);
            o.connect(g).connect(this.out());
            o.start(t + idx * 0.04);
            o.stop(t + 0.9);
        });
    }

    playPickup() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
            const o = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            o.type = 'triangle';
            o.frequency.setValueAtTime(freq, t + idx * 0.055);
            g.gain.setValueAtTime(0.18, t + idx * 0.055);
            g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.055 + 0.20);
            o.connect(g).connect(this.out());
            o.start(t + idx * 0.055);
            o.stop(t + idx * 0.055 + 0.21);
        });
    }

    playUi(freq = 540) {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        o.connect(g).connect(this.out());
        o.start(t);
        o.stop(t + 0.1);
    }

    playBowDraw() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(140, t);
        o.frequency.exponentialRampToValueAtTime(360, t + 0.28);
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 640;
        g.gain.setValueAtTime(0.09, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.30);
        o.connect(f).connect(g).connect(this.out());
        o.start(t);
        o.stop(t + 0.31);
    }

    playArrowRelease() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        if (this.sample('arrow', { gain: 0.8 })) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(460, t);
        o.frequency.exponentialRampToValueAtTime(115, t + 0.14);
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        o.connect(g).connect(this.out());
        o.start(t);
        o.stop(t + 0.16);

        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.setValueAtTime(2100, t);
        f.frequency.exponentialRampToValueAtTime(480, t + 0.24);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.28, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        src.connect(f).connect(ng).connect(this.out());
        src.start(t, Math.random() * 0.4, 0.25);
    }

    /**
     * Piercing phoenix/hawk cry when a Sky Firebird dives or drops a magical fireball!
     */
    playBirdScreech() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(1650, t);
        o.frequency.exponentialRampToValueAtTime(2400, t + 0.08);
        o.frequency.exponentialRampToValueAtTime(980, t + 0.34);
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 1750;
        f.Q.value = 3.2;
        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
        o.connect(f).connect(g).connect(this.out());
        o.start(t);
        o.stop(t + 0.38);
    }

    /**
     * Creepy night lightning crack + deep rolling thunderstorm rumble!
     */
    playThunder() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;

        // Sharp sky-splitting electric snap
        const crack = this.ctx.createBufferSource();
        crack.buffer = this.noiseBuf;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(1900, t);
        hp.frequency.exponentialRampToValueAtTime(320, t + 0.25);
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.42, t);
        cg.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        crack.connect(hp).connect(cg).connect(this.out());
        crack.start(t, Math.random() * 0.4, 0.30);

        // Long dark rolling thunder rumble
        const rumble = this.ctx.createBufferSource();
        rumble.buffer = this.noiseBuf;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(240, t + 0.06);
        lp.frequency.exponentialRampToValueAtTime(75, t + 1.55);
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(0.001, t);
        rg.gain.linearRampToValueAtTime(0.48, t + 0.14);
        rg.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
        rumble.connect(lp).connect(rg).connect(this.out());
        rumble.start(t + 0.04, 0, 1.62);
    }

    /**
     * Heavy metallic iron spikes slamming up out of stone trap grates!
     */
    playSpikeErupt() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;

        const clang = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        clang.type = 'sawtooth';
        clang.frequency.setValueAtTime(680, t);
        clang.frequency.exponentialRampToValueAtTime(175, t + 0.16);
        g.gain.setValueAtTime(0.22, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        clang.connect(g).connect(this.out());
        clang.start(t);
        clang.stop(t + 0.19);

        const scrape = this.ctx.createBufferSource();
        scrape.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2600, t);
        bp.frequency.exponentialRampToValueAtTime(900, t + 0.15);
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.24, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        scrape.connect(bp).connect(sg).connect(this.out());
        scrape.start(t, Math.random() * 0.4, 0.18);
    }

    /**
     * Whistling rotating battle-axe throw whoosh!
     */
    playAxeThrow() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;

        for (let i = 0; i < 3; i++) {
            const st = t + i * 0.085;
            const src = this.ctx.createBufferSource();
            src.buffer = this.noiseBuf;
            const bp = this.ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(950 + i * 160, st);
            bp.frequency.exponentialRampToValueAtTime(360, st + 0.08);
            bp.Q.value = 2.4;
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(0.26 - i * 0.05, st);
            g.gain.exponentialRampToValueAtTime(0.001, st + 0.085);
            src.connect(bp).connect(g).connect(this.out());
            src.start(st, Math.random() * 0.4, 0.09);
        }
    }

    /**
     * Vicious snarling wild war-dog bark & lunge growl!
     */
    playDogBark() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const drive = this.createDrive(2.6);
        drive.output.connect(this.out());

        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(240 + Math.random() * 45, t);
        o.frequency.exponentialRampToValueAtTime(420, t + 0.045);
        o.frequency.exponentialRampToValueAtTime(115, t + 0.21);
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 540;
        f.Q.value = 1.9;
        g.gain.setValueAtTime(0.32, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        o.connect(f).connect(g).connect(drive.input);
        o.start(t);
        o.stop(t + 0.24);

        const snarl = this.ctx.createBufferSource();
        snarl.buffer = this.noiseBuf;
        const sf = this.ctx.createBiquadFilter();
        sf.type = 'bandpass';
        sf.frequency.value = 880;
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.22, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
        snarl.connect(sf).connect(sg).connect(drive.input);
        snarl.start(t, Math.random() * 0.3, 0.20);
    }

    /**
     * Razor-sharp high-speed throwing knife / dagger whistle!
     */
    playKnifeThrow() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;

        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(2400, t);
        o.frequency.exponentialRampToValueAtTime(920, t + 0.12);
        g.gain.setValueAtTime(0.16, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        o.connect(g).connect(this.out());
        o.start(t);
        o.stop(t + 0.14);

        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 3200;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.24, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
        src.connect(hp).connect(ng).connect(this.out());
        src.start(t, Math.random() * 0.4, 0.12);
    }

    /**
     * Ominous arcane boss magic incantation horn + crackling charge when a boss summons AoE meteor rain!
     */
    playBossMagicCast() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const drive = this.createDrive(2.4);
        drive.output.connect(this.out());

        // Dark ominous rising brass/synth swell
        for (const [f0, f1, amp] of [[110, 165, 0.30], [165, 247, 0.22], [220, 330, 0.14]]) {
            const o = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            o.type = 'sawtooth';
            o.frequency.setValueAtTime(f0, t);
            o.frequency.exponentialRampToValueAtTime(f1, t + 0.65);
            g.gain.setValueAtTime(0.01, t);
            g.gain.linearRampToValueAtTime(amp, t + 0.22);
            g.gain.exponentialRampToValueAtTime(0.001, t + 0.78);
            o.connect(g).connect(drive.input);
            o.start(t);
            o.stop(t + 0.80);
        }

        // Fiery meteor-summon whoosh
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(420, t);
        bp.frequency.exponentialRampToValueAtTime(1850, t + 0.68);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.32, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
        src.connect(bp).connect(ng).connect(drive.input);
        src.start(t, 0, 0.74);
    }

    /**
     * Heavy fiery meteor crash impact inside a boss magic danger zone!
     */
    playMeteorImpact() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const drive = this.createDrive(2.5);
        drive.output.connect(this.out());

        const sub = this.ctx.createOscillator();
        const sg = this.ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(125, t);
        sub.frequency.exponentialRampToValueAtTime(34, t + 0.28);
        sg.gain.setValueAtTime(0.50, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.30);
        sub.connect(sg).connect(drive.input);
        sub.start(t);
        sub.stop(t + 0.31);

        const blast = this.ctx.createBufferSource();
        blast.buffer = this.noiseBuf;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1100, t);
        lp.frequency.exponentialRampToValueAtTime(220, t + 0.28);
        const bg = this.ctx.createGain();
        bg.gain.setValueAtTime(0.42, t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.30);
        blast.connect(lp).connect(bg).connect(drive.input);
        blast.start(t, Math.random() * 0.4, 0.31);
    }

    /**
     * Defeated wild dog yelp when slain!
     */
    playDogDeath() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(620, t);
        o.frequency.exponentialRampToValueAtTime(190, t + 0.32);
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
        o.connect(g).connect(this.out());
        o.start(t);
        o.stop(t + 0.35);
    }

    /** Something breaks up through the soil: a low rumble, grit sliding, one hard crack. */
    playGraveRise() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const noise = (type, f0, f1, level, dur, delay = 0) => {
            const src = this.ctx.createBufferSource();
            src.buffer = this.noiseBuf;
            const f = this.ctx.createBiquadFilter();
            f.type = type;
            f.frequency.setValueAtTime(f0, t + delay);
            f.frequency.exponentialRampToValueAtTime(f1, t + delay + dur);
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(0.0001, t + delay);
            g.gain.exponentialRampToValueAtTime(level, t + delay + dur * 0.2);
            g.gain.exponentialRampToValueAtTime(0.0008, t + delay + dur);
            src.connect(f).connect(g).connect(this.out());
            src.start(t + delay, Math.random() * 0.5, dur + 0.05);
        };
        noise('lowpass', 240, 70, 0.34, 0.85);          // rumble
        noise('bandpass', 900, 2600, 0.11, 0.7, 0.05);  // grit
        noise('highpass', 2400, 1400, 0.16, 0.07, 0.02); // crack
        const thud = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(92, t);
        thud.frequency.exponentialRampToValueAtTime(38, t + 0.3);
        tg.gain.setValueAtTime(0.3, t);
        tg.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
        thud.connect(tg).connect(this.out());
        thud.start(t);
        thud.stop(t + 0.36);
    }

    /** Someone goes into a ravine: air rushing past, falling in pitch, and nothing at the end of it. */
    playFall() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 2.2;
        f.frequency.setValueAtTime(1500, t);
        f.frequency.exponentialRampToValueAtTime(190, t + 0.95);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.2, t + 0.12);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 1.0);
        src.connect(f).connect(g).connect(this.out());
        src.start(t, Math.random() * 0.5, 1.05);
        const tone = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        tone.type = 'triangle';
        tone.frequency.setValueAtTime(520, t);
        tone.frequency.exponentialRampToValueAtTime(110, t + 0.9);
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.exponentialRampToValueAtTime(0.07, t + 0.08);
        tg.gain.exponentialRampToValueAtTime(0.0008, t + 0.95);
        tone.connect(tg).connect(this.out());
        tone.start(t);
        tone.stop(t + 1.0);
    }

    /** A skeleton coming apart: a dry crack, then loose bones rattling to the ground. */
    playBoneShatter() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const out = this.out();
        // Each bone is a short knock through a narrow, hollow-sounding band.
        const knock = (delay, freq, level, dur) => {
            const src = this.ctx.createBufferSource();
            src.buffer = this.noiseBuf;
            const bp = this.ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = freq;
            bp.Q.value = 9;
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(level, t + delay);
            g.gain.exponentialRampToValueAtTime(0.0006, t + delay + dur);
            src.connect(bp).connect(g).connect(out);
            src.start(t + delay, Math.random() * 0.5, dur + 0.02);
        };
        knock(0, 1500, 0.9, 0.07);
        knock(0.005, 620, 0.7, 0.1);
        for (let i = 0; i < 11; i++) {
            const delay = 0.06 + Math.pow(Math.random(), 0.7) * 0.62;
            knock(delay, 700 + Math.random() * 1900, 0.42 * (1 - delay * 0.9) + 0.06, 0.035 + Math.random() * 0.04);
        }
        const crack = this.ctx.createBufferSource();
        crack.buffer = this.noiseBuf;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 3000;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.2, t);
        cg.gain.exponentialRampToValueAtTime(0.0006, t + 0.05);
        crack.connect(hp).connect(cg).connect(out);
        crack.start(t, Math.random() * 0.5, 0.07);
    }

    /** Death cry of a fallen enemy; silent until a recording is added to the manifest. */
    playDeath() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        this.sample('death', { gain: 0.7, jitter: 0.12 });
    }

    // ---- the slave wagons (caravan.js). Each looks for a recording first, like the rest. ----
    /** One burst of filtered noise at time `t`, its band sliding from `freq` to `to`. */
    noiseHit(t, { type = 'bandpass', freq, to = freq, q = 1, level, attack = 0.003, dur }) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const f = this.ctx.createBiquadFilter();
        f.type = type;
        f.Q.value = q;
        f.frequency.setValueAtTime(freq, t);
        f.frequency.exponentialRampToValueAtTime(to, t + dur);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(level, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        src.connect(f).connect(g).connect(this.out());
        src.start(t, Math.random() * 0.4, dur + 0.03);
    }

    /** One struck note at time `t`, sliding from `freq` to `to`. */
    toneHit(t, { type = 'triangle', freq, to = freq, level, attack = 0.003, dur }) {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        o.frequency.exponentialRampToValueAtTime(to, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(level, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        o.connect(g).connect(this.out());
        o.start(t);
        o.stop(t + dur + 0.03);
    }

    /** Whether an effect can be synthesised now; `key` is tried as a recording first. */
    wantsSynth(key, opts) {
        if (this.muted) return false;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return false;
        return !this.sample(key, opts);
    }

    /** The driver's whip: the cord through the air, then the snap. */
    playWhip() {
        if (!this.wantsSynth('whip', { gain: 0.8 })) return;
        const t = this.ctx.currentTime;
        this.noiseHit(t, { freq: 500, to: 3600, q: 1.6, level: 0.16, attack: 0.07, dur: 0.11 });
        this.noiseHit(t + 0.1, { type: 'highpass', freq: 2600, to: 1400, level: 0.62, attack: 0.001, dur: 0.06 });
        this.toneHit(t + 0.1, { freq: 1500, to: 260, level: 0.2, attack: 0.001, dur: 0.05 });
    }

    /** The wagon taking up the strain: axle wood groaning and the box rumbling over the road. */
    /** A ram's horn: a breath, the low note, and the leap to the fifth held above it. */
    playWarHorn() {
        if (!this.wantsSynth('war_horn', { gain: 0.9 })) return;
        const t = this.ctx.currentTime;
        const out = this.out();
        const drive = this.createDrive(1.5);
        const tone = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        tone.type = 'lowpass';
        tone.Q.value = 2.2;
        // The note opens up as the breath behind it grows.
        tone.frequency.setValueAtTime(380, t);
        tone.frequency.linearRampToValueAtTime(950, t + 0.16);
        tone.frequency.setValueAtTime(760, t + 0.3);
        tone.frequency.linearRampToValueAtTime(1750, t + 0.55);
        tone.frequency.linearRampToValueAtTime(620, t + 1.25);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.26, t + 0.07);
        g.gain.setValueAtTime(0.2, t + 0.27);
        g.gain.linearRampToValueAtTime(0.34, t + 0.46);
        g.gain.setValueAtTime(0.32, t + 0.95);
        g.gain.exponentialRampToValueAtTime(0.0006, t + 1.3);
        drive.output.connect(tone).connect(g).connect(out);
        const wobble = this.ctx.createOscillator();
        const depth = this.ctx.createGain();
        wobble.frequency.value = 5.4;
        depth.gain.setValueAtTime(0, t);
        depth.gain.linearRampToValueAtTime(3.2, t + 0.9);
        wobble.connect(depth);
        for (const [type, detune, level] of [['sawtooth', -7, 0.3], ['sawtooth', 6, 0.3], ['triangle', 0, 0.42]]) {
            const o = this.ctx.createOscillator();
            const l = this.ctx.createGain();
            o.type = type;
            o.detune.value = detune;
            o.frequency.setValueAtTime(151, t);
            o.frequency.linearRampToValueAtTime(165, t + 0.1);
            o.frequency.setValueAtTime(165, t + 0.27);
            o.frequency.exponentialRampToValueAtTime(247, t + 0.35);
            o.frequency.setValueAtTime(247, t + 0.98);
            o.frequency.exponentialRampToValueAtTime(228, t + 1.3);
            depth.connect(o.frequency);
            l.gain.value = level;
            o.connect(l).connect(drive.input);
            o.start(t);
            o.stop(t + 1.34);
        }
        wobble.start(t);
        wobble.stop(t + 1.34);
        this.noiseHit(t, { freq: 700, to: 1500, q: 0.8, level: 0.05, attack: 0.05, dur: 1.1 });
    }

    playWagonCreak() {
        if (!this.wantsSynth('wagon', { gain: 0.6 })) return;
        const t = this.ctx.currentTime;
        this.noiseHit(t, { type: 'lowpass', freq: 190, to: 110, level: 0.34, attack: 0.25, dur: 1.45 });
        for (const [at, freq, dur] of [[0.05, 330, 0.34], [0.52, 270, 0.42], [1.08, 390, 0.22]]) {
            // A dry axle sticks and slips: a rough low buzz heard through the wood.
            const o = this.ctx.createOscillator();
            const f = this.ctx.createBiquadFilter();
            const g = this.ctx.createGain();
            const s = t + at;
            o.type = 'sawtooth';
            o.frequency.setValueAtTime(34 + Math.random() * 12, s);
            o.frequency.linearRampToValueAtTime(58 + Math.random() * 14, s + dur);
            f.type = 'bandpass';
            f.Q.value = 9;
            f.frequency.setValueAtTime(freq, s);
            f.frequency.linearRampToValueAtTime(freq * 1.5, s + dur);
            g.gain.setValueAtTime(0.0001, s);
            g.gain.linearRampToValueAtTime(0.2, s + dur * 0.4);
            g.gain.linearRampToValueAtTime(0.0001, s + dur);
            o.connect(f).connect(g).connect(this.out());
            o.start(s);
            o.stop(s + dur + 0.02);
        }
    }

    /** One bound of a cantering horse: three hooves, close together. */
    playHooves() {
        if (!this.wantsSynth('hooves', { gain: 0.7 })) return;
        const t = this.ctx.currentTime;
        for (const at of [0, 0.085, 0.18]) {
            const f = 430 + Math.random() * 190;
            this.noiseHit(t + at, { freq: f, to: f * 0.7, q: 2.6, level: 0.42, attack: 0.002, dur: 0.065 });
            this.toneHit(t + at, { type: 'sine', freq: 108, to: 52, level: 0.34, attack: 0.002, dur: 0.1 });
        }
    }

    /** The horse taking fright: a snort, with the breath fluttering in it. */
    playHorse() {
        if (!this.wantsSynth('horse', { gain: 0.8 })) return;
        const t = this.ctx.currentTime;
        for (let i = 0; i < 9; i++) this.noiseHit(t + i * 0.052, { freq: 900 - i * 45, q: 1.3, level: 0.3 * (1 - i / 11), attack: 0.012, dur: 0.05 });
        this.noiseHit(t, { type: 'lowpass', freq: 420, to: 200, level: 0.22, attack: 0.03, dur: 0.5 });
    }

    /** A blade on the wagon's lock. `left` is what remains of it, 0-1: the iron rings higher as it starts to give. */
    playLockHit(left = 1) {
        if (!this.wantsSynth('lock', { gain: 0.8, rate: 1.25 - 0.25 * left })) return;
        const t = this.ctx.currentTime;
        const k = (1.3 - 0.3 * left) * (0.97 + Math.random() * 0.06);
        for (const [f, level, dur] of [[940, 0.2, 0.16], [1530, 0.16, 0.12], [2710, 0.1, 0.08]]) {
            this.toneHit(t, { freq: f * k, to: f * k * 0.97, level, attack: 0.001, dur });
        }
        this.noiseHit(t, { type: 'highpass', freq: 3000, level: 0.24, attack: 0.001, dur: 0.04 });
        // the chain shaken by it
        for (let i = 0; i < 4; i++) this.noiseHit(t + 0.05 + Math.random() * 0.2, { freq: 4200 + Math.random() * 1600, q: 11, level: 0.16, attack: 0.001, dur: 0.03 });
    }

    /** A guard's arms close on the hero: cloth and leather, and the breath going out of him. */
    playSeize() {
        if (!this.wantsSynth('seize', { gain: 0.9 })) return;
        const t = this.ctx.currentTime;
        this.noiseHit(t, { type: 'lowpass', freq: 420, to: 120, level: 0.75, attack: 0.004, dur: 0.16 });
        this.noiseHit(t + 0.02, { freq: 1500, to: 700, q: 0.8, level: 0.2, attack: 0.01, dur: 0.14 });
    }

    /** One wrench against the hold; `k` (0-1) is how near it is to giving. */
    playStruggle(k = 0) {
        if (!this.wantsSynth('struggle', { gain: 0.7, rate: 1 + 0.3 * k })) return;
        const t = this.ctx.currentTime;
        this.noiseHit(t, { freq: 620 + 500 * k, to: 1100 + 900 * k, q: 1.1, level: 0.22 + 0.16 * k, attack: 0.008, dur: 0.08 });
        this.noiseHit(t + 0.03, { freq: 3600, q: 9, level: 0.1, attack: 0.001, dur: 0.03 });
    }

    /** The lock gives: iron parts, the door goes back on its hinges and the chain runs to the ground. */
    playDoorBreak() {
        if (!this.wantsSynth('door', { gain: 1 })) return;
        const t = this.ctx.currentTime;
        this.noiseHit(t, { type: 'highpass', freq: 2200, level: 0.5, attack: 0.001, dur: 0.07 });
        for (const [f, level, dur] of [[610, 0.24, 0.5], [985, 0.18, 0.42], [1720, 0.12, 0.3]]) this.toneHit(t, { freq: f, to: f * 0.96, level, attack: 0.001, dur });
        this.noiseHit(t + 0.03, { freq: 900, to: 260, q: 0.9, level: 0.7, attack: 0.002, dur: 0.2 });
        this.toneHit(t + 0.2, { type: 'sine', freq: 120, to: 44, level: 0.6, attack: 0.004, dur: 0.3 });
        this.noiseHit(t + 0.2, { type: 'lowpass', freq: 700, to: 180, level: 0.6, attack: 0.002, dur: 0.22 });
        for (let i = 0; i < 12; i++) this.noiseHit(t + 0.18 + i * 0.045 + Math.random() * 0.02, { freq: 3600 + Math.random() * 2200, q: 10, level: 0.17 * (1 - i / 15), attack: 0.001, dur: 0.035 });
    }

    /** Short rising brass-like figure for a cleared chapter. */
    playFanfare() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx) return;
        const t0 = this.ctx.currentTime + 0.05;
        const notes = [[146.83, 0, 0.32], [220.0, 0.3, 0.32], [293.66, 0.6, 0.34], [369.99, 0.92, 1.5], [220.0, 0.92, 1.5], [146.83, 0.92, 1.5]];
        for (const [freq, at, dur] of notes) {
            for (const detune of [-6, 6]) {
                const o = this.ctx.createOscillator();
                const f = this.ctx.createBiquadFilter();
                const g = this.ctx.createGain();
                o.type = 'sawtooth';
                o.frequency.value = freq;
                o.detune.value = detune;
                f.type = 'lowpass';
                f.frequency.setValueAtTime(500, t0 + at);
                f.frequency.linearRampToValueAtTime(2200, t0 + at + 0.08);
                f.frequency.exponentialRampToValueAtTime(700, t0 + at + dur);
                g.gain.setValueAtTime(0.0001, t0 + at);
                g.gain.linearRampToValueAtTime(0.055, t0 + at + 0.04);
                g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
                o.connect(f).connect(g).connect(this.sfxBus);
                o.start(t0 + at);
                o.stop(t0 + at + dur + 0.05);
            }
        }
    }

    // ---- music ----
    startBgm(mode = 'wilderness') {
        this.bgmMode = mode;
        this.bgmWanted = true;
        this.applyBgm();
    }

    stopBgm() {
        this.bgmWanted = false;
        this.stopSynthBgm();
        const m = this.music;
        if (m) {
            this.music = null;
            const t = this.ctx.currentTime;
            m.gain.gain.cancelScheduledValues(t);
            m.gain.gain.setTargetAtTime(0, t, 0.18);
            m.src.stop(t + 1.0);
        }
    }

    /** Bring what is playing in line with the wanted mode; safe to call at any time. */
    applyBgm() {
        if (!this.ctx || !this.bgmWanted) return;
        const mode = MUSIC_MODES[this.bgmMode] || MUSIC_MODES.wilderness;
        const track = this.tracks.get(mode.track);
        if (!track) {
            // The score has not loaded (or is missing): keep the simple synth line going meanwhile.
            if (this.bgmMode !== 'title' && this.bgmMode !== 'vigil') this.startSynthBgm();
            return;
        }
        this.stopSynthBgm();
        const t = this.ctx.currentTime;
        if (!this.music || this.music.track !== track) {
            const src = this.ctx.createBufferSource();
            src.buffer = track.buffer;
            src.loop = true;
            src.loopStart = track.loopStart;
            src.loopEnd = Math.min(track.loopEnd || track.buffer.duration, track.buffer.duration - 0.01);
            const filter = this.ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = mode.lowpass;
            filter.Q.value = 0.4;
            const gain = this.ctx.createGain();
            gain.gain.value = 0;
            src.playbackRate.value = mode.rate;
            src.connect(filter).connect(gain).connect(this.musicBus);
            src.start(t);
            this.music = { src, filter, gain, track };
        }
        const m = this.music;
        m.src.playbackRate.setTargetAtTime(mode.rate, t, 0.5);
        m.filter.frequency.setTargetAtTime(mode.lowpass, t, 0.4);
        m.gain.gain.cancelScheduledValues(t);
        m.gain.gain.setTargetAtTime(mode.gain, t, 0.5);
    }

    startSynthBgm() {
        if (this.bgmTimer) return;
        const patterns = {
            wilderness: [146.83, 146.83, 174.61, 164.81, 146.83, 130.81, 146.83, 220.00],
            boss:       [110.00, 116.54, 110.00, 130.81, 110.00, 146.83, 138.59, 116.54],
            campfire:   [196.00, 220.00, 246.94, 220.00, 196.00, 174.61, 164.81, 146.83],
            forest:     [110.00, 130.81, 123.47, 110.00, 98.00, 110.00, 146.83, 130.81],
            victory:    [261.63, 329.63, 392.00, 523.25, 392.00, 440.00, 493.88, 523.25],
            triumph:    [261.63, 329.63, 392.00, 523.25, 392.00, 440.00, 493.88, 523.25],
        };
        this.bgmTimer = setInterval(() => {
            if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
            const seq = patterns[this.bgmMode] || patterns.wilderness;
            const freq = seq[this.bgmStep % seq.length];
            this.bgmStep++;
            const t = this.ctx.currentTime;
            const o = this.ctx.createOscillator();
            const f = this.ctx.createBiquadFilter();
            const g = this.ctx.createGain();
            o.type = this.bgmMode === 'boss' ? 'sawtooth' : 'triangle';
            o.frequency.setValueAtTime(freq, t);
            f.type = 'lowpass';
            f.frequency.value = this.bgmMode === 'boss' ? 520 : 420;
            g.gain.setValueAtTime(0.07, t);
            g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
            o.connect(f).connect(g).connect(this.musicBus);
            o.start(t);
            o.stop(t + 0.25);
        }, 260);
    }

    stopSynthBgm() {
        if (this.bgmTimer) {
            clearInterval(this.bgmTimer);
            this.bgmTimer = null;
        }
    }

    // ---- ambience ----
    /** @param {'wind'|'rain'|'fire'|'stream'|'forest'|null} kind looping bed under the fight */
    setAmbience(kind) {
        if (kind === this.ambienceKind) return;
        this.ambienceKind = kind;
        this.applyAmbience();
    }

    applyAmbience() {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        const old = this.ambience;
        if (old) {
            old.gain.gain.setTargetAtTime(0, t, 0.4);
            for (const n of old.sources) n.stop(t + 2.5);
            if (old.timer) clearInterval(old.timer);
            this.ambience = null;
        }
        const kind = this.ambienceKind;
        if (!kind) return;

        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        gain.gain.setTargetAtTime(1, t, 0.8);
        gain.connect(this.ambBus);
        const sources = [];
        const layer = (type, freq, q, level, lfoHz = 0, lfoDepth = 0) => {
            const src = this.ctx.createBufferSource();
            src.buffer = this.noiseBuf;
            src.loop = true;
            src.playbackRate.value = 0.7 + Math.random() * 0.3;
            const f = this.ctx.createBiquadFilter();
            f.type = type;
            f.frequency.value = freq;
            f.Q.value = q;
            const g = this.ctx.createGain();
            g.gain.value = level;
            src.connect(f).connect(g).connect(gain);
            src.start(t, Math.random());
            sources.push(src);
            if (lfoHz > 0) {
                const lfo = this.ctx.createOscillator();
                const depth = this.ctx.createGain();
                lfo.frequency.value = lfoHz;
                depth.gain.value = lfoDepth;
                lfo.connect(depth).connect(g.gain);
                lfo.start(t);
                sources.push(lfo);
            }
        };
        let timer = null;
        if (kind === 'wind') {
            layer('bandpass', 360, 0.7, 0.075, 0.11, 0.045);
            layer('bandpass', 900, 1.4, 0.018, 0.07, 0.014);
        } else if (kind === 'rain') {
            layer('highpass', 2200, 0.5, 0.04);
            layer('bandpass', 520, 0.6, 0.05, 0.09, 0.03);
        } else if (kind === 'stream') {
            layer('bandpass', 1500, 0.9, 0.03, 2.7, 0.008);
            layer('bandpass', 420, 0.7, 0.03, 0.1, 0.018);
        } else if (kind === 'forest') {
            // Air moving in a closed canopy, with now and then an insect, a creaking bough or an owl.
            layer('bandpass', 300, 0.6, 0.05, 0.07, 0.03);
            layer('highpass', 3400, 0.4, 0.007, 0.13, 0.004);
            timer = setInterval(() => {
                if (this.muted || this.ctx.state !== 'running') return;
                const now = this.ctx.currentTime;
                const r = Math.random();
                const tone = (type, f0, f1, level, start, dur) => {
                    const o = this.ctx.createOscillator();
                    const g = this.ctx.createGain();
                    o.type = type;
                    o.frequency.setValueAtTime(f0, now + start);
                    o.frequency.exponentialRampToValueAtTime(f1, now + start + dur);
                    g.gain.setValueAtTime(0.0001, now + start);
                    g.gain.exponentialRampToValueAtTime(level, now + start + dur * 0.3);
                    g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
                    o.connect(g).connect(gain);
                    o.start(now + start);
                    o.stop(now + start + dur + 0.02);
                };
                if (r < 0.07) {
                    const f = 3900 + Math.random() * 900;
                    const n = 3 + Math.floor(Math.random() * 4);
                    for (let i = 0; i < n; i++) tone('sine', f, f * 0.98, 0.012, i * 0.075, 0.04);
                } else if (r < 0.082) {
                    tone('sine', 370, 330, 0.03, 0, 0.42);
                    tone('sine', 350, 300, 0.035, 0.62, 0.7);
                } else if (r < 0.095) {
                    tone('sawtooth', 70 + Math.random() * 30, 52, 0.012, 0, 0.5 + Math.random() * 0.5);
                }
            }, 300);
        } else if (kind === 'fire') {
            layer('bandpass', 700, 0.5, 0.03, 0.6, 0.01);
            layer('bandpass', 320, 0.7, 0.035, 0.09, 0.02);
            // Crackle: sparse bright pops.
            timer = setInterval(() => {
                if (this.muted || this.ctx.state !== 'running' || Math.random() > 0.5) return;
                const now = this.ctx.currentTime;
                const src = this.ctx.createBufferSource();
                src.buffer = this.noiseBuf;
                const hp = this.ctx.createBiquadFilter();
                hp.type = 'highpass';
                hp.frequency.value = 1800 + Math.random() * 2500;
                const g = this.ctx.createGain();
                g.gain.setValueAtTime(0.02 + Math.random() * 0.05, now);
                g.gain.exponentialRampToValueAtTime(0.0005, now + 0.02 + Math.random() * 0.03);
                src.connect(hp).connect(g).connect(gain);
                src.start(now, Math.random());
                src.stop(now + 0.08);
            }, 110);
        }
        this.ambience = { gain, sources, timer };
    }
}
