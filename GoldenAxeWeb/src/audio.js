/**
 * Visceral Web Audio Combat Sound Engine for Golden Axe 3D:
 * - Waveshaper-driven violent sword impacts (sub-bass chest thud, bone/armor crunch,
 *   metallic blade-slice screech, & ringing steel overtones with dynamic pitch jitter)
 * - Sharp sweeping steel sword slashes
 * - Resonant medieval iron shield-block gong & spark deflection
 * - Cataclysmic multi-layered elemental magic roars
 * - Bowstring draw & flaming arrow release SFX
 * - Toggleable dark-fantasy synth BGM
 */
export class SoundEngine {
    constructor() {
        this.ctx = null;
        this.muted = false;
        this.bgmTimer = null;
        this.bgmStep = 0;
        this.bgmMode = 'wilderness';
        this.noiseBuf = null;
        this.driveCurve = null;
    }

    ensureContext() {
        if (!this.ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (AC) {
                this.ctx = new AC();
                // Pre-generate 1.5s white noise buffer for zero-hitch combat SFX
                const len = Math.floor(this.ctx.sampleRate * 1.5);
                this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
                const d = this.noiseBuf.getChannelData(0);
                for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

                // Aggressive soft-clip waveshaper curve for visceral punch & grit
                const samples = 1024;
                this.driveCurve = new Float32Array(samples);
                for (let i = 0; i < samples; i++) {
                    const x = (i * 2) / samples - 1;
                    this.driveCurve[i] = Math.tanh(x * 3.6);
                }
            }
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
    }

    toggleMute() {
        this.muted = !this.muted;
        return this.muted;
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

        src.connect(filt).connect(gain).connect(this.ctx.destination);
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
        blade.connect(bf).connect(bg).connect(this.ctx.destination);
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
        const t = this.ctx.currentTime;
        const jitter = 0.88 + Math.random() * 0.24;
        const drive = this.createDrive(heavy ? 2.4 : 1.7);
        drive.output.connect(this.ctx.destination);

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
        slice.connect(sf).connect(sg).connect(this.ctx.destination);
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
                o.connect(g).connect(this.ctx.destination);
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
            o.connect(g).connect(this.ctx.destination);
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
        spark.connect(hp).connect(sg).connect(this.ctx.destination);
        spark.start(t, Math.random() * 0.5, 0.09);

        // 3. Solid braced wooden/arm thud
        const thud = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(145, t);
        thud.frequency.exponentialRampToValueAtTime(45, t + 0.14);
        tg.gain.setValueAtTime(0.38, t);
        tg.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        thud.connect(tg).connect(this.ctx.destination);
        thud.start(t);
        thud.stop(t + 0.16);
    }

    /**
     * Cataclysmic multi-layered elemental Hero Magic roar!
     */
    playMagic(element = 'volcano') {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const dur = 1.45;
        const drive = this.createDrive(2.2);
        drive.output.connect(this.ctx.destination);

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
            o.connect(g).connect(this.ctx.destination);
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
            o.connect(g).connect(this.ctx.destination);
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
        o.connect(g).connect(this.ctx.destination);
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
        o.connect(f).connect(g).connect(this.ctx.destination);
        o.start(t);
        o.stop(t + 0.31);
    }

    playArrowRelease() {
        if (this.muted) return;
        this.ensureContext();
        if (!this.ctx || !this.noiseBuf) return;
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(460, t);
        o.frequency.exponentialRampToValueAtTime(115, t + 0.14);
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        o.connect(g).connect(this.ctx.destination);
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
        src.connect(f).connect(ng).connect(this.ctx.destination);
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
        o.connect(f).connect(g).connect(this.ctx.destination);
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
        crack.connect(hp).connect(cg).connect(this.ctx.destination);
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
        rumble.connect(lp).connect(rg).connect(this.ctx.destination);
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
        clang.connect(g).connect(this.ctx.destination);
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
        scrape.connect(bp).connect(sg).connect(this.ctx.destination);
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
            src.connect(bp).connect(g).connect(this.ctx.destination);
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
        drive.output.connect(this.ctx.destination);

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
        o.connect(g).connect(this.ctx.destination);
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
        src.connect(hp).connect(ng).connect(this.ctx.destination);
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
        drive.output.connect(this.ctx.destination);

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
        drive.output.connect(this.ctx.destination);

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
        o.connect(g).connect(this.ctx.destination);
        o.start(t);
        o.stop(t + 0.35);
    }

    startBgm(mode = 'wilderness') {
        this.bgmMode = mode;
        if (this.bgmTimer) return;
        const patterns = {
            wilderness: [146.83, 146.83, 174.61, 164.81, 146.83, 130.81, 146.83, 220.00],
            boss:       [110.00, 116.54, 110.00, 130.81, 110.00, 146.83, 138.59, 116.54],
            campfire:   [196.00, 220.00, 246.94, 220.00, 196.00, 174.61, 164.81, 146.83],
            victory:    [261.63, 329.63, 392.00, 523.25, 392.00, 440.00, 493.88, 523.25],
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
            g.gain.setValueAtTime(0.042, t);
            g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
            o.connect(f).connect(g).connect(this.ctx.destination);
            o.start(t);
            o.stop(t + 0.25);
        }, 260);
    }

    stopBgm() {
        if (this.bgmTimer) {
            clearInterval(this.bgmTimer);
            this.bgmTimer = null;
        }
    }
}
