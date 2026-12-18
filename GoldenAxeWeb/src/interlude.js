import * as THREE from 'three';
import { VirtualLight } from './render/lights.js';
import { STAGES, HEROES } from './stages.js';
import { scriptureFor } from './scriptures.js';
import { VigilWarrior, RISE } from './vigilWarrior.js';
import { TOUCH } from './platform.js';

/**
 * The night vigil between chapters.
 *
 * When a chapter is won the screen goes dark and comes up on a camp at night (vigilCamp.js): the
 * warrior kneels in prayer before a small fire with their weapon set in the ground, and a scroll
 * unrolls beside them with a scripture for the fight ahead (scriptures.js). The player may send a
 * different champion into the next chapter, who then takes the place at the fire. At Amen the
 * scroll rolls up, the warrior rises, draws the weapon from the earth and says they are ready
 * (vigilWarrior.js); the next chapter loads.
 */

const $ = (id) => document.getElementById(id);

const VEIL_TIME = 0.7;        // fade to black, in and out
const T_SCROLL = 0.9;         // the rolled scroll appears
const T_OPEN = 1.6;           // it unrolls
const T_WRITE = 3.0;          // the first line is written
const LINE_GAP = 0.62;        // seconds between lines (matches --line-gap in the stylesheet)
const SWAP_TIME = 0.32;       // the camp goes dark this long while one champion gives place to another
const SCROLL_ART = ['scroll-sheet', 'scroll-rod-left', 'scroll-rod-right'].map((n) => `assets/vigil/${n}.webp`);

const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();
const _to = new THREE.Vector3();
const ease = (a, b, t) => THREE.MathUtils.smoothstep(t, a, b);

export class Interlude {
    /** @param {object} game the Game: its world, camera, sound and chapter flow are driven from here */
    constructor(game) {
        this.game = game;
        this.el = {
            root: $('interlude'), kicker: $('vigil-kicker'), scroll: $('vigil-scroll'),
            verse: $('vigil-verse'), ref: $('vigil-ref'), btn: $('btn-vigil'),
            heroes: $('vigil-heroes'), heroNote: $('vigil-hero-note'),
            cry: $('vigil-cry'), crySpeaker: $('vigil-cry-speaker'), cryWords: $('vigil-cry-words'),
        };
        // One button for each champion: whoever is picked kneels at the fire and fights the next chapter.
        this.heroBtns = HEROES.map((hero, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.disabled = true;
            b.setAttribute('role', 'radio');
            b.textContent = hero.name.split(' ')[0];
            b.addEventListener('click', () => this.chooseHero(i));
            this.el.heroes.appendChild(b);
            return b;
        });
        this.group = new THREE.Group();
        this.group.name = 'vigil';
        // A little cool light from the camera's side, so the face turned from the fire is not lost.
        this.fill = new VirtualLight(0x8ea6e8, 0, 9, 1.6);
        this.fill.priority = 2;
        this.group.add(this.fill);

        this.phase = 'idle';      // idle | veil | building | show | rising | leaving
        this.t = 0;               // time in the current phase
        this.night = 0;           // time since the camp came into view
        this.token = 0;
        this.nextStage = 0;
        this.preview = false;
        this.warrior = null;
        this.anchors = null;
        this.beats = new Set();   // what has already happened during the rise
        this.swapSeq = 0;         // counts champion changes, so a slow one cannot land after a later one
        this.swapping = false;
        this.lineCount = 0;
        this.lookAt = new THREE.Vector3();
        this.riseFrom = null;     // where the camera was when the warrior began to rise
        this.steps = { scroll: false, open: false, write: false, ready: false };
        this.guardUntil = 0;
        this.cricketTimer = null;
        this.veilTimer = null;

        this.el.btn.addEventListener('click', () => this.advance());
        // With the button gone, a click anywhere skips the rise, as Enter does.
        game.canvas.addEventListener('pointerdown', () => { if (this.phase === 'rising') this.advance(); });
    }

    get active() {
        return this.phase !== 'idle';
    }

    // =====================================================================
    // Flow
    // =====================================================================
    /**
     * Start the vigil that comes before chapter `nextStageIdx`.
     * @param {boolean} [opts.preview] show the night only: nothing is saved, and it ends at the title screen
     */
    begin(nextStageIdx, { preview = false } = {}) {
        const g = this.game;
        const stage = STAGES[nextStageIdx];
        if (!stage) return;
        this.dispose();
        this.token = ++g.loadSeq;
        this.nextStage = nextStageIdx;
        this.preview = preview;
        this.phase = 'veil';
        this.t = 0;
        this.night = 0;
        this.riseFrom = null;
        this.steps = { scroll: false, open: false, write: false, ready: false };
        g.mode = 'INTERLUDE';
        g.paused = false;
        g.canvas.style.cursor = 'default';
        g.hud.showTitle(false);
        // The chapter just won is won for good, whatever happens to the browser during the night.
        if (!preview) g.writeSave(nextStageIdx);

        const s = scriptureFor(stage.id);
        const el = this.el;
        el.kicker.textContent = `The night before ${stage.title}`;
        el.verse.textContent = '';
        s.lines.forEach((line, i) => {
            const span = document.createElement('span');
            span.className = 'vline';
            span.style.setProperty('--i', String(i));
            span.textContent = line;
            el.verse.appendChild(span);
        });
        el.ref.textContent = s.ref;
        el.ref.style.setProperty('--i', String(s.lines.length));
        this.lineCount = s.lines.length;

        el.btn.disabled = true;
        this.syncHeroes();
        el.scroll.className = 'vscroll';
        el.scroll.dataset.lines = String(s.lines.length);
        el.cry.classList.remove('shown');
        el.root.className = 'interlude';
        void el.root.offsetWidth;            // let the veil fade in rather than appear
        el.root.classList.add('veiled');
    }

    /**
     * Advance the vigil by one frame.
     * @returns {boolean} true when there is a frame to draw
     */
    update(dt) {
        const g = this.game;
        this.t += dt;
        switch (this.phase) {
            case 'veil':
                // The chapter's last moment plays on under the darkening screen.
                if (g.player) {
                    g.player.vel.set(0, 0, 0);
                    g.player.update(dt, g.stageMinX, g.stageMaxX);
                }
                g.world.update(dt, g.camX);
                if (this.t >= VEIL_TIME) {
                    this.phase = 'building';
                    this.build();
                }
                return true;
            case 'show':
                this.night += dt;
                this.runTimeline();
                this.animate(dt);
                return true;
            case 'leaving':
                this.night += dt;
                this.animate(dt);
                if (this.t >= VEIL_TIME) this.finish();
                return true;
            case 'rising':
                this.night += dt;
                try {
                    this.runRise(dt);
                } catch (err) {
                    // Whatever goes wrong with the picture, Amen still leads to the next chapter.
                    console.error('The warrior could not rise:', err);
                    this.leave();
                }
                return true;
            default:
                return false;
        }
    }

    async build() {
        const g = this.game;
        const token = this.token;
        try {
            g.clearGameplay();
            g.selectGroup.visible = false;
            g.world.clear();
            this.anchors = g.world.buildVigil(this.nextStage);
            g.lightPool.prune();
            g.hud.showHud(false);
            g.hud.hideDialog();
            g.heroLight.intensity = 0;
            g.playGroup.add(this.group);
            // The light pool forgets lights that were out of the scene when it was last cleared out: hand it over again.
            this.group.add(this.fill);

            const [f] = await Promise.all([g.buildHeroFighter(g.hero), this.anchors.camp.ready, this.loadScroll()]);
            if (token !== g.loadSeq) return;
            this.setWarrior(f);
            this.placeCamera();
            g.world.update(0, 0);
            await g.pipeline.warmUp(g.scene, g.camera);
            if (token !== g.loadSeq) return;

            g.sound.startBgm('vigil');
            g.sound.setAmbience('fire');
            this.startCrickets();
            this.phase = 'show';
            this.t = 0;
            this.night = 0;
            this.el.root.classList.remove('veiled');
            this.el.root.classList.add('live');
            g.clock.getDelta();
        } catch (err) {
            // A night that cannot be shown must never strand the player between chapters.
            console.error('The vigil could not be shown:', err);
            if (token === g.loadSeq) this.finish();
        }
    }

    /** What happens when, from the moment the camp comes into view. */
    runTimeline() {
        const st = this.steps;
        const el = this.el;
        if (!st.scroll && this.night >= T_SCROLL) {
            st.scroll = true;
            el.scroll.classList.add('shown');
        }
        if (!st.open && this.night >= T_OPEN) {
            st.open = true;
            el.scroll.classList.add('open');
            this.playUnroll();
        }
        if (!st.write && this.night >= T_WRITE) {
            st.write = true;
            el.scroll.classList.add('written');
            this.playChime();
        }
        if (!st.ready && this.night >= this.readyAt()) {
            st.ready = true;
            el.root.classList.add('ready');
            el.btn.disabled = false;
            for (const b of this.heroBtns) b.disabled = false;
            el.btn.focus({ preventScroll: true });
        }
    }

    readyAt() {
        return T_WRITE + this.lineCount * LINE_GAP + 1.0;
    }

    /** Enter, Space or the button. Pressed early it finishes the reading; pressed again it is Amen; once more, and the rise is skipped. */
    advance() {
        const g = this.game;
        if (this.phase === 'rising') {
            if (performance.now() >= this.guardUntil) this.leave();
            return;
        }
        if (this.phase !== 'show' || this.swapping || performance.now() < this.guardUntil) return;
        if (!this.steps.ready) {
            // Too soon to have read it: bring the whole verse up at once and wait for the next press.
            this.el.scroll.classList.add('rushed');
            this.night = Math.max(this.night, this.readyAt());
            this.runTimeline();
            this.guardUntil = performance.now() + 450;
            return;
        }
        g.sound.ensureContext();
        g.sound.playUi(600);
        this.phase = 'rising';
        this.t = 0;
        this.guardUntil = performance.now() + 500;       // a double press on Amen must not skip the rise
        this.beats.clear();
        this.riseFrom = { pos: g.camera.position.clone(), look: this.lookAt.clone() };
        this.warrior.beginRise();
        this.el.btn.disabled = true;
        for (const b of this.heroBtns) b.disabled = true;
        this.el.root.classList.remove('ready');
        this.el.root.classList.add('rising');
        this.el.scroll.classList.add('closing');
        this.el.scroll.classList.remove('open');
        this.playUnroll(0.62);
    }

    /** Amen has been said: the scroll closes, the warrior stands up with the weapon and says they are ready. */
    runRise(dt) {
        const g = this.game;
        const t = this.t;
        const beat = (name, at) => {
            if (t < at || this.beats.has(name)) return false;
            this.beats.add(name);
            return true;
        };
        this.warrior.rise(t, Math.sin(this.night * 1.6));
        this.placeCamera();
        this.anchors.camp.update(dt);
        g.vfx.update(dt, null, null, null);
        g.world.update(dt, 0);

        if (beat('draw', RISE.pull)) {
            const { earth } = this.warrior;
            if (earth) {
                g.vfx.burst(earth, { color: 0x6b5238, count: 16, speed: 1.1, up: 1.9, gravity: 9, size: 0.055, life: 0.6, additive: false, opacity: 0.95 });
                g.vfx.burst(earth, { color: 0xb59a78, count: 7, speed: 0.6, up: 0.8, gravity: 1.2, size: 0.22, life: 0.9, additive: false, opacity: 0.2 });
            }
            this.playDraw();
        }
        if (beat('swing', RISE.cry - 0.3)) g.sound.playSlash(false);
        if (beat('cry', RISE.cry - 0.06)) {
            g.voice.trigger(g.hero, 'ready', { interrupt: true });
            this.el.cry.classList.add('shown');
            this.anchors.camp.stirFire();
            this.playRing();
        }
        if (t >= RISE.end) this.leave();
    }

    /** The screen goes dark; what comes after it is loaded under the dark. */
    leave() {
        this.phase = 'leaving';
        this.t = 0;
        this.el.root.classList.add('veiled');
    }

    /** Keys while the vigil is on screen: Enter or Space to go on, the arrows or 1-4 to change champion. */
    onKey(e) {
        const code = e.code;
        if ((code === 'Enter' || code === 'Space') && !e.repeat) {
            e.preventDefault();
            // With a champion's own button in focus the key picks that champion, as a click would.
            const picked = this.heroBtns.indexOf(e.target);
            if (picked >= 0) this.chooseHero(picked);
            else this.advance();
        } else if ((code === 'ArrowLeft' || code === 'ArrowRight') && !e.repeat) {
            this.chooseHero(this.game.heroIdx + (code === 'ArrowLeft' ? -1 : 1));
        } else if (/^Digit[1-9]$/.test(code) && Number(code.slice(5)) <= HEROES.length) {
            this.chooseHero(Number(code.slice(5)) - 1);
        }
    }

    /**
     * Send a different champion into the next chapter. They take the place at the fire, and the
     * saved game follows them. Open once the verse has been read.
     */
    async chooseHero(idx) {
        const g = this.game;
        idx = ((idx % HEROES.length) + HEROES.length) % HEROES.length;
        if (this.phase !== 'show' || !this.steps.ready || idx === g.heroIdx) return;
        const swap = ++this.swapSeq;
        const token = this.token;
        g.sound.ensureContext();
        g.sound.playUi(480 + idx * 90);
        g.selectHero(idx, false);
        if (!this.preview) g.writeSave(this.nextStage);
        this.syncHeroes();
        // Enter should now mean Amen again, not a second press of the champion's button.
        this.el.btn.focus({ preventScroll: true });

        // The camp goes dark for a moment, and comes back with the new champion kneeling.
        this.swapping = true;
        this.el.root.classList.add('swapping');
        try {
            const [f] = await Promise.all([
                g.buildHeroFighter(g.hero),
                new Promise((r) => setTimeout(r, SWAP_TIME * 1000)),
            ]);
            if (swap !== this.swapSeq || token !== g.loadSeq) return;      // picked again, or the vigil is over
            this.setWarrior(f);
            this.placeCamera();
            await g.pipeline.warmUp(g.scene, g.camera);
        } catch (err) {
            // The champion is changed all the same; only the picture at the fire is out of date.
            console.error('The new champion could not be shown at the fire:', err);
        } finally {
            if (swap === this.swapSeq) {
                this.swapping = false;
                this.el.root.classList.remove('swapping');
                g.clock.getDelta();
            }
        }
    }

    /** Mark the champion who will fight next, and say who they are. */
    syncHeroes() {
        const now = this.game.heroIdx;
        this.heroBtns.forEach((b, i) => b.setAttribute('aria-checked', String(i === now)));
        this.el.heroNote.textContent = HEROES[now].title;
        this.el.crySpeaker.textContent = HEROES[now].name.split(' ')[0];
        this.el.cryWords.textContent = this.game.voice.preload(HEROES[now].id, 'ready') || 'Ready!';
    }

    /** The scroll is drawn from pictures: have them ready before it opens, or go on with a plain one. */
    loadScroll() {
        this.scrollArt ||= Promise.all([
            ...SCROLL_ART.map((src) => Object.assign(new Image(), { src }).decode()),
            document.fonts ? document.fonts.load('italic 24px "IM Fell English"').catch(() => {}) : null,
        ]).then(() => true, () => false);
        return this.scrollArt.then((ok) => this.el.root.classList.toggle('plain', !ok));
    }

    finish() {
        const g = this.game;
        const next = this.nextStage;
        const preview = this.preview;
        // The dark stays up until the next screen has covered it.
        this.dispose(true);
        if (preview) g.enterTitle();
        else g.loadStage(next, {});
    }

    /** Something else is taking the screen (a chapter load, the title): drop the vigil if one is running. */
    cancel() {
        if (this.active) this.dispose();
    }

    /**
     * Take the vigil off the stage and the screen. Safe to call at any time.
     * @param {boolean} [holdVeil] leave the screen dark for a moment, for whatever is shown next to fade in over
     */
    dispose(holdVeil = false) {
        this.stopCrickets();
        clearTimeout(this.veilTimer);
        if (this.warrior) this.group.remove(this.warrior.root);
        this.warrior = null;
        this.beats.clear();
        this.swapSeq++;
        this.swapping = false;
        this.fill.intensity = 0;
        if (this.group.parent) this.group.parent.remove(this.group);
        this.el.btn.disabled = true;
        for (const b of this.heroBtns) b.disabled = true;
        this.el.cry.classList.remove('shown');
        const root = this.el.root;
        if (holdVeil && this.phase !== 'idle') {
            root.className = 'interlude veiled';
            this.veilTimer = setTimeout(() => { root.className = 'interlude hidden'; }, 650);
        } else {
            root.className = 'interlude hidden';
        }
        this.phase = 'idle';
    }

    // =====================================================================
    // The warrior
    // =====================================================================
    /** Put `f` at the fire in place of whoever knelt there. */
    setWarrior(f) {
        if (this.warrior) this.group.remove(this.warrior.root);
        this.group.add(f.root);
        this.warrior = new VigilWarrior(f, this.anchors, this.game.world.heightFn);
    }

    // =====================================================================
    // Camera and light
    // =====================================================================
    placeCamera() {
        const g = this.game;
        const cam = g.camera;
        const { kneel, fire } = this.anchors;
        // With room to spare the scroll opens beside the warrior; on a narrow screen it opens above.
        const wide = cam.aspect > 1.25 && (window.innerWidth > 820 || (TOUCH && window.innerHeight <= 520));   // as in style.css
        const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
        const t = this.night;
        const push = 1 - Math.exp(-t / 16);                              // a slow move in that never quite stops
        let dist = 6.3 - 0.8 * push;
        let cx;
        let lookY;
        if (wide) {
            cx = kneel.x + 0.5 * tanHalf * dist * cam.aspect;            // the warrior a quarter of the way across
            lookY = 1.32 + 0.055 * (dist + 0.6);                         // and low in the frame, under the moon
        } else {
            dist = Math.max(dist, 2.1 / (tanHalf * cam.aspect));         // far enough back to hold warrior and fire
            cx = (kneel.x + fire.x) / 2;
            lookY = 1.3 + 0.2 * tanHalf * dist;                          // the camp sits in the lower part of the frame
        }
        _pos.set(cx + Math.sin(t * 0.19) * 0.07, 1.32 + Math.sin(t * 0.15) * 0.03, kneel.z + dist);
        _look.set(cx, lookY, kneel.z - 0.6);
        let risen = 0;
        if (this.riseFrom && (this.phase === 'rising' || this.phase === 'leaving')) {
            // As they rise the camera comes round in front of them, low down, and looks up.
            const r = this.phase === 'rising' ? this.t : RISE.end + this.t;
            risen = ease(0.05, RISE.cry - 0.1, r);
            // From the knees to the point of the blade, clear of the cinema bars.
            const low = 0.42 * this.warrior.unit;
            const high = this.warrior.bladeTop + 0.16;
            const creep = 1 - 0.03 * Math.max(0, r - RISE.cry);          // still drawing nearer while the blade is up
            const far = Math.max((high - low) / 2 / (tanHalf * 0.74), 1.15 / (tanHalf * cam.aspect)) * creep;
            const eye = 0.62;
            _to.set(kneel.x + 0.1 + 0.47 * far, eye, kneel.z + 0.88 * far);
            _pos.lerpVectors(this.riseFrom.pos, _to, risen);
            _to.set(kneel.x + 0.1, (high + low) / 2 - 0.1, kneel.z);
            _look.lerpVectors(this.riseFrom.look, _to, risen);
        }
        cam.position.copy(_pos);
        cam.lookAt(_look);
        cam.updateMatrixWorld();
        this.lookAt.copy(_look);
        g.lightFocus.set(kneel.x + 0.5, 1.0, kneel.z);
        g.heroLight.intensity = 0;
        // Kneeling, it only lifts the shadows. Standing, it hangs where the raised blade throws it back to the camera.
        this.fill.position.set(kneel.x - 0.4 - 0.9 * risen, 1.7 + 1.5 * risen, kneel.z + 3.4 - 0.5 * risen);
        this.fill.intensity = 13 + 15 * risen;
    }

    animate(dt) {
        if (this.phase === 'leaving' && this.riseFrom) this.warrior.rise(RISE.end + this.t, Math.sin(this.night * 1.6));
        else this.warrior.kneel(Math.sin(this.night * 1.05));
        this.placeCamera();
        this.anchors.camp.update(dt);
        this.game.vfx.update(dt, null, null, null);
        this.game.world.update(dt, 0);
    }

    // =====================================================================
    // Sound
    // =====================================================================
    /** Dry parchment unrolling (or, faster, rolling up), and the rods coming to rest. */
    playUnroll(span = 1) {
        const s = this.game.sound;
        if (s.muted) return;
        s.ensureContext();
        const ctx = s.ctx;
        if (!ctx) return;
        const t = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = s.noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 0.7;
        bp.frequency.setValueAtTime(800, t);
        bp.frequency.exponentialRampToValueAtTime(3000, t + 1.2 * span);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.085, t + 0.3 * span);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.45 * span);
        src.connect(bp).connect(gain).connect(s.sfxBus);
        src.start(t);
        src.stop(t + 1.48 * span);
        for (const at of [1.3 * span, 1.3 * span + 0.1]) {
            const o = ctx.createOscillator();
            const knock = ctx.createGain();
            o.type = 'triangle';
            o.frequency.setValueAtTime(170, t + at);
            o.frequency.exponentialRampToValueAtTime(92, t + at + 0.1);
            knock.gain.setValueAtTime(0.09, t + at);
            knock.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.14);
            o.connect(knock).connect(s.sfxBus);
            o.start(t + at);
            o.stop(t + at + 0.16);
        }
    }

    /** A few soft, rising bell notes as the words appear. */
    playChime() {
        const s = this.game.sound;
        if (s.muted) return;
        s.ensureContext();
        const ctx = s.ctx;
        if (!ctx) return;
        const t = ctx.currentTime + 0.05;
        [293.66, 440.0, 587.33, 739.99].forEach((freq, i) => {
            const at = t + i * 0.2;
            for (const [mult, level] of [[1, 0.045], [2.01, 0.012]]) {
                const o = ctx.createOscillator();
                const bell = ctx.createGain();
                o.type = 'sine';
                o.frequency.value = freq * mult;
                bell.gain.setValueAtTime(0.0001, at);
                bell.gain.exponentialRampToValueAtTime(level, at + 0.04);
                bell.gain.exponentialRampToValueAtTime(0.0001, at + 2.6);
                o.connect(bell).connect(s.sfxBus);
                o.start(at);
                o.stop(at + 2.7);
            }
        });
    }

    /** The weapon coming out of the ground: grit against steel, rising as it comes free. */
    playDraw() {
        const s = this.game.sound;
        if (s.muted) return;
        s.ensureContext();
        const ctx = s.ctx;
        if (!ctx || !s.noiseBuf) return;
        const t = ctx.currentTime;
        for (const [from, to, q, level, len] of [[320, 900, 0.8, 0.2, 0.34], [2600, 6800, 5, 0.1, 0.55]]) {
            const src = ctx.createBufferSource();
            src.buffer = s.noiseBuf;
            const band = ctx.createBiquadFilter();
            band.type = 'bandpass';
            band.Q.value = q;
            band.frequency.setValueAtTime(from, t);
            band.frequency.exponentialRampToValueAtTime(to, t + len);
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(level, t + 0.05);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
            src.connect(band).connect(gain).connect(s.sfxBus);
            src.start(t, Math.random() * 0.4);
            src.stop(t + len + 0.02);
        }
    }

    /** Steel singing as the blade stops against the sky. */
    playRing() {
        const s = this.game.sound;
        if (s.muted) return;
        s.ensureContext();
        const ctx = s.ctx;
        if (!ctx) return;
        const t = ctx.currentTime;
        for (const [freq, level, len] of [[1870, 0.028, 1.5], [2960, 0.02, 1.2], [4410, 0.012, 0.8], [5530, 0.007, 0.5]]) {
            const o = ctx.createOscillator();
            const gain = ctx.createGain();
            o.type = 'sine';
            o.frequency.value = freq;
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(level, t + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
            o.connect(gain).connect(s.sfxBus);
            o.start(t);
            o.stop(t + len + 0.02);
        }
    }

    /** Crickets somewhere out in the dark, under the crackle of the fire. */
    startCrickets() {
        this.stopCrickets();
        const s = this.game.sound;
        this.cricketTimer = setInterval(() => {
            const ctx = s.ctx;
            if (s.muted || !ctx || ctx.state !== 'running' || document.hidden || Math.random() > 0.34) return;
            const now = ctx.currentTime;
            const pitch = 4000 + Math.random() * 600;
            const chirps = 3 + Math.floor(Math.random() * 3);
            for (let i = 0; i < chirps; i++) {
                const o = ctx.createOscillator();
                const chirp = ctx.createGain();
                o.type = 'sine';
                o.frequency.value = pitch;
                chirp.gain.setValueAtTime(0.0001, now + i * 0.07);
                chirp.gain.exponentialRampToValueAtTime(0.009, now + i * 0.07 + 0.012);
                chirp.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.07 + 0.04);
                o.connect(chirp).connect(s.ambBus);
                o.start(now + i * 0.07);
                o.stop(now + i * 0.07 + 0.05);
            }
        }, 330);
    }

    stopCrickets() {
        if (this.cricketTimer) clearInterval(this.cricketTimer);
        this.cricketTimer = null;
    }
}
