/**
 * David's instrument: a small lyre with gut strings, made from nothing but the sound of a plucked string
 * (a burst of noise going round a delay line, a little duller each time).
 *
 * It belongs to the opening. The score is for war; this is the village before the war came, and the few
 * notes of it that are left afterwards.
 */

const A3 = 220;
const REACH = 3.6;          // seconds a string is let ring

/** Semitones above A3. */
const N = { E3: -5, F3: -4, G3: -2, A3: 0, B3: 2, C4: 3, D4: 5, E4: 7, F4: 8, G4: 10, A4: 12, B4: 14, C5: 15, D5: 17, E5: 19, G5: 22 };

// Each bar: six beats. First the strings that are only touched, then the tune: [beat, note, loudness].
const bar = (low, tune) => [
    [0, low[0], 0.62], [1, low[1], 0.3], [2, low[2], 0.34], [3, low[1], 0.3], [4, low[2], 0.32], [5, low[1], 0.24],
    ...tune,
];
const AM = [N.A3, N.E4, N.A4];
const G = [N.G3, N.D4, N.G4];
const F = [N.F3, N.C4, N.F4];
const E = [N.E3, N.B3, N.E4];

export const TUNES = {
    /** An easy morning. */
    home: {
        beat: 0.4,
        bars: [
            bar(AM, [[0, N.E5, 0.9], [3, N.D5, 0.7], [4, N.C5, 0.75]]),
            bar(G, [[0, N.B4, 0.8], [2, N.C5, 0.6], [3, N.D5, 0.85]]),
            bar(F, [[0, N.C5, 0.85], [3, N.A4, 0.7], [4, N.B4, 0.6], [5, N.C5, 0.65]]),
            bar(E, [[0, N.B4, 0.85], [3, N.E4, 0.4]]),
            bar(AM, [[0, N.A4, 0.8], [2, N.C5, 0.65], [3, N.E5, 0.9]]),
            bar(G, [[0, N.G5, 0.85], [2, N.E5, 0.65], [3, N.D5, 0.8]]),
            bar(F, [[0, N.C5, 0.85], [2, N.D5, 0.6], [3, N.B4, 0.75]]),
            bar(AM, [[0, N.A4, 0.9]]),
        ],
        loop: true,
    },
    /** What is left of it. */
    ashes: {
        beat: 0.62,
        bars: [
            [[0, N.A3, 0.5], [0, N.E5, 0.75], [3, N.D5, 0.55], [4, N.C5, 0.6]],
            [[0, N.B4, 0.6], [4, N.A4, 0.5]],
        ],
        loop: false,
    },
};

export class Lyre {
    constructor(sound) {
        this.sound = sound;
        this.strings = new Map();      // semitone -> the sound of that string
        this.playing = null;
    }

    /** One string, plucked: worked out once and kept. */
    string(ctx, semitone) {
        const kept = this.strings.get(semitone);
        if (kept) return kept;
        const rate = ctx.sampleRate;
        const freq = A3 * Math.pow(2, semitone / 12);
        const dull = 0.36;                              // how much each round trip is smoothed
        const trip = rate / freq - dull;
        const n = Math.floor(trip);
        const part = trip - n;
        const length = Math.floor(rate * REACH);
        const buffer = ctx.createBuffer(1, length, rate);
        const out = buffer.getChannelData(0);
        const rings = 5.2 - 1.9 * Math.min(1, Math.max(0, (semitone + 5) / 27));       // low strings ring longer
        const keep = Math.pow(0.001, rate / freq / (rate * rings));
        // A fingertip, not a plectrum: the noise it starts from is soft, and plucked a fifth of the way along.
        let soft = 0;
        const burst = new Float32Array(n + 2);
        for (let i = 0; i < n + 2; i++) {
            soft += 0.24 * (Math.random() * 2 - 1 - soft);
            burst[i] = soft * Math.sin(Math.PI * Math.min(1, i / n));
        }
        const pluck = Math.max(1, Math.round(n * 0.2));
        let was = 0;
        let peak = 0;
        let power = 0;
        const start = Math.floor(rate * 0.2);
        for (let i = 0; i < length; i++) {
            let y = i < n + 2 ? burst[i] - (i >= pluck ? burst[i - pluck] * 0.8 : 0) : 0;
            if (i > n + 1) {
                const back = out[i - n] * (1 - part) + out[i - n - 1] * part;
                y += keep * (back * (1 - dull) + was * dull);
                was = back;
            }
            out[i] = y;
            peak = Math.max(peak, Math.abs(y));
            if (i < start) power += y * y;
        }
        // All strings equally loud to the ear, whatever the shape of their first moment.
        const level = Math.min(0.85 / (peak || 1), 0.1 / (Math.sqrt(power / start) || 1));
        const fade = Math.floor(rate * 0.3);
        for (let i = 0; i < length; i++) out[i] *= level * Math.min(1, (length - i) / fade) * Math.min(1, i / 40);
        this.strings.set(semitone, buffer);
        return buffer;
    }

    /** The room it is played in: open air with a few tents about. */
    air(ctx) {
        const rate = ctx.sampleRate;
        const n = Math.floor(rate * 1.5);
        const buffer = ctx.createBuffer(2, n, rate);
        for (let c = 0; c < 2; c++) {
            const d = buffer.getChannelData(c);
            let soft = 0;
            for (let i = 0; i < n; i++) {
                soft += 0.4 * (Math.random() * 2 - 1 - soft);
                d[i] = soft * Math.pow(1 - i / n, 3.2);
            }
        }
        const room = ctx.createConvolver();
        room.buffer = buffer;
        return room;
    }

    /** Play one of the tunes, over whatever this lyre was playing. */
    play(name, level = 0.5) {
        this.stop(0.3);
        const s = this.sound;
        const tune = TUNES[name];
        if (!tune || s.muted || !s.ctx || !s.musicBus) return;
        const { ctx } = s;
        const gain = ctx.createGain();
        gain.gain.value = level;
        const body = ctx.createBiquadFilter();
        body.type = 'peaking';
        body.frequency.value = 260;
        body.Q.value = 0.9;
        body.gain.value = 4;
        const top = ctx.createBiquadFilter();
        top.type = 'lowpass';
        top.frequency.value = 4600;
        const room = this.air(ctx);
        const wet = ctx.createGain();
        wet.gain.value = 0.5;
        gain.connect(body).connect(top).connect(s.musicBus);
        top.connect(room).connect(wet).connect(s.musicBus);
        const now = { gain, wet, sources: new Set(), timer: null, over: false };
        this.playing = now;
        const pass = (from) => {
            if (now.over) return;
            tune.bars.forEach((notes, b) => {
                for (const [beat, semitone, loud] of notes) {
                    const src = ctx.createBufferSource();
                    src.buffer = this.string(ctx, semitone);
                    const g = ctx.createGain();
                    g.gain.value = loud * loud;
                    src.connect(g).connect(gain);
                    // Nobody's fingers are a clock.
                    src.start(from + (b * 6 + beat) * tune.beat + Math.random() * 0.016);
                    now.sources.add(src);
                    src.onended = () => now.sources.delete(src);
                }
            });
            const long = tune.bars.length * 6 * tune.beat;
            if (tune.loop) now.timer = setTimeout(() => pass(from + long), Math.max(0, (from + long - ctx.currentTime - 0.6) * 1000));
        };
        pass(ctx.currentTime + 0.06);
    }

    /** Let the strings die away over `fade` seconds. */
    stop(fade = 0.4) {
        const p = this.playing;
        this.playing = null;
        if (!p) return;
        p.over = true;
        clearTimeout(p.timer);
        const { ctx } = this.sound;
        const t = ctx.currentTime;
        for (const g of [p.gain, p.wet]) {
            g.gain.cancelScheduledValues(t);
            g.gain.setTargetAtTime(0, t, Math.max(0.01, fade / 3));
        }
        for (const src of p.sources) {
            try { src.stop(t + fade + 0.1); } catch { /* it had not begun */ }
        }
        setTimeout(() => { p.gain.disconnect(); p.wet.disconnect(); }, (fade + 2) * 1000);
    }
}
