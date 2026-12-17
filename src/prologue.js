import * as THREE from 'three';
import { HEROES, ENEMY_ARCHETYPES } from './stages.js';
import { Fighter3D, loadCachedModel } from './fighter.js';
import { VirtualLight } from './render/lights.js';
import { ATMOSPHERE } from './render/pipeline.js';
import { makeFlame } from './fireFx.js';
import { Horse, Rider, preloadCavalry } from './cavalry.js';
import { SlaveCaravan } from './caravan.js';
import { JAR } from './village.js';
import { Lyre } from './lyre.js';
import { Lesson } from './lesson.js';
import { TOLD, CALLS } from './prologueWords.js';
import { Cartoon, drawnShots, filmName } from './cartoon.js';
import {
    Body, ease, preloadFolk, teachStroll, person, FOLK_MODELS, crown, planted, inHand, inBothHands,
    wind, jarOnHead, sit, talk, grind, stir, hangOut, shoulderLoad, shoulderSword, toChest, bound, atBars, reachOut,
    coverHead, driveOn, spearAtSide, bowed, handToEyes, facesInHands, handToMouth, kneelInAshes, onOneKnee, leanOnWeapon,
    weaponUp, weaponDown, clap, swordHeldUp, pullAlong,
    toySword, spear, ladle, millPeg, grainSack, waterJar,
} from './folk.js';

/**
 * The opening: what the whole game is about, shown before the title screen.
 *
 * Ziklag on a quiet morning. Riders of the Horde come over the hills, burn the tents and drive the people
 * off in their wagon. On the third day David and his men come home to ashes. They weep; then he calls out
 * four of them by name and tells them they will bring back all that was lost. A short practice follows among
 * the ruins (see lesson.js), and then the title screen, where the player chooses a champion.
 *
 * The story is told through one small thing: the wooden sword of a child, which is left lying in the dust
 * when he is taken, and is what David finds.
 *
 * It is a film of `shots` (see film()), one after another, each with a length, a setting, what happens in
 * it and where the camera is. It can be left at any moment, and whatever goes wrong with it, the game goes
 * on to the title screen. Where there is a drawn film of the same story (see cartoon.js), that is shown instead,
 * with the same words; the practice is always the real game.
 */

const $ = (id) => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const { clamp, lerp } = THREE.MathUtils;
const { PI, sin, cos, abs, min, max, hypot, atan2 } = Math;
const wrap = (a) => atan2(sin(a), cos(a));
const rnd = (a, b) => a + Math.random() * (b - a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Where the wooden sword lies, and which way it points; and where David kneels to it, and the way he faces. */
const SWORD = { x: 4.2, z: -1.1, yaw: 1.3 };
const DAVID = { x: 4.88, z: -1.57, yaw: -0.72 };
const VOICES = 'assets/voices/v2/';
const BOX_FLOOR = 0.82;          // of the wagon
const HEADROOM = 1.8;
const VILLAGERS = ['mother', 'drawer', 'bearer', 'grandmother', 'grinder', 'washer', 'farmer', 'elder', 'youth', 'girl', 'boy'];
const MEN = ['spearman', 'warrior', 'slinger'];
const RIDERS = 6;

// ---------------------------------------------------------------------------
/** Somebody in the opening: where they stand, the way they are going, and how they hold themselves. */
class Actor {
    constructor(film, name, f) {
        this.film = film;
        this.name = name;
        this.f = f;
        this.body = new Body(f);
        this.x = 0;
        this.z = 0;
        this.yaw = 0;
        this.want = 0;              // the way they are turning to face
        this.turn = 6;              // ...and how briskly
        this.way = null;            // the places still to go to
        this.v = 0;
        this.seat = null;           // carried: () => where, in the world
        this.rest = 'PoseVanguard';
        this.shown = false;
        this.tick = null;
        f.root.visible = false;
        film.group.add(f.root);
    }

    /** Be here, standing easy, with empty hands. */
    put(x, z, yaw = 0) {
        Object.assign(this, { x, z, yaw, want: yaw, way: null, v: 0, seat: null, shown: true, tick: null, turn: 6 });
        this.still();
        this.f.root.visible = true;
        if (this.f.contactShadow) this.f.contactShadow.visible = true;
        this.f.playAnim(this.rest, true, 1, 0);
        this.stand();
        return this;
    }

    /** Let go of every pose and of whatever was held. */
    still() {
        const b = this.body;
        b.layers = [];
        b.holding = [];
        b.weapon = null;
        b.gaze.at = null;
        b.gaze.k = 0;
        if (b.cape) b.cape.lean = null;         // it does not swing over from where they were
        return this;
    }

    hide() {
        this.shown = false;
        this.f.root.visible = false;
        return this;
    }

    /** Take up a pose at once (the shot begins with it). */
    pose(fn, { channel = 'body', down = false } = {}) {
        this.body.hold(channel, fn, { fade: 0, down });
        return this;
    }

    /**
     * Go by these places. `started`: already under way when the shot begins.
     * @param {number[][]} way
     */
    go(way, { gait = 'Stroll', speed = 1.1, face = null, then = null, started = false, easy = 3 } = {}) {
        this.way = way.map(([x, z]) => ({ x, z }));
        Object.assign(this, { gait, speed, face, then, easy });
        if (started) {
            this.v = speed;
            this.yaw = this.want = atan2(this.way[0].x - this.x, this.way[0].z - this.z);
            this.body.go(gait, speed, 0);
            this.f.mixer.update(Math.random() * 2);
            this.stand();
        }
        return this;
    }

    update(dt) {
        if (!this.shown) return;
        if (this.tick) this.tick(dt, this);
        if (this.way) this.walk(dt);
        this.yaw += wrap(this.want - this.yaw) * (1 - Math.exp(-this.turn * dt));
        this.stand();
        this.body.update(dt);
    }

    walk(dt) {
        const to = this.way[0];
        const dx = to.x - this.x;
        const dz = to.z - this.z;
        const d = hypot(dx, dz);
        let left = d;
        for (let i = 1; i < this.way.length; i++) left += hypot(this.way[i].x - this.way[i - 1].x, this.way[i].z - this.way[i - 1].z);
        const pace = min(this.speed, Math.sqrt(2 * this.easy * left) + 0.1);
        this.v += clamp(pace - this.v, -8 * dt, this.easy * dt);
        const step = this.v * dt;
        if (d <= max(step, this.way.length > 1 ? 0.3 : 0.03)) {
            this.way.shift();
            if (!this.way.length) {
                this.way = null;
                this.v = 0;
                this.f.playAnim(this.rest, true, 1, 0.35);
                if (this.face !== null) this.want = this.face;
                const { then } = this;
                this.then = null;
                if (then) then(this);
            }
            return;
        }
        this.x += (dx / d) * step;
        this.z += (dz / d) * step;
        this.want = atan2(dx, dz);
        this.body.go(this.gait, max(this.v, 0.25));
    }

    /** Set the body down where they are. */
    stand() {
        const { f } = this;
        if (this.seat) {
            const s = this.seat();
            f.root.position.set(s.x, s.y, s.z);
            this.x = s.x;
            this.z = s.z;
        } else {
            f.root.position.set(this.x, this.film.ground(this.x, this.z), this.z);
        }
        f.pos.copy(f.root.position);
        f.currentYaw = this.yaw;
        f.root.rotation.y = this.yaw;
        f.vel.set(sin(this.yaw) * this.v, 0, cos(this.yaw) * this.v);
    }

    /** Something in their hands, as long as this shot lasts. */
    carry(hold) {
        this.body.holding.push(hold);
        return this;
    }

    get head() {
        return (this.body.b.head || this.f.root).getWorldPosition(V());
    }
}

// ---------------------------------------------------------------------------
/** A rider of the Horde with a torch, anywhere in the country. */
class Torch {
    constructor(film, f, gltf) {
        this.film = film;
        this.f = f;
        this.horse = new Horse(gltf);
        this.horse.free = true;
        this.r = new Rider(f, this.horse);
        this.way = null;
        this.speed = 9;
        this.raise = 1;
        this.slack = 14;             // how hard he reins in
        this.shown = false;
        this.horse.root.visible = this.horse.reins.visible = f.root.visible = false;
        film.group.add(this.horse.root, this.horse.reins, f.root);
    }

    put(x, z, yaw, v = 0) {
        const h = this.horse;
        h.pos.set(x, this.film.ground(x, z), z);
        h.yaw = yaw;
        h.v = v;
        h.rearing = 0;
        h.name = '';
        h.mixer.stopAllAction();
        h.play(v > 7.4 ? 'Gallop' : v > 2.7 ? 'Trot' : 'Idle', 0);
        h.action.time = Math.random() * h.action.getClip().duration;
        this.way = null;
        this.raise = this.r.raise = 1;
        this.slack = 14;
        this.shown = true;
        this.horse.root.visible = this.horse.reins.visible = this.f.root.visible = true;
        this.update(0);
        return this;
    }

    hide() {
        this.shown = false;
        this.horse.root.visible = this.horse.reins.visible = this.f.root.visible = false;
        return this;
    }

    go(way, speed = 9) {
        this.way = way.map(([x, z]) => ({ x, z }));
        this.speed = speed;
        return this;
    }

    update(dt) {
        if (!this.shown) return;
        const { horse: h, film } = this;
        if (this.way) {
            const to = this.way[0];
            const dx = to.x - h.pos.x;
            const dz = to.z - h.pos.z;
            const d = hypot(dx, dz);
            if (d < (this.way.length > 1 ? 2.4 : 0.8)) {
                this.way.shift();
                if (!this.way.length) this.way = null;
            } else h.steer(dt, atan2(dx, dz), 2.8);
        }
        h.haste(dt, this.way ? this.speed : 0, 11, this.slack);
        if (h.update(dt)) film.hoof(h);
        const s = sin(h.yaw) * 1.1;
        const c = cos(h.yaw) * 1.1;
        h.pos.y = film.ground(h.pos.x, h.pos.z);
        h.root.rotation.x = atan2(film.ground(h.pos.x - s, h.pos.z - c) - film.ground(h.pos.x + s, h.pos.z + c), 2.2);
        this.f.update(dt, -1e9, 1e9);
        this.r.raise += (this.raise - this.r.raise) * min(1, dt * 6);
        this.r.hurry += (min(1, h.v / 8) - this.r.hurry) * min(1, dt * 4);
        this.r.seat();
        h.drawReins(this.f.leftFingerBone || this.f.kickBones.lefthand);
    }

    /** The head of the torch. */
    flame(out = V()) {
        return this.r.maceHead ? this.r.maceHead.getWorldPosition(out) : out.copy(this.horse.pos).setY(2.6);
    }

    dispose() {
        this.f.mount = null;
        this.horse.dispose();
        this.f.root.removeFromParent();
    }
}

// ---------------------------------------------------------------------------
export class Prologue {
    /** @param {object} game the Game3D this belongs to */
    constructor(game) {
        this.game = game;
        this.el = {
            root: $('prologue'), caption: $('prologue-caption'), who: $('prologue-who'), line: $('prologue-line'),
            card: $('prologue-card'), cardName: $('prologue-card-name'), cardTitle: $('prologue-card-title'),
            skip: $('btn-prologue-skip'), told: $('prologue-told'), by: $('prologue-by'),
        };
        this.group = new THREE.Group();
        this.group.name = 'prologue';
        // The torch that fires David's tent, and a low light that says the rest of the village is burning.
        this.torchLight = new VirtualLight(0xff8a34, 0, 11, 1.7);
        this.torchLight.priority = 4;
        this.blaze = new VirtualLight(0xff6a20, 0, 26, 1.5);
        this.blaze.priority = 3;
        this.group.add(this.torchLight, this.blaze);

        this.phase = 'idle';         // idle | loading | gate | film | dark | lesson | leaving
        this.skipped = false;
        this.speaking = false;       // somebody is, at the moment (see makeRoom)
        this.token = 0;
        this.t = 0;                  // seconds into the shot
        this.clock = 0;              // seconds of village life
        this.flags = new Set();
        this.cast = {};
        this.torches = [];
        this.props = {};
        this.sounds = [];
        this.cam = { pos: V(), look: V(), fov: 40, focus: 10, range: 40, blur: 0.6, sway: 1 };
        this.shakeT = 0;
        this.shakeMag = 0;
        this.lyre = new Lyre(game.sound);
        this.lesson = new Lesson(this);

        const query = new URLSearchParams(window.location.search);
        /** Whether there is to be an opening at all: ?intro=0 goes straight to the title screen. */
        this.due = Boolean(this.el.root) && query.get('intro') !== '0' && !query.has('vigil') && !query.has('ending');
        this.filmName = filmName(query);
        this.drawn = null;           // the drawn film, while it is the one being shown
        if (!this.el.root) return;
        this.el.skip.addEventListener('click', (e) => { e.stopPropagation(); this.skip(); });
        this.el.root.addEventListener('pointerdown', (e) => { if (e.target !== this.el.skip && !this.el.skip.contains(e.target)) this.open(); });
        if (this.due) this.el.root.className = 'prologue loading';      // the way out is there from the first moment
    }

    get active() {
        return this.phase !== 'idle';
    }

    // =====================================================================
    // Flow
    // =====================================================================
    /**
     * Make the opening ready and bring up its first picture. Called once, behind the loading bar.
     * @param {(share: number) => void} [progress]
     * @returns {Promise<boolean>} false when there is to be no opening, and the title screen should come up
     */
    async begin(progress = () => {}) {
        if (!this.due || this.skipped) {
            this.clear();
            return false;
        }
        const g = this.game;
        const token = this.token = ++g.loadSeq;
        const stop = () => this.skipped || token !== g.loadSeq;
        this.phase = 'loading';
        g.mode = 'PROLOGUE';
        try {
            if (this.filmName) await this.unroll(progress, stop);
            if (!this.drawn && !stop()) {
                await this.load(progress, stop);
                if (!stop()) await this.buildHome(progress, stop);
            }
            if (stop()) {
                this.dispose();
                return false;
            }
            this.phase = 'gate';
            this.script = this.drawn ? drawnShots(this) : this.film();
            this.playShot(0);
            this.el.root.className = 'prologue gate';
            this.el.by.classList.add('shown');
            g.clock.getDelta();
            return true;
        } catch (err) {
            // A story that cannot be told must never keep anybody from the game.
            console.error('The opening could not be shown:', err);
            this.dispose();
            return false;
        }
    }

    /** The first key or click: the browser lets there be sound from here on, and the film begins. */
    open() {
        if (this.phase !== 'gate') return;
        const g = this.game;
        g.sound.ensureContext();
        g.sound.setAmbience('wind');
        this.phase = 'film';
        this.el.root.className = 'prologue live';
        this.lyre.play('home', 0.95);
        if (this.drawn) this.drawn.start();
        this.playShot(1);
    }

    /** The way out, at any moment: straight to the title screen. */
    skip() {
        if (this.phase === 'leaving') return;
        this.skipped = true;
        if (this.phase === 'idle' || this.phase === 'loading') {
            // Still loading: whatever is under way stops at the next step, and the title comes up.
            this.el.root.className = 'prologue hidden';
            return;
        }
        this.game.sound.ensureContext();
        this.game.sound.playUi(520);
        this.finish();
    }

    /** It has been told, or left: the dark comes down, and the title screen is there when it lifts. */
    async finish() {
        if (!this.active || this.phase === 'leaving') return;
        const g = this.game;
        const was = this.phase;
        this.phase = 'leaving';
        if (was === 'dark') this.village = null;        // between two places: there is nothing to draw
        this.hush();
        this.caption('');
        this.el.root.className = `prologue dark${was === 'lesson' ? '' : ' live'}`;
        await wait(420);
        try {
            await g.enterTitle();
        } finally {
            this.clear();
            g.clock.getDelta();
        }
    }

    /** Something else has taken the screen (the title, a chapter): let go of everything. */
    cancel() {
        if (this.phase === 'idle') return;
        const leaving = this.phase === 'leaving';
        this.dispose(!leaving);      // on the way out the dark stays until the title is ready behind it
    }

    dispose(lift = true) {
        const g = this.game;
        this.hush();
        this.rollUp();
        this.lesson.dispose();
        clearTimeout(this.captionTimer);
        if (this.wagon) this.wagon.dispose();
        this.wagon = null;
        for (const who of Object.keys(this.cast)) this.leave(who);
        this.sendAway();
        this.giveBackGround();
        for (const p of Object.values(this.props)) {
            p.removeFromParent();
            p.userData.dispose?.();
        }
        // The script knows everybody by name: as long as it is kept, so are they.
        this.cast = {};
        this.props = {};
        this.village = this.script = this.shot = this.torchOf = this.onShoulder = this.falls = this.thrown = this.kept = null;
        this.torchLight.intensity = this.blaze.intensity = 0;
        this.group.removeFromParent();
        if (this.look0) Object.assign(g.pipeline.look, this.look0);
        this.look0 = null;
        g.camera.fov = 40;
        g.camera.updateProjectionMatrix();
        this.phase = 'idle';
        if (lift) this.clear();
    }

    /** Nothing of the opening left on the screen. */
    clear() {
        if (!this.el.root) return;
        this.el.root.className = 'prologue hidden';
        this.el.caption.classList.remove('shown');
        this.el.card.classList.remove('shown');
        this.el.told.classList.remove('shown');
        this.el.by.classList.remove('shown');
    }

    /** Every sound of its own, silenced. */
    hush() {
        this.lyre.stop(0.3);
        this.stopCries();
        this.game.voice.stopBoss();
        this.makeRoom();
    }

    /**
     * Keys while the opening is on.
     * @returns {boolean} whether the key was the opening's, and nobody else's
     */
    onKey(e) {
        const { code } = e;
        if (this.phase === 'idle') {
            if (code !== 'Escape' || this.game.mode !== 'LOADING' || !this.due || this.skipped) return false;
            this.skip();
            return true;
        }
        if (code === 'Escape') {
            e.preventDefault();
            if (!e.repeat) this.skip();
            return true;
        }
        // With the button in focus, Enter and Space are a press of the button (in the practice Space is a jump).
        if (e.target === this.el.skip && (code === 'Enter' || (code === 'Space' && this.phase !== 'lesson'))) {
            e.preventDefault();
            if (!e.repeat) this.skip();
            return true;
        }
        if (this.phase === 'lesson') return this.lesson.onKey(e);
        if (this.phase === 'gate' && !e.repeat && !/^(Shift|Control|Alt|Meta|Tab|F\d)/.test(code)) {
            e.preventDefault();
            this.open();
        }
        return true;
    }

    /**
     * One frame on.
     * @returns {boolean} whether there is a picture to draw
     */
    update(dt) {
        const g = this.game;
        this.makeRoom();
        if (this.phase === 'idle' || this.phase === 'loading' || this.phase === 'dark') return false;
        if (this.phase === 'lesson') return true;
        if (this.drawn) return this.follow(dt);
        this.t += dt;
        this.clock += dt;
        const shot = this.shot;
        this.cue(dt);
        if (this.phase === 'dark' || !this.village) return false;
        for (const a of Object.values(this.cast)) a.update(dt);
        for (const r of this.torches) r.update(dt);
        this.driveWagon(dt);
        this.village.update(dt);
        this.glow(dt);
        this.placeCamera(dt);
        g.vfx.update(dt, null);
        g.graveFx.update(dt);
        g.world.update(dt, g.camX);
        if (this.phase === 'film' && this.t >= shot.len) this.playShot(this.at + 1);
        return true;
    }

    /** What is said and done in the shot by now. */
    cue(dt) {
        const { shot } = this;
        if (shot.tells && this.once('tells', shot.tells[1])) this.caption(this.narrate(shot.tells[0]));
        if (shot.run) shot.run(this.t, dt);
    }

    /** A drawn film goes by itself, and needs nothing drawn behind it: the words and the sounds keep up with it. */
    follow(dt) {
        if (this.phase !== 'film') return false;
        const { now } = this.drawn;
        while (this.phase === 'film' && now >= this.shot.from + this.shot.len) this.playShot(this.at + 1);
        if (this.phase !== 'film') return false;                // it is over, and the practice is being set up
        this.clock = now;
        this.t = now - this.shot.from;
        this.cue(dt);
        return false;
    }

    /** Cut to a shot. */
    playShot(i) {
        this.at = i;
        this.shot = this.script[i];
        this.t = 0;
        this.flags.clear();
        this.cam.sway = 1;
        this.cam.blur = 0.6;
        this.cam.range = 40;
        if (i > 1) this.el.by.classList.remove('shown');        // whose game it is stands beside the first two only
        if (this.shot.set) this.shot.set();
        if (!this.shot.stillTold) this.caption('');            // what was said goes with its picture
        if (this.phase !== 'dark' && this.village && !this.drawn) this.placeCamera(0);
    }

    /** True once, `at` seconds into the shot. */
    once(key, at) {
        if (this.t < at || this.flags.has(key)) return false;
        this.flags.add(key);
        return true;
    }

    // =====================================================================
    // Getting ready
    // =====================================================================
    async load(progress, stop) {
        const models = [...FOLK_MODELS, ENEMY_ARCHETYPES.horde_rider.model, ENEMY_ARCHETYPES.raider.model];
        const jobs = [...new Set(models)].map((m) => loadCachedModel(m));
        jobs.push(preloadFolk(), preloadCavalry());
        let done = 0;
        await Promise.all(jobs.map((j) => j.then(() => progress(0.6 * ++done / jobs.length))));
        if (!stop()) this.loadVoices();
    }

    loadVoices() {
        const lines = [...Object.keys(TOLD).map((name) => `narrator/${name}.mp3`), 'kael/start_0a.mp3', 'kael/vow.mp3', 'kael/start_1b.mp3'];
        for (const [id, { call, file }] of Object.entries(CALLS)) lines.push(`kael/${call}`, `${id}/${file}`);
        for (const line of lines) this.game.voice.getAudio(VOICES + line).load();
    }

    /**
     * Get the drawn film ready, and the ruins for the practice after it: all the rest of the opening is in its picture.
     * Where the picture will not come, `drawn` stays empty.
     */
    async unroll(progress, stop) {
        const picture = new Cartoon(this.filmName, this.el.root, () => this.finish());
        if (!await picture.ready()) {
            picture.dispose();
            console.warn('The drawn opening could not be loaded, so it is played in 3D.');
            return;
        }
        this.drawn = picture;
        progress(0.3);
        this.loadVoices();
        await loadCachedModel(ENEMY_ARCHETYPES.raider.model);
        if (stop()) return;
        progress(0.6);
        this.takeStage();
        this.village = this.game.world.buildVillage(true);
        this.game.lightPool.prune();
        progress(0.8);
        this.placeCamera(0);
        await this.ready();
        progress(1);
    }

    /** The picture has been shown, or left: let go of it. */
    rollUp() {
        if (this.drawn) this.drawn.dispose();
        this.drawn = null;
    }

    /** The stage is the opening's now. */
    takeStage() {
        const g = this.game;
        const { look } = g.pipeline;
        this.look0 = { shafts: look.shafts, bloom: look.bloom, dofFocus: look.dofFocus, dofRange: look.dofRange, dofAmount: look.dofAmount };
        g.clearGameplay();
        g.selectGroup.visible = false;
        g.hud.showHud(false);
        g.hud.showTitle(false);
        g.playGroup.add(this.group);
    }

    /** Ziklag as it was, and everybody who will be in the film. */
    async buildHome(progress, stop) {
        const g = this.game;
        this.takeStage();

        const total = VILLAGERS.length + MEN.length + HEROES.length + RIDERS + 5;
        let made = 0;
        const step = async () => {
            progress(0.6 + 0.3 * ++made / total);
            await wait(0);                                   // let the loading bar move
            return !stop();
        };
        for (const who of [...VILLAGERS, ...MEN]) {
            this.cast[who] = new Actor(this, who, await person(g, who));
            if (!await step()) return;
        }
        for (const hero of HEROES) {
            const f = await g.buildHeroFighter(hero);
            await teachStroll(f, hero.model);
            this.cast[hero.id] = new Actor(this, hero.id, f);
            if (!await step()) return;
        }
        const gltf = await preloadCavalry();
        const rider = { ...ENEMY_ARCHETYPES.horde_rider, gearPreset: 'enemy_torch', renderer: g.renderer };
        for (let i = 0; i < RIDERS; i++) {
            const f = new Fighter3D(await loadCachedModel(rider.model), g.retargeter, { ...rider, scale: rider.scale * rnd(0.97, 1.03) });
            this.torches.push(new Torch(this, f, gltf));
            if (!await step()) return;
        }
        const foot = ENEMY_ARCHETYPES.raider;
        for (let i = 0; i < 3; i++) {
            const f = new Fighter3D(await loadCachedModel(foot.model), g.retargeter, { ...foot, renderer: g.renderer });
            await teachStroll(f, foot.model);
            this.cast[`raider${i}`] = new Actor(this, `raider${i}`, f);
            if (!await step()) return;
        }
        // The wagon comes empty: the people put in it are the people we have seen.
        g.player = { pos: V(), root: null };
        try {
            this.wagon = new SlaveCaravan(g, { lockX: 0, enemies: [], caravan: { captives: 0, haul: 1, seconds: 9, lock: 9, driver: 'raider' } });
            await this.wagon.build(0, stop);
        } finally {
            g.player = null;
        }
        if (!await step()) return;

        const { props } = this;
        Object.assign(props, {
            toy: toySword(g.world), ladle: ladle(), peg: millPeg(), sack: grainSack(), jar: waterJar(JAR, 0.72), sooty: toySword(g.world, true),
            spear: spear(2.6), spear2: spear(2.5),
        });
        for (const p of Object.values(props)) this.group.add(p);

        this.village = g.world.buildVillage(false);
        g.lightPool.prune();
        progress(0.94);
        this.placeCamera(0);
        await this.ready();
        progress(1);
    }

    /** Every shader and picture of the scene made ready, so that nothing stutters when somebody first comes into view. */
    async ready() {
        const g = this.game;
        const hidden = [];
        this.group.traverse((o) => { if (!o.visible) hidden.push(o); });
        for (const o of hidden) o.visible = true;
        try {
            await g.pipeline.warmUp(g.scene, g.camera);
        } finally {
            for (const o of hidden) o.visible = false;
        }
    }

    /** Three days later. Built while the screen is dark. */
    async buildAshes() {
        const g = this.game;
        const { token } = this;
        for (const who of VILLAGERS) this.leave(who);
        for (let i = 0; i < 3; i++) this.leave(`raider${i}`);
        this.sendAway();
        this.wagon.dispose();
        this.wagon = null;
        g.vfx.clear();
        g.graveFx.clear();
        this.torchLight.intensity = this.blaze.intensity = 0;
        await wait(60);
        if (token !== g.loadSeq || this.phase !== 'dark') return false;
        this.village = g.world.buildVillage(true);
        g.lightPool.prune();
        this.hideProps();
        await this.ready();
        return token === g.loadSeq && this.phase === 'dark';
    }

    leave(who) {
        const a = this.cast[who];
        if (!a) return;
        a.f.root.removeFromParent();
        this.giveBack(a.f.root);
        delete this.cast[who];
    }

    /** The riders have done their part. */
    sendAway() {
        for (const r of this.torches) {
            this.giveBack(r.f.root);
            this.giveBack(r.horse.root);
            r.dispose();
        }
        this.torches = [];
    }

    /**
     * Take somebody's shape and pictures off the graphics card: there are a great many people in this film, and the
     * game needs the room. Whoever wears the same again, in a chapter, has it sent there again by himself.
     */
    giveBack(root) {
        const things = (from, each) => from.traverse((o) => {
            if (o.geometry) each(o.geometry);
            if (o.skeleton) each(o.skeleton);
            for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
                if (m) for (const v of Object.values(m)) if (v && v.isTexture) each(v);
            }
        });
        if (!this.kept) {
            this.kept = new Set();                  // the champions on the title screen are the same five
            things(this.game.selectGroup, (x) => this.kept.add(x));
        }
        things(root, (x) => { if (!this.kept.has(x)) x.dispose(); });
    }

    /** ...and the ground, the stones and the plants of Ziklag with them: no other place is made of just these. */
    giveBackGround() {
        const { tex, models } = this.game.world;
        const all = [...Object.values(tex), ...Object.values(models).flatMap((m) => (m ? m.parts.map((part) => part.material) : []))];
        for (const holder of all) for (const v of Object.values(holder)) if (v && v.isTexture) v.dispose();
    }

    // =====================================================================
    // On the set
    // =====================================================================
    ground(x, z) {
        return this.game.world.heightFn(x, z);
    }

    /** Clear the set: everybody off, every prop away. */
    empty() {
        for (const a of Object.values(this.cast)) a.hide();
        for (const r of this.torches) r.hide();
        this.hideProps();
        this.showWagon(false);
    }

    hideProps() {
        for (const p of Object.values(this.props)) p.visible = false;
    }

    prop(name) {
        this.props[name].visible = true;
        return this.props[name];
    }

    showWagon(on) {
        const w = this.wagon;
        if (!w) return;
        w.shown = on;
        w.root.visible = w.reins.visible = w.lash.visible = on;
        if (w.driver) w.driver.root.visible = on;
        if (w.spare) w.spare.root.visible = false;
    }

    parkWagon(x, z, speed = 0, open = false) {
        const w = this.wagon;
        this.showWagon(true);
        Object.assign(w, { x, z, y: this.ground(x, z), speed });
        w.door.rotation.y = open ? -2.0 : 0;
        w.lockMesh.visible = !open;
        w.lashFresh = true;
        w.place(0);
        w.updateDriver(0);
    }

    driveWagon(dt) {
        const w = this.wagon;
        if (!w || !w.shown) return;
        w.time += dt;
        const way = w.speed * dt;
        w.x += way;
        w.y = this.ground(w.x, w.z);
        w.place(dt, way);
        w.updateDriver(dt);
    }

    /** Put somebody in the wagon, at one of the places in its box. */
    board(who, px, pz, yaw = 0) {
        const a = this.cast[who].put(0, 0, yaw);
        const w = this.wagon;
        a.seat = () => V(w.x + px, w.y + w.body.position.y + BOX_FLOOR, w.z + pz);
        if (a.f.contactShadow) a.f.contactShadow.visible = false;
        a.stand();
        a.f.root.updateMatrixWorld(true);
        const tall = crown(a.body).y * a.f.root.scale.y;
        if (tall > HEADROOM) a.f.root.scale.multiplyScalar(HEADROOM / tall);
        return a;
    }

    /** One of the wagon's bars at hand height, in the world. The door's hang between the others. */
    bar(i, y, door = false) {
        const w = this.wagon;
        return V(w.x + (door ? -0.52 + i * 0.208 : -1.6 + i * 0.2667), w.y + w.body.position.y + y, w.z + (door ? 0.82 : 0.8));
    }

    /** A horse's foot on the ground. */
    hoof(h) {
        const g = this.game;
        const far = hypot(h.pos.x - this.cam.pos.x, h.pos.z - this.cam.pos.z);
        if (far < 22) g.sound.at(this.pan(h.pos.x)).playHooves();
        const s = sin(h.yaw);
        const c = cos(h.yaw);
        const color = this.raid ? 0xc09468 : 0xf2dcb4;
        for (let i = 0; i < (h.v > 6 ? 3 : 1); i++) {
            const back = 0.4 + i * 0.6;
            g.vfx.glowPuff(V(h.pos.x - s * back + rnd(-0.3, 0.3), h.pos.y + 0.25 + Math.random() * 0.2, h.pos.z - c * back), {
                color, size: rnd(1.3, 2.0), grow: 1.7, life: rnd(0.8, 1.3), rise: 0.7, opacity: 0.5, additive: false,
            });
        }
    }

    dust(x, z, size = 1, n = 3, opacity = 0.5) {
        const g = this.game;
        for (let i = 0; i < n; i++) {
            g.vfx.glowPuff(V(x + rnd(-0.5, 0.5) * size, this.ground(x, z) + rnd(0.1, 0.3) * size, z + rnd(-0.3, 0.3) * size), {
                color: 0xc8a880, size: rnd(0.7, 1.2) * size, grow: 1.6, life: rnd(0.7, 1.2), rise: 0.5, opacity, additive: false,
            });
        }
    }

    // ---- Light -----------------------------------------------------------
    /**
     * How far the raid has gone: 0 a quiet morning, 1 the village burning. The light goes red and brown with it,
     * and the sun sinks into the smoke.
     */
    setRaid(k, { exposure = 0.94, fog = 0.0125 } = {}) {
        const { world } = this.game;
        const { env, base } = world;
        this.raid = k;
        const c = new THREE.Color();
        base.sunColor.setHex(env.sunColor).lerp(c.setHex(0xff7434), 0.75 * k);
        base.sunIntensity = lerp(env.sunIntensity, 2.3, k);
        base.fogColor.setHex(env.fog.color).lerp(c.setHex(0x6e4a34), k);
        base.fogDensity = lerp(env.fog.density, fog, k);
        base.exposure = lerp(env.look.exposure, exposure, k);
        base.contrast = lerp(env.look.contrast, 1.2, k);
        base.vignette = lerp(env.look.vignette, 0.52, k);
        base.hemiIntensity = lerp(env.hemiIntensity, 0.72, k);
        base.shadowTint.setRGB(...env.look.shadowTint).lerp(c.setRGB(1.02, 0.97, 0.95), k);
        ATMOSPHERE.uFogSunColor.value.setHex(env.fog.sunColor).lerp(c.setHex(0x9a5228), k);
        this.game.pipeline.look.shafts = lerp(env.look.shafts, 0.08, k);
        const mix = (hex, to, a) => new THREE.Color(hex).lerp(c.setHex(to), a * k).getHex();
        const { sky } = env;
        world.sky.configure({
            ...sky,
            zenith: mix(sky.zenith, 0x2c2224, 0.85), horizon: mix(sky.horizon, 0xb0522a, 0.85), sunColor: mix(sky.sunColor, 0xff6a30, 0.8),
            cloudCover: lerp(sky.cloudCover, 0.82, k), cloudLit: mix(sky.cloudLit, 0xd88a58, 0.8), cloudDark: mix(sky.cloudDark, 0x2e2326, 0.9),
            sunStrength: lerp(sky.sunStrength, 0.8, k), sunDisc: lerp(sky.sunDisc, 1.5, Math.sqrt(k)), sunGlow: lerp(sky.sunGlow ?? 1, 0.4, k),
            horizonGlow: lerp(sky.horizonGlow, 0.3, k), sunDir: env.skySunDir,
        });
    }

    /** The fires' own light, unsteady. */
    glow() {
        const n = 0.86 + 0.1 * sin(this.clock * 11.3) + 0.08 * sin(this.clock * 17.9 + 1);
        if (this.torchOf) {
            this.torchOf.flame(this.torchLight.position);
            this.torchLight.position.z += 0.35;
            this.torchLight.intensity = 30 * n;
        } else this.torchLight.intensity = 0;
        this.blaze.intensity = (this.blazing || 0) * n;
    }

    // ---- Camera ----------------------------------------------------------
    /** The camera goes from one place to another over the shot (or part of it), easing in and out. */
    dolly(k, p0, p1, l0, l1, f0 = 40, f1 = f0) {
        const e = ease(k);
        const { cam } = this;
        cam.pos.set(...p0).lerp(_v.set(...p1), e);
        cam.look.set(...l0).lerp(_v.set(...l1), e);
        cam.fov = lerp(f0, f1, e);
    }

    shake(dur, mag) {
        if (!this.game.settings.shake) return;
        this.shakeT = max(this.shakeT, dur);
        this.shakeMag = max(this.shakeMag, mag);
    }

    /** What the shot is about: it is kept sharp, and the light that follows the hero in a fight is on it. */
    subject(x, y, z, light = 0) {
        this.focusAt.set(x, y, z);
        this.keyLight = light;
    }

    placeCamera(dt) {
        const g = this.game;
        const { cam, shot } = this;
        if (!shot) {
            cam.pos.set(-7.5, 5.2, 12.5);
            cam.look.set(1.5, 1.2, -8);
        } else if (shot.cam) shot.cam(this.t);
        const c = g.camera;
        // Held, not bolted down.
        const t = this.clock;
        const hand = 0.011 * cam.sway * (cam.fov / 40);
        let sx = hand * (sin(t * 0.83) + 0.6 * sin(t * 1.71 + 1));
        let sy = hand * (sin(t * 0.97 + 2) + 0.5 * sin(t * 2.13));
        if (this.shakeT > 0) {
            this.shakeT -= dt;
            const k = min(1, max(0, this.shakeT * 4));
            sx += rnd(-1, 1) * this.shakeMag * k;
            sy += rnd(-1, 1) * this.shakeMag * k;
            if (this.shakeT <= 0) this.shakeMag = 0;
        }
        c.position.set(cam.pos.x + sx, cam.pos.y + sy, cam.pos.z);
        c.lookAt(cam.look.x + sx * 0.3, cam.look.y + sy * 0.3, cam.look.z);
        if (c.fov !== cam.fov) {
            c.fov = cam.fov;
            c.updateProjectionMatrix();
        }
        c.updateMatrixWorld();
        const f = this.focusAt;
        g.camX = clamp(cam.pos.x * 0.5 + f.x * 0.5, -14, 14);
        g.lightFocus.copy(f);
        g.heroLight.position.set(f.x + (cam.pos.x - f.x) * 0.35, f.y + 2.6, f.z + 4.6);
        g.heroLight.intensity = this.keyLight;
        const { look } = g.pipeline;
        look.dofFocus = cam.pos.distanceTo(f) + 0.6;
        look.dofRange = cam.range;
        look.dofAmount = cam.blur;
    }

    pan(x) {
        return clamp((x - this.cam.pos.x) / 10, -1, 1) * 0.7;
    }

    // ---- Words -----------------------------------------------------------
    caption(text, who = '') {
        const { caption, who: name, line } = this.el;
        if (!caption) return;
        clearTimeout(this.captionTimer);
        const shown = caption.classList.contains('shown');
        caption.classList.remove('shown');
        if (!text) return;
        // The old line is gone before the new one comes up.
        this.captionTimer = setTimeout(() => {
            name.textContent = who;
            line.textContent = text;
            caption.classList.add('shown');
        }, shown ? 320 : 30);
    }

    /** Somebody speaks: David, unless another champion is named. */
    say(text, file, id = 'kael') {
        this.caption(`“${text}”`, HEROES.find((h) => h.id === id).name.split(' ')[0]);
        this.speak(`${id}/${file}`);
    }

    /**
     * The narrator is heard.
     * @param {string} name of TOLD
     * @returns {string} his words, to be shown
     */
    narrate(name) {
        this.speak(`narrator/${name}.mp3`);
        return TOLD[name];
    }

    /** Whatever is said can be read as well, so with the voices or the sound off the film is only a silent one. */
    speak(file) {
        if (!this.game.sound.muted && this.phase !== 'leaving') this.game.voice.tell(VOICES + file);
    }

    /** While somebody speaks, the music and the wind step back. */
    makeRoom() {
        const speaking = this.active && this.game.voice.bossSpeaking();
        if (speaking === this.speaking) return;
        this.speaking = speaking;
        // The drums have to go further back than the lyre, the wind, or the slow music among the ashes.
        const { sound } = this.game;
        const soft = !sound.bgmWanted || (this.phase === 'film' && sound.bgmMode === 'vigil');
        sound.stepBack(speaking, soft ? 0.45 : 0.2);
    }

    /** A champion's name, as David calls it. */
    nameCard(hero) {
        const { card, cardName, cardTitle } = this.el;
        if (!hero) {
            card.classList.remove('shown');
            return;
        }
        card.style.setProperty('--hero', hero.accentColor);
        cardName.textContent = hero.name;
        cardTitle.textContent = hero.title;
        card.classList.remove('shown');
        void card.offsetWidth;
        card.classList.add('shown');
    }

    // ---- Sound -----------------------------------------------------------
    /** What is heard of a quiet morning: the winch of the well, and the stone going round in the mill. */
    atWork() {
        const s = this.game.sound;
        if (s.muted || !s.ctx || !s.noiseBuf) return;
        const t = s.ctx.currentTime;
        const near = (x, z) => max(0, 1.1 - hypot(x - this.cam.pos.x, z - this.cam.pos.z) / 17);
        const w = (this.clock + 1.2) % 9.5;                 // the bucket: up, a breath, and down (see everyday)
        const half = Math.floor(this.clock / 1.25);
        if (half !== this.creaked && (w < 3.6 || (w > 4.75 && w < 8.3))) {
            this.creaked = half;
            s.at(this.pan(-4.25));
            for (const [at, freq, dur] of [[0, 520, 0.2], [0.27, 640, 0.13]]) {
                const wood = s.ctx.createOscillator();
                const body = s.ctx.createBiquadFilter();
                const g = s.ctx.createGain();
                const from = t + at + rnd(0, 0.03);
                wood.type = 'sawtooth';
                wood.frequency.setValueAtTime(rnd(62, 74), from);
                wood.frequency.linearRampToValueAtTime(rnd(84, 98), from + dur);
                body.type = 'bandpass';
                body.Q.value = 7;
                body.frequency.setValueAtTime(freq, from);
                body.frequency.linearRampToValueAtTime(freq * 1.35, from + dur);
                g.gain.setValueAtTime(0.0001, from);
                g.gain.linearRampToValueAtTime(0.5 * near(-4.25, -6.8), from + dur * 0.45);
                g.gain.linearRampToValueAtTime(0.0001, from + dur);
                wood.connect(body).connect(g).connect(s.out());
                wood.start(from);
                wood.stop(from + dur + 0.02);
            }
        }
        const round = Math.floor(this.clock * 4.4 / (2 * PI));
        if (round !== this.milled) {
            this.milled = round;
            s.at(this.pan(-8.6)).noiseHit(t, { freq: 760, to: 520, q: 0.8, level: max(0.001, 0.2 * near(-8.6, -5)), attack: 0.4, dur: 1.15 });
        }
    }

    /** Many voices crying out, a long way off and close at hand; no words in it. */
    cries(level = 1) {
        this.stopCries();
        const s = this.game.sound;
        if (s.muted || !s.ctx || !s.noiseBuf || !s.ambBus) return;
        const { ctx } = s;
        const t = ctx.currentTime;
        const all = ctx.createGain();
        all.gain.setValueAtTime(0.0001, t);
        all.gain.exponentialRampToValueAtTime(level, t + 1.2);
        all.connect(s.ambBus);
        const nodes = [];
        for (const [freq, q, loud, wobble] of [[760, 2.6, 0.12, 0.7], [1180, 3.2, 0.1, 1.1], [1650, 4, 0.06, 0.9], [420, 1.2, 0.08, 0.4]]) {
            const src = ctx.createBufferSource();
            src.buffer = s.noiseBuf;
            src.loop = true;
            src.playbackRate.value = rnd(0.8, 1.15);
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = freq;
            bp.Q.value = q;
            const gn = ctx.createGain();
            gn.gain.value = loud;
            const lfo = ctx.createOscillator();
            const depth = ctx.createGain();
            lfo.frequency.value = wobble;
            depth.gain.value = loud * 0.7;
            lfo.connect(depth).connect(gn.gain);
            const rise = ctx.createGain();
            rise.gain.value = freq * 0.14;
            lfo.connect(rise).connect(bp.frequency);
            src.connect(bp).connect(gn).connect(all);
            src.start(t, Math.random() * 0.5);
            lfo.start(t);
            nodes.push(src, lfo);
        }
        this.crying = { all, nodes };
    }

    stopCries(fade = 0.5) {
        const c = this.crying;
        this.crying = null;
        if (!c) return;
        const { ctx } = this.game.sound;
        const t = ctx.currentTime;
        c.all.gain.cancelScheduledValues(t);
        c.all.gain.setTargetAtTime(0, t, fade / 3);
        for (const n of c.nodes) n.stop(t + fade + 0.2);
    }

    /** Cloth and timber coming down. */
    tumble(pan = 0, power = 1) {
        const f = this.game.finale;
        f.thud(0.9 * power, pan);
        setTimeout(() => { if (this.active) f.crack(); }, 90);
        setTimeout(() => { if (this.active) f.thud(0.6 * power, pan); }, 260);
    }

    // =====================================================================
    // The film
    // =====================================================================
    /** Everybody at their work. It goes on as long as it is left to. */
    everyday() {
        const { cast: c, village: v } = this;
        this.empty();
        this.setRaid(0);
        this.torchOf = null;
        this.blazing = 0;
        c.drawer.put(-4.25, -6.8, 0).pose(wind(v.crankGrip));
        c.drawer.tick = () => {
            // Up with the bucket, a breath, and down for the next.
            const w = (this.clock + 1.2) % 9.5;
            v.drawWater(w < 3.75 ? 0.35 + w * 0.24 : w < 4.75 ? 1.25 : w < 8.5 ? 1.25 - (w - 4.75) * 0.24 : 0.35);
        };
        const jar = this.prop('jar');
        c.bearer.put(-3.0, -4.7).pose(jarOnHead('right'), { channel: 'arms' }).carry((p) => {
            const top = crown(p, V());
            p.world(top.x, top.y + 0.015, top.z, jar.position);
            jar.quaternion.copy(p.rootQ);
        });
        const errand = (a, to, back, o) => a.go(to, { ...o, then: () => { a.rests = 2.5; a.next = () => errand(a, back, to, o); } });
        const wander = (dt, a) => {
            if (!a.next) return;
            a.rests -= dt;
            if (a.rests > 0) return;
            const { next } = a;
            a.next = null;
            next();
        };
        for (const a of [c.bearer, c.farmer]) a.next = null;
        c.bearer.tick = wander;
        errand(c.bearer, [[1.2, -4.3], [5.4, -3.6], [7.9, -4.3]], [[5.4, -3.3], [0.4, -3.9], [-3.0, -4.7]], { speed: 1.0, started: true });
        const sack = this.prop('sack');
        c.farmer.put(-10.5, -2.5).pose(shoulderLoad('left'), { channel: 'arms' }).carry((p) => {
            const s = p.at('leftarm', V());
            p.world(s.x, s.y + 0.21, s.z - 0.02, sack.position);
            sack.quaternion.copy(p.rootQ).multiply(QUARTER);
        });
        c.farmer.tick = wander;
        errand(c.farmer, [[-2, -2.5], [5, -2.6], [12.6, -3.5]], [[6, -2.6], [-2, -2.4], [-11, -2.6]], { speed: 0.95, started: true });
        const spoon = this.prop('ladle');
        c.grandmother.put(1.72, -6.72, -PI / 2 - 0.1).pose(stir(V(0.9, 1.2, -6.5))).carry(inHand(spoon, 'right', [0.1, -1, 0.25], [0, 0, 1], -0.12));
        c.elder.put(-0.55, -5.75, 1.25).pose(sit({ seat: 0.36, hands: 'left' }), { down: true }).pose(talk('right'), { channel: 'arms' });
        c.youth.put(2.45, -5.95, -1.0).pose(sit({ seat: 0.36 }), { down: true });
        c.youth.body.look(V(-0.5, 1.2, -5.7));
        const stone = V(-8.6, 0.29, -4.95);
        const peg = this.prop('peg');
        c.grinder.put(-8.6, -5.44, 0).pose(grind(stone), { down: true });
        c.grinder.carry((p) => {
            const a = p.layers.length ? p.layers[0].t * 4.4 : 0;
            peg.position.set(stone.x + cos(a) * 0.13, stone.y, stone.z + sin(a) * 0.13);
        });
        c.washer.put(10.6, -4.25, PI).pose(hangOut(V(10.6, 2.02, -4.75)));
        c.mother.put(6.0, -5.5, -0.5).pose(toChest('left'), { channel: 'arms' });
        this.children(2.3);
    }

    /** The boy on guard before David's tent, with his sister looking on. `x` is where he starts his round from. */
    children(x) {
        const { cast: c } = this;
        const toy = this.prop('toy');
        c.boy.put(x, -3.2, PI / 2).pose(shoulderSword(), { channel: 'arms' }).carry(this.onShoulder ||= inHand(toy, 'right', [0.12, 0.9, -0.5], [0, 0, 1], 0));
        c.girl.put(5.1, -3.5, -0.9);
        const round = (a, to) => a.go([[to, -3.2 + rnd(-0.1, 0.1)]], { speed: 0.95, then: () => { a.rests = 1.4; a.to = to > 3 ? 2.2 : 4.1; } });
        c.boy.to = null;
        round(c.boy, 4.1);
        c.boy.tick = (dt, a) => {
            if (a.to === null || a.way) return;
            a.rests -= dt;
            if (a.rests > 0) return;
            const { to } = a;
            a.to = null;
            round(a, to);
        };
        c.girl.tick = () => c.girl.body.look(c.boy.head, 3);
        c.mother.tick = () => c.mother.body.look(c.boy.head, 2);
    }

    film() {
        const g = this.game;
        const P = this;
        const c = this.cast;
        const HILLS = V(-10, 5, -50);
        const david = c.kael;
        const four = HEROES.filter((h) => h.id !== 'kael');
        const { props } = this;

        const shots = [
            // -- A morning in Ziklag --------------------------------------------
            {
                name: 'gate', len: Infinity,
                set: () => P.everyday(),
                cam: (t) => {
                    P.cam.pos.set(-7.5 + sin(t * 0.07) * 1.1, 5.2 + sin(t * 0.05) * 0.2, 12.5 - sin(min(t * 0.05, PI / 2)) * 1.2);
                    P.cam.look.set(1.5 + sin(t * 0.07) * 0.5, 1.2, -8);
                    P.cam.fov = 40;
                    P.subject(0, 1.4, -5, 0);
                },
            },
            {
                name: 'crane', len: 7.2, tells: ['home', 0.6],
                // It goes in from wherever the first picture had drifted to.
                set: () => { P.from = { pos: P.cam.pos.toArray(), look: P.cam.look.toArray() }; },
                run: () => {
                    P.atWork();
                    if (P.once('by', 5.7)) P.el.by.classList.remove('shown');
                },
                cam: (t) => {
                    P.dolly(t / 7.4, P.from.pos, [-3.4, 2.1, 5.2], P.from.look, [1.2, 1.3, -7]);
                    P.subject(0.5, 1.4, -5, 12);
                },
            },
            {
                name: 'well', len: 4.8, tells: ['away', 0.3],
                set: () => {
                    P.clock = Math.ceil(P.clock / 9.5) * 9.5 - 0.6;
                    c.bearer.put(-3.5, -4.35);
                    c.bearer.pose(jarOnHead('right'), { channel: 'arms' }).carry((p) => {
                        const top = crown(p, V());
                        p.world(top.x, top.y + 0.015, top.z, props.jar.position);
                        props.jar.quaternion.copy(p.rootQ);
                    });
                    c.bearer.go([[1.2, -4.0], [5.4, -3.6]], { speed: 0.95, started: true });
                    c.farmer.hide();
                    props.sack.visible = false;
                },
                run: () => P.atWork(),
                cam: (t) => {
                    P.dolly(t / 5, [-1.1, 1.5, -0.7], [-1.5, 1.42, -1.3], [-4.6, 1.2, -6.6], [-4.5, 1.2, -6.6], 38);
                    P.cam.range = 26;
                    P.subject(-4.2, 1.4, -6.2, 34);
                },
            },
            {
                name: 'children', len: 6.1, tells: ['guard', 0.15],
                set: () => {
                    c.bearer.put(8.2, -4.6, PI);
                    props.jar.visible = false;
                    P.children(2.7);
                    c.boy.tick = null;
                    c.boy.go([[3.9, -3.1]], { speed: 1.05, started: true, face: 0.35 });
                },
                run: (t) => {
                    if (P.once('guard', 1.15)) {
                        c.boy.body.holding = [];
                        c.boy.carry(inBothHands(props.toy));
                        c.boy.body.hold('arms', null, { fade: 0.12 });
                        c.boy.rest = 'Idle';
                        c.boy.f.playAnim('Attack1', false, 1.15, 0.12);
                        g.sound.at(P.pan(3.9)).playSlash(false);
                    }
                    if (P.once('clap', 1.5)) c.girl.body.hold('arms', clap(), { fade: 0.25 });
                    if (P.once('two', 2.3)) {
                        c.boy.f.playAnim('Attack2', false, 1.15, 0.12);
                        g.sound.at(P.pan(3.9)).playSlash(false);
                    }
                    if (P.once('horn', 3.5)) {
                        g.sound.at(-0.5).playWarHorn();
                        P.lyre.stop(0.5);
                        P.caption('');
                    }
                    if (P.once('turn', 3.85)) {
                        for (const a of [c.boy, c.girl, c.mother]) {
                            a.tick = null;
                            a.want = atan2(HILLS.x - a.x, HILLS.z - a.z);
                            a.turn = a === c.mother ? 3 : 4.5;
                            a.body.look(HILLS, 5);
                        }
                        c.girl.body.hold('arms', null, { fade: 0.4 });
                        c.boy.f.playAnim('PoseVanguard', true, 1, 0.4);
                        c.boy.body.holding = [];
                        c.boy.carry(inHand(props.toy, 'right', [0.1, -0.75, 0.65], [1, 0, 0], 0));
                        c.mother.body.hold('arms', handToMouth(), { fade: 0.5 });
                    }
                },
                cam: (t) => {
                    P.dolly((t - 3.1) / 2.6, [2.9, 0.95, 0.7], [2.6, 1.1, 1.4], [4.3, 0.85, -4], [4.6, 1.2, -4.4], 38);
                    P.cam.range = 24;
                    P.subject(4.2, 1, -3.2, 30);
                },
            },

            // -- The raid --------------------------------------------------------
            {
                name: 'ridge', len: 4.2, tells: ['horde', 0.35],
                set: () => {
                    P.empty();
                    P.setRaid(0.5, { exposure: 0.5, fog: 0.004 });
                    g.sound.startBgm('boss');
                    P.torches.forEach((r, i) => {
                        const z = -58.5 - i * 2.3;
                        const x = -11.4 + [0, 2.0, -1.8, 3.6, -3.4, 1.0][i];
                        r.put(x, z, 0.1, 8.4).go([[x + 0.9, -48], [x + 2.6, -36], [x + 4.4, -22]], 8.4);
                    });
                },
                run: (t, dt) => {
                    if (P.once('horn', 2.8)) g.sound.at(-0.3).playWarHorn();
                    P.hoofbeat(t, 0.5);
                },
                cam: (t) => {
                    P.dolly(t / 4.2, [-2.2, 1.6, -3], [-2.2, 1.6, -3], [-9.9, 7.4, -50], [-9.5, 6.5, -50], 11.5, 13);
                    P.cam.sway = 1.6;
                    P.cam.blur = 0;
                    P.subject(-9.8, 6.4, -50, 0);
                },
            },
            {
                name: 'road', len: 4.0,
                set: () => {
                    P.empty();
                    P.setRaid(0.7);
                    P.cries(0.8);
                    g.sound.setAmbience('fire');
                    for (const i of [6, 7, 4, 9]) {
                        const tent = P.village.tents[i];
                        P.village.ignite(tent, V(tent.def.x - 1, 1.8, tent.def.z + 1.6));
                        tent.lit = i === 9 ? 1 : 2.6;
                    }
                    const run = (who, way, speed, gait = 'CivilianRun') => {
                        const a = c[who].put(...way[0]);
                        a.go(way.slice(1), { gait, speed, started: true, easy: 20 });
                        return a;
                    };
                    run('drawer', [[-3.3, -10.5], [-2.2, -5.2], [-0.3, -0.6], [1.4, 4]], 4.3).pose(coverHead(), { channel: 'arms' });
                    run('bearer', [[-1.0, -9.2], [-0.3, -4.6], [0.5, -0.8], [2.5, 4]], 4.0);
                    run('grandmother', [[-5.6, -10.0], [-4.6, -4.2], [-3.4, 0.4], [-3.8, 5]], 3.3, 'CivilianJog');
                    run('washer', [[1.4, -8.6], [1.2, -5.0], [1.7, -1.2], [3, 4]], 4.1).pose(coverHead(), { channel: 'arms' });
                    const lane = [[-2.4, -14], [-2.0, -8]];
                    const sides = [[-3.3, 0.2], [0.35, 0.4], [-3.6, -0.4], [0.7, 0.2], [-3.2, 0.4], [0.3, 0.6]];
                    P.torches.forEach((r, i) => {
                        const z = -21.5 - i * 4.4;
                        r.put(-4.2 + (z + 18) * 0.09 + (i % 2 ? 0.7 : -0.5), z, 0.12, 9.6).go([...lane.map(([x, q]) => [x + (i % 2 ? 0.6 : -0.5), q]), [sides[i][0], -2.2], [sides[i][0] * 1.4, 7]], 9.8);
                    });
                    P.torchOf = P.torches[0];
                },
                run: (t, dt) => {
                    P.hoofbeat(t, 1);
                    for (const r of P.torches) {
                        const near = hypot(r.horse.pos.x - P.cam.pos.x, r.horse.pos.z - P.cam.pos.z);
                        if (near < 4) P.shake(0.2, 0.035);
                    }
                    if (P.once('neigh', 1.2)) g.sound.at(-0.4).playHorse();
                },
                cam: (t) => {
                    P.dolly(t / 4, [-1.5, 0.82, -0.9], [-1.5, 0.95, -0.3], [-3.9, 1.6, -20], [-3.1, 1.7, -18], 40);
                    P.cam.sway = 2.4;
                    P.cam.range = 60;
                    P.cam.blur = 0.3;
                    P.subject(-2.4, 1.4, -8, 20);
                },
            },
            {
                name: 'boy', len: 4.3,
                set: () => {
                    P.empty();
                    P.setRaid(0.85);
                    const toy = P.prop('toy');
                    c.boy.rest = 'PoseVanguard';
                    c.boy.put(4.75, -2.85, -PI / 2 + 0.12).pose(swordHeldUp()).carry(inHand(toy, 'right', [-0.05, 0.62, 0.78], [0, 1, 0], 0));
                    const r = P.torches[0];
                    r.put(-4.2, -3.35, PI / 2, 7.4).go([[2.4, -3.35], [9, -3.3]], 7.2);
                    r.slack = 22;
                    P.torchOf = r;
                    for (const i of [2, 5]) P.village.ignite(P.village.tents[i]);
                    P.blaze.position.set(9, 3, -11);
                    P.blazing = 50;
                    P.throwBrand(V(0.4, 1.9, -0.6), V(4.5, 2.75, -7.1), 0.95);
                },
                run: (t, dt) => {
                    const r = P.torches[0];
                    if (P.once('rear', 0.74)) {
                        r.way = null;
                        r.horse.rear(1.75);
                        g.sound.at(-0.2).playHorse();
                        P.shake(0.25, 0.03);
                    }
                    if (P.once('fire', 0.95)) {
                        P.village.david.time = 12;
                        P.village.ignite(P.village.david, V(4.5, 2.75, -7.1));
                        g.sound.at(0.1).playMagic('fire');
                    }
                    if (P.once('mother', 1.5)) c.mother.put(9.4, -1.9).go([[5.5, -2.5]], { gait: 'CivilianFastRun', speed: 5.2, started: true, easy: 16 });
                    if (P.once('grab', 2.28)) {
                        // She has him by the arm, and they are gone; the sword is not.
                        c.boy.body.hold('body', null, { fade: 0.15 });
                        c.boy.body.hold('arms', pullAlong('left', 1), { fade: 0.15 });
                        c.mother.body.hold('arms', pullAlong('right', -1), { fade: 0.15 });
                        c.mother.turn = c.boy.turn = 10;
                        c.mother.go([[7.2, -1.6], [11, 0.6]], { gait: 'CivilianRun', speed: 3.9, easy: 12 });
                        c.boy.go([[6.6, -1.8], [10.4, 0.2]], { gait: 'CivilianRun', speed: 3.8, easy: 12 });
                    }
                    if (P.once('lost', 2.5)) P.dropSword(c.boy);
                    if (P.once('on', 2.75)) {
                        r.go([[5.4, -3.4], [12, -2.6]], 5.2);
                        r.raise = 0.4;
                    }
                    P.flyingBrand(dt);
                    P.fallingSword(dt);
                },
                cam: (t) => {
                    if (t < 2.45) P.dolly(t / 2.45, [3.1, 0.85, 2.5], [3.2, 0.8, 2.2], [3.3, 1.45, -4.6], [3.5, 1.5, -4.6], 38);
                    else P.dolly((t - 2.45) / 1.1, [3.2, 0.8, 2.2], [3.45, 0.55, 1.35], [3.5, 1.5, -4.6], [4.2, 0.75, -3.0], 38);
                    P.cam.sway = 1.8;
                    P.cam.range = 30;
                    P.cam.blur = 0.45;
                    P.subject(t < 2.6 ? 4 : SWORD.x, 1.2, t < 2.6 ? -2.9 : SWORD.z, 26);
                },
            },
            {
                name: 'ablaze', len: 4.8, tells: ['burned', 0.7],
                set: () => {
                    P.empty();
                    P.setRaid(1);
                    for (const tent of P.village.tents) {
                        P.village.ignite(tent);
                        tent.lit = max(tent.lit, tent.time * (tent.i === 0 ? 0.34 : 0.4 + 0.3 * ((tent.i * 0.37) % 1)));
                    }
                    P.blaze.position.set(1, 4, -9);
                    P.blazing = 120;
                    P.parkWagon(-6.2, -2.9, 0, true);
                    const walk = (who, x, z, speed = 1.15) => c[who].put(x, z).pose(bound(x > 0 ? 1 : -1)).go([[-3.4, -1.3], [-5.6, -1.35]], { gait: 'Walk', speed, started: true });
                    walk('mother', 0.9, -1.2);
                    walk('girl', 1.8, -1.5);
                    walk('youth', 3.4, -1.1);
                    walk('drawer', 5.0, -1.6);
                    walk('elder', 6.4, -1.2, 1.1);
                    P.board('grandmother', -0.9, 0.2, 0.2);
                    P.board('bearer', 0.75, -0.3, -0.3).pose(facesInHands());
                    const drive = (i, x, z, yaw) => {
                        const a = c[`raider${i}`];
                        a.rest = 'Idle';
                        return a.put(x, z, yaw);
                    };
                    drive(0, 2.6, 0.1).pose(driveOn(), { channel: 'arms' }).go([[-2.2, 0.3]], { gait: 'Walk', speed: 1.15, started: true });
                    drive(1, 8.0, -0.4).pose(driveOn(), { channel: 'arms' }).go([[0, 0]], { gait: 'Walk', speed: 1.2, started: true });
                    drive(2, -4.0, -0.5, -2.4);
                    P.torches[0].put(13, -0.8, -PI / 2, 7).go([[2, 1.6], [-14, 1.4]], 8);
                    P.torches[1].put(-13, -4.4, PI / 2, 5).go([[4, -3.9], [16, -3.0]], 8.6);
                    P.torches[2].put(5, -13, 0.3, 6).go([[10, -4.2], [16, 0]], 7);
                    P.torchOf = P.torches[1];
                },
                run: (t) => {
                    P.hoofbeat(t, 0.6);
                    if (P.once('fall', 2.85)) {
                        P.village.collapse(P.village.tents[2], 1.3);
                        P.tumble(0.5, 0.7);
                    }
                    if (P.once('neigh', 0)) g.sound.at(0.3).playHorse();
                },
                cam: (t) => {
                    P.dolly(t / 4.8, [-6.6, 4.6, 11.4], [-7.4, 4.0, 9.4], [0.6, 1.4, -8], [-0.4, 1.4, -7]);
                    P.cam.blur = 0.2;
                    P.subject(-1.5, 1.4, -3, 12);
                },
            },
            {
                name: 'sword', len: 7.2, tells: ['carried', 0.35],
                set: () => {
                    P.empty();
                    P.layDown(P.prop('toy'));
                    P.village.ignite(P.village.david);
                    P.village.david.lit = max(P.village.david.lit, 6.6);
                    P.blaze.position.set(5, 3, -8);
                    P.blazing = 90;
                    P.torchOf = null;
                    P.parkWagon(-5.4, -3.9, 2.5);
                    P.board('mother', -1.07, 0.3, 0).pose(atBars(() => [P.bar(3, 2.12), P.bar(1, 2.12)]), { channel: 'arms' });
                    P.board('boy', 0.0, 0.36, 0).pose(reachOut(() => P.bar(3, 1.72, true), () => V(P.wagon.x - 0.35, 1.66, P.wagon.z + 1.35)), { channel: 'arms' });
                    P.board('girl', 1.07, 0.3, 0.1).pose(atBars(() => [P.bar(11, 1.75), P.bar(9, 1.75)]), { channel: 'arms' });
                    P.board('drawer', -0.5, -0.36, 0.4).pose(facesInHands({ seed: 0.3 }));
                    P.board('grandmother', 0.62, -0.36, -0.2).pose(bowed());
                    P.board('youth', 1.2, -0.45, -0.6).pose(handToEyes({ seed: 0.6 }));
                    const look = V(SWORD.x, 0.2, SWORD.z);
                    for (const who of ['mother', 'boy', 'girl']) c[who].body.look(look, 4);
                    P.wagon.whipT = 0.25;
                    P.torches[0].put(-9.5, -2.05, PI / 2, 8.8).go([[2, -2.2], [16, -2.0]], 9);
                },
                run: (t) => {
                    if (P.once('creak', 0.3)) g.sound.at(-0.5).playWagonCreak();
                    if (P.once('creak2', 2.6)) g.sound.at(0).playWagonCreak();
                    if (P.once('whip', 2.3)) P.wagon.whipT = 0;
                    if (P.once('fall', 4.9)) {
                        P.village.collapse(P.village.david, 1.6, [0.4, 0.85]);
                        P.tumble(0.15);
                        P.shake(0.5, 0.03);
                    }
                    if (P.once('quiet', 5.2)) P.stopCries(1.6);
                    P.props.toy.userData.strip.rotation.x = 0.1 * sin(t * 9) * Math.exp(-abs(t - 1.1));
                },
                cam: (t) => {
                    P.dolly(t / 7.2, [3.15, 0.4, 1.3], [3.35, 0.34, 0.85], [4.6, 1.25, -4.6], [4.6, 1.0, -4.6], 42);
                    P.cam.range = 34;
                    P.cam.blur = 0.35;
                    P.subject(SWORD.x, 0.6, -2.4, 24);
                },
            },
            { name: 'dark', len: Infinity, set: () => P.threeDays() },

            // -- The third day ---------------------------------------------------
            {
                name: 'found', len: 10.2,
                set: () => {
                    P.empty();
                    P.layDown(P.prop('sooty'));
                    g.sound.setAmbience('wind');
                    P.lyre.play('ashes', 0.95);
                    david.f.setSwordSheathed(true);
                    david.put(11.2, -1.1).go([[7.6, -1.45], [DAVID.x, DAVID.z]], { speed: 1.35, started: true, face: DAVID.yaw, easy: 1.6 });
                    david.body.hold('head', (p) => p.nod(0.16), { fade: 0 });
                    P.foundAt = null;
                    P.walkIn();
                },
                run: (t) => {
                    // He sees it a few steps off, comes to it, and goes down on his knee.
                    if (david.x < DAVID.x + 1.5 && !P.flags.has('seen')) {
                        P.flags.add('seen');
                        david.body.hold('head', null, { fade: 0.6 });
                        david.body.look(V(SWORD.x + 0.2, 0.1, SWORD.z), 2.6);
                    }
                    if (P.foundAt === null && !david.way) P.foundAt = t;
                    if (P.foundAt !== null && t > P.foundAt + 0.75 && !P.flags.has('kneel')) {
                        P.flags.add('kneel');
                        david.body.look(null, 2);
                        david.body.hold('body', takeUp(P), { fade: 0.95, down: true });
                        david.carry(lifted(props.sooty));
                    }
                },
                cam: (t) => {
                    // The last picture of the raid again, as it is now; then back for him, and in again as he kneels.
                    if (t < 5.4) P.dolly((t - 2.0) / 2.6, [3.35, 0.34, 0.85], [2.75, 0.5, 2.1], [4.6, 1.0, -4.6], [4.35, 1.02, -2.2], 42, 40);
                    else P.dolly((t - 5.4) / 3.6, [2.75, 0.5, 2.1], [3.58, 0.86, 0.86], [4.35, 1.02, -2.2], [4.66, 1.06, -1.45], 40, 36);
                    P.cam.range = 22;
                    P.subject(4.6, 1.2, -1.4, 40);
                },
            },
            {
                name: 'ashes', len: 4.8, tells: ['ash', 0.6],
                set: () => {
                    g.sound.startBgm('vigil');
                    P.mourners();
                },
                cam: (t) => {
                    P.dolly(t / 5.2, [-4.4, 2.1, 7.4], [-5.0, 2.7, 9.0], [0.9, 1.2, -5], [1.1, 1.3, -6]);
                    P.cam.blur = 0.25;
                    P.subject(1, 1.2, -2.6, 14);
                },
            },
            {
                name: 'grief1', len: 2.9, tells: ['wept', 0.35],
                cam: (t) => {
                    P.dolly(t / 3.4, [-2.0, 1.0, 0.9], [-2.2, 1.05, 0.6], [-3.4, 1.1, -2.7], [-3.4, 1.15, -2.7], 38);
                    P.cam.range = 18;
                    P.subject(-3.7, 1.1, -2.2, 40);
                },
            },
            {
                name: 'grief2', len: 2.8, stillTold: true,
                cam: (t) => {
                    P.dolly(t / 3.4, [6.6, 0.95, 0.5], [6.9, 1.0, 0.3], [8.9, 1.05, -2.9], [8.9, 1.1, -2.9], 38);
                    P.cam.range = 18;
                    P.subject(8.3, 1.0, -2.7, 40);
                },
            },
            {
                name: 'grief3', len: 2.6, stillTold: true,
                cam: (t) => {
                    P.dolly(t / 3.2, [-0.9, 1.1, -0.4], [-0.7, 1.1, -0.7], [0.7, 0.95, -4.4], [0.7, 0.95, -4.4], 38);
                    P.cam.range = 18;
                    P.subject(0.6, 0.9, -4.0, 36);
                },
            },
            {
                name: 'rise', len: 6.3,
                set: () => {
                    const toy = P.prop('sooty');
                    david.put(DAVID.x, DAVID.z, DAVID.yaw).pose(takeUp(P, true), { down: true }).carry((p) => {
                        const k = P.shot.name === 'rise' ? ease((P.t - 1.1) / 1.2) : 1;
                        onPalms(p, _at, _hq);
                        atHeart(p, _at2, _hq2);
                        toy.position.lerpVectors(_at, _at2, k);
                        toy.quaternion.copy(_hq).slerp(_hq2, k);
                    });
                },
                run: (t) => {
                    if (P.once('eyes', 0.5)) david.body.look(V(2.9, 1.9, 1.5), 3);
                    if (P.once('up', 0.9)) {
                        david.want = -0.22;
                        david.turn = 2.2;
                        david.body.hold('body', swordToHeart(), { fade: 1.3 });
                    }
                    if (P.once('say', 1.7)) {
                        P.say('They took our people. We take them back.', 'start_0a.mp3');
                        g.sound.startBgm('wilderness');
                    }
                    if (P.once('said', 4.75)) P.caption('');
                    if (P.once('call', 5.1)) P.say('Deborah.', CALLS.tirza.call);
                },
                cam: (t) => {
                    P.dolly((t - 0.6) / 2.4, [3.58, 0.86, 0.86], [3.66, 1.6, 0.98], [4.66, 1.06, -1.45], [4.8, 1.76, -1.57], 36, 33);
                    P.cam.range = 16;
                    P.subject(4.86, 1.6, -1.47, 46);
                },
            },
            ...four.map((hero, i) => P.callShot(hero, i)),
            {
                name: 'vow', len: 9.8,
                set: () => P.lineUp(),
                run: (t) => {
                    if (P.once('vow', 0.35)) P.say('Stand with me. We will overtake them, and we will bring back all that was lost.', 'vow.mp3');
                    if (P.once('music', 0.1)) g.sound.startBgm('triumph');
                    if (P.once('onme', 6.1)) P.say('On me. We end this.', 'start_1b.mp3');
                    if (P.once('arms', 6.7)) {
                        for (const h of HEROES) P.raiseArms(c[h.id]);
                        P.shake(0.4, 0.03);
                    }
                    if (P.once('horn', 8.4)) g.sound.playWarHorn();
                    if (P.once('dark', 9.2)) P.el.root.classList.add('dark');
                },
                cam: (t) => {
                    if (t < 5.7) P.dolly(t / 7, [2.2, 1.3, 4.9], [2.35, 1.34, 4.4], [2.6, 1.62, 0.5], [2.6, 1.66, 0.5], 35);
                    else P.dolly((t - 5.7) / 1.9, [2.34, 1.336, 4.45], [2.5, 0.72, 7.3], [2.6, 1.656, 0.5], [2.6, 1.98, 0], 35, 40);
                    P.cam.range = 26;
                    P.cam.blur = 0.5;
                    P.subject(2.6, 1.7, 0.5, 62);
                },
            },
            { name: 'lesson', len: Infinity, set: () => P.teach() },
        ];
        return shots;
    }

    /** Hooves, many of them, under the picture. */
    hoofbeat(t, level) {
        const n = Math.floor(t / 0.21);
        if (n === this.beat) return;
        this.beat = n;
        if (Math.random() < level) this.game.sound.at(rnd(-0.5, 0.5)).playHooves();
    }

    // ---- The wooden sword --------------------------------------------------
    /** Lying in the dust where it was dropped. */
    layDown(toy) {
        toy.position.set(SWORD.x, this.ground(SWORD.x, SWORD.z) + 0.026, SWORD.z);
        toy.quaternion.setFromEuler(new THREE.Euler(PI / 2, SWORD.yaw, 0, 'YXZ'));
    }

    dropSword(a) {
        const { toy } = this.props;
        a.body.holding = [];
        this.falls = { v: V(0.5, 1.5, 0.9), spin: 7, t: 0, from: toy.position.clone() };
    }

    fallingSword(dt) {
        const f = this.falls;
        if (!f) return;
        const { toy } = this.props;
        f.t += dt;
        // It turns over once in the air, strikes the ground and lies where it will be found.
        const k = min(1, f.t / 0.62);
        const down = this.ground(SWORD.x, SWORD.z) + 0.026;
        toy.position.set(lerp(f.from.x, SWORD.x, k), lerp(f.from.y, down, k * k) + 0.5 * sin(PI * k) * (1 - k), lerp(f.from.z, SWORD.z, k));
        const hop = f.t > 0.62 && f.t < 0.84 ? sin((f.t - 0.62) / 0.22 * PI) : 0;
        toy.position.y += hop * 0.05;
        toy.quaternion.setFromEuler(new THREE.Euler(PI / 2 + (1 - k) * 5.2 + hop * 0.2, SWORD.yaw + (1 - k) * 1.2, 0, 'YXZ'));
        if (k >= 1 && !f.struck) {
            f.struck = true;
            this.dust(SWORD.x, SWORD.z, 0.45, 4, 0.5);
            this.game.finale.thud(0.22, this.pan(SWORD.x));
        }
        if (f.t > 0.9) this.falls = null;
    }

    /** A torch thrown on a tent: it goes over in an arc of `time` seconds, and the rest is the tent's. */
    throwBrand(from, to, time) {
        if (!this.props.brand) {
            const brand = new THREE.Group();
            const wood = new THREE.MeshStandardMaterial({ color: 0x2c1a0e, roughness: 1, emissive: 0x5a1c06 });
            const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.02, 0.7, 8), wood);
            const flame = makeFlame({ width: 0.8, height: 1.15, intensity: 2.4, speed: 1.7 });
            flame.position.y = -0.1;
            brand.add(stick, flame);
            brand.userData = { stick, dispose: () => { stick.geometry.dispose(); wood.dispose(); flame.material.dispose(); } };
            this.props.brand = brand;
            this.group.add(brand);
        }
        this.prop('brand');
        this.thrown = { from, to, time, t: 0, spark: 0 };
    }

    flyingBrand(dt) {
        const f = this.thrown;
        if (!f) return;
        const { brand } = this.props;
        f.t += dt;
        const k = min(1, f.t / f.time);
        brand.position.lerpVectors(f.from, f.to, k);
        brand.position.y += 4 * 1.5 * k * (1 - k);
        brand.userData.stick.rotation.set(0.4, 0, -1.2 - 9 * k);
        if ((f.spark -= dt) <= 0) {
            f.spark = 0.03;
            this.game.vfx.glowPuff(brand.position.clone(), { color: 0xff7a24, size: rnd(0.2, 0.45), grow: 0.6, life: rnd(0.25, 0.5), rise: -0.3, opacity: 0.8 });
        }
        if (k >= 1) {
            brand.visible = false;
            this.thrown = null;
        }
    }

    // ---- The dark between ----------------------------------------------------
    async threeDays() {
        const g = this.game;
        this.phase = 'dark';
        this.falls = null;
        this.stopCries(1.2);
        g.sound.stopBgm();
        g.sound.setAmbience('wind');
        this.caption('');
        this.el.root.classList.add('dark');
        const { token } = this;
        try {
            await wait(700);
            if (this.phase !== 'dark') return;
            this.el.told.textContent = this.narrate('third');
            this.el.told.classList.add('shown');
            const [made] = await Promise.all([this.buildAshes(), wait(4300)]);
            if (!made || token !== g.loadSeq || this.phase !== 'dark') return;
            this.el.told.classList.remove('shown');
            await wait(600);
            if (token !== g.loadSeq || this.phase !== 'dark') return;
            this.phase = 'film';
            this.raid = 0;
            this.playShot(this.at + 1);
            this.el.root.classList.remove('dark');
            g.clock.getDelta();
        } catch (err) {
            console.error('The opening could not go on:', err);
            this.finish();
        }
    }

    // ---- The third day ---------------------------------------------------------
    /** The others, coming in behind him. */
    walkIn() {
        const { cast: c } = this;
        c.boran.put(13.6, -3.0).go([[7.4, -3.4]], { speed: 1.2, started: true, face: -2.0 });
        c.tirza.f.setSwordSheathed(true);
        c.tirza.put(12.6, -4.2).go([[9.4, -4.6]], { speed: 1.1, started: true, face: -2.2 });
        for (const who of ['lyra', 'jael']) this.slingBow(c[who], false);
        c.lyra.put(15.4, -2.2).go([[9.8, -2.6]], { speed: 1.15, started: true });
        c.spearman.put(14.6, -5.0).go([[11, -5]], { speed: 1.1, started: true });
        for (const who of ['boran', 'tirza', 'lyra', 'spearman']) c[who].body.hold('head', (p) => p.nod(0.22), { fade: 0 });
    }

    /** An archer's bow: in her hand, or away. */
    slingBow(a, out) {
        const { f } = a;
        f.setArcherCombatMode(false);
        if (f.heroBow) f.heroBow.visible = out;
        if (f.heroSword) f.heroSword.visible = false;
        if (f.hipScabbardSword) f.hipScabbardSword.visible = true;
    }

    /** Where each of them has come to a stop. */
    mourners() {
        const { cast: c } = this;
        const toy = this.prop('sooty');
        c.kael.put(DAVID.x, DAVID.z, DAVID.yaw).pose(takeUp(this, true), { down: true }).carry((p) => onPalms(p, toy.position, toy.quaternion));
        c.boran.put(-4.2, -2.3, 0.75).pose(leanOnWeapon({ height: 0.95, ahead: 0.44 }), { down: true });
        c.boran.body.weapon = planted(c.boran.body, { height: 1.02, ahead: 0.44 });
        c.tirza.f.setSwordSheathed(true);
        c.tirza.put(-2.2, -3.4, 0.25).pose(handToMouth({ seed: 0.4 }));
        this.slingBow(c.lyra, false);
        c.lyra.put(8.2, -2.8, -0.55).pose(kneelInAshes({ ground: 0, seed: 0.7 }), { down: true });
        this.slingBow(c.jael, true);
        c.jael.put(10.3, -3.5, 2.5).pose(bowed({ deep: 0.8 }));
        c.warrior.put(0.35, -4.0, 0.1).pose(kneelInAshes({ ground: 1, seed: 0.2 }), { down: true });
        c.slinger.put(1.5, -4.45, -0.55).pose(facesInHands({ seed: 0.5 }));
        const lance = this.prop('spear');
        c.spearman.put(2.3, 2.9, PI + 0.35).pose(bowed({ deep: 0.9, seed: 0.1 })).pose(spearAtSide('right'), { channel: 'arms' }).carry(inHand(lance, 'right', [0.05, 1, 0.06], [0, 0, 1], 0.25));
    }

    /**
     * One of the four hears her name, or his: the head comes up, then the weapon, and there is the answer. The first
     * name is called while we still see David; the others are heard here.
     */
    callShot(hero, i) {
        const P = this;
        const a = this.cast[hero.id];
        const [x, z, yaw, side] = [[-1.2, -1.6, 0.16, 1], [-4.4, -1.5, 0.3, -1], [7.4, -1.7, -0.28, 1], [10.0, -1.8, -0.42, 1]][i];
        const bow = a.f.isArcherHero;
        const { call, answer, file } = CALLS[hero.id];
        const late = i ? 0.7 : 0;
        const len = CALLS[hero.id].len + late;
        return {
            name: `call${i}`, len,
            set: () => {
                if (bow) P.slingBow(a, true);
                else a.f.setSwordSheathed(true);
                a.rest = bow ? 'Idle' : hero.selectPose;
                a.put(x, z, yaw);
                a.body.hold('head', (p) => { p.bow(0.07); p.nod(0.55); }, { fade: 0 });
                P.nameCard(hero);
            },
            run: () => {
                if (i && P.once('call', 0.12)) P.speak(`kael/${call}`);
                if (P.once('eyes', 0.2 + late * 0.6)) a.body.hold('head', null, { fade: 0.4 });
                if (P.once('answer', 0.5 + late)) P.say(answer, file, hero.id);
                if (P.once('draw', 0.66 + late)) {
                    if (!bow) a.f.setSwordSheathed(false);
                    a.f.playAnim(bow ? hero.selectPose : 'Attack1', bow, bow ? 1 : 1.3, bow ? 0.3 : 0.1);
                    P.game.sound.at(0).playSlash(true);
                }
                if (!bow && P.once('stand', 1.46 + late)) a.f.playAnim('Idle', true, 1, 0.25);
            },
            cam: (t) => {
                const d = 3.25 - 0.34 * ease(t / (len + 0.2));
                const off = yaw + side * 0.42;
                P.cam.pos.set(x + sin(off) * d, 1.3, z + cos(off) * d);
                P.cam.look.set(x - side * 0.14, 1.56, z);
                P.cam.fov = 36;
                P.cam.range = 14;
                P.subject(x, 1.6, z, 52);
            },
        };
    }

    /** The five of them abreast, and the men behind. */
    lineUp() {
        const { cast: c } = this;
        this.empty();
        this.nameCard(null);
        const places = { tirza: [0.95, 0.0, 0.12], kael: [2.6, 0.55, 0], boran: [4.35, 0.0, -0.1], lyra: [-0.7, -0.75, 0.22], jael: [6.0, -0.75, -0.2] };
        for (const hero of HEROES) {
            const a = c[hero.id];
            const [x, z, yaw] = places[hero.id];
            if (a.f.isArcherHero) this.slingBow(a, true);
            else a.f.setSwordSheathed(false);
            a.rest = a.f.isArcherHero ? hero.selectPose : 'Idle';
            a.put(x, z, yaw);
            if (!a.f.isArcherHero) a.pose(weaponDown(), { channel: 'arms' });
        }
        const toy = this.prop('sooty');
        c.kael.carry(inBelt(toy));
        c.spearman.put(1.62, -3.3, 0.1).pose(spearAtSide('right'), { channel: 'arms' }).carry(inHand(this.prop('spear'), 'right', [0.05, 1, 0.06], [0, 0, 1], 0.25));
        c.warrior.put(3.62, -3.5, -0.05).pose(spearAtSide('right'), { channel: 'arms' }).carry(inHand(this.prop('spear2'), 'right', [0.05, 1, 0.06], [0, 0, 1], 0.25));
        c.slinger.put(5.5, -3.3, -0.1);
    }

    raiseArms(a) {
        if (a.f.isArcherHero) {
            a.body.hold('arms', weaponUp({ side: 'left' }), { fade: 0.4 });
            return;
        }
        a.body.hold('arms', weaponUp(), { fade: 0.35 });
        this.game.sound.at(this.pan(a.x)).playSlash(false);
    }

    // ---- The practice --------------------------------------------------------
    async teach() {
        const g = this.game;
        this.phase = 'dark';
        this.caption('');
        this.el.root.classList.add('dark');
        const { token } = this;
        try {
            await wait(260);
            if (token !== g.loadSeq || this.phase !== 'dark') return;
            this.empty();
            await this.lesson.begin();
            if (token !== g.loadSeq || this.phase !== 'dark') return;
            this.phase = 'lesson';
            this.rollUp();
            this.el.root.className = 'prologue lesson';
            g.clock.getDelta();
        } catch (err) {
            console.error('The practice could not be shown:', err);
            this.finish();
        }
    }
}

const _v = new THREE.Vector3();
const QUARTER = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), PI / 2);
Prologue.prototype.focusAt = new THREE.Vector3(0, 1.4, -5);

/** The wooden sword through his belt, at the left hip. */
function inBelt(toy) {
    return (p) => {
        const hip = p.at('hips', V());
        p.world(0.17 * p.u, hip.y + 0.1 * p.u, 0.1 * p.u, toy.position);
        toy.quaternion.copy(p.rootQ).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(PI - 0.5, 0.9, 0.12)));
    };
}

/**
 * David on one knee: he puts out his hand to the sword in the dust, and lifts it on both his palms. With `held`
 * he has it already. The sword itself goes by the hands: see `lifted` and `onPalms`.
 */
function takeUp(film, held = false) {
    const at = V(SWORD.x, film.ground(SWORD.x, SWORD.z) + 0.07, SWORD.z);
    return (p, t) => {
        const { u } = p;
        const s = held ? 9 : t;
        const reach = ease((s - 0.75) / 0.75);
        const lift = ease((s - 1.8) / 1.5);
        const open = ease((s - 2.3) / 1.0);             // the fist opens, and it lies in his hand
        onOneKnee(p, { ahead: 0.5, sink: 0.25 * reach * (1 - lift) });
        p.bow(0.2 + 0.5 * reach * (1 - lift) - 0.02 * lift + 0.014 * sin(t * 1.3));
        p.nod(0.28 + 0.24 * lift);
        const chest = p.at('spine2', V());
        const low = chest.y - 0.2 * u;
        const ahead = chest.z + 0.34 * u;
        const knee = p.at('rightleg', V());
        const hand = p.world(knee.x, knee.y + 0.1 * u, knee.z - 0.08 * u, V()).lerp(at, reach).lerp(p.world(-0.15 * u, low, ahead, V()), lift);
        p.take('right', hand, -0.2 - 0.2 * lift, -0.55 + 0.6 * lift, 0.8 + 0.2 * lift, [1 - 0.5 * lift, -0.4 - 0.6 * lift, -0.2]);
        p.palm('right', 0, 0.9, -0.4, open);
        p.fist('right', 0.2 + 0.7 * reach * (1 - open) + 0.12 * open);
        const other = p.at('leftleg', V());
        const under = p.world(other.x + 0.06 * u, other.y + 0.42 * u, other.z + 0.1 * u, V()).lerp(p.world(0.15 * u, low, ahead, V()), lift);
        p.take('left', under, -0.4 * lift, -0.5 + 0.55 * lift, 0.9, [0.6, -1, -0.2]);
        p.palm('left', 0, 0.9, -0.4, lift);
        p.fist('left', 0.3);
    };
}

/** Where the wooden sword is when it lies across both his palms, the flat of it turned to his face. */
function onPalms(p, at, q) {
    p.palmAt('right', at);
    const along = p.palmAt('left', _l).sub(at).normalize();
    const flat = _u.set(0, 0.7, -0.72).applyQuaternion(p.rootQ);
    flat.addScaledVector(along, -flat.dot(along)).normalize();
    q.setFromRotationMatrix(_m.makeBasis(_x.crossVectors(along, flat), along, flat));
    at.addScaledVector(flat, 0.035 * p.u);
}

/** ...and where it is when he holds it to his breast. */
function atHeart(p, at, q) {
    p.palmAt('right', at).add(_l.set(0, -0.02, 0.06 * p.u).applyQuaternion(p.rootQ));
    q.copy(p.rootQ).multiply(HEART);
}

/** From the dust into his hand, and up. Times as in `takeUp`. */
function lifted(toy) {
    const from = toy.position.clone();
    const lay = toy.quaternion.clone();
    let t = 0;
    return (p, dt) => {
        t += dt;
        onPalms(p, _at, _hq);
        toy.position.copy(from).lerp(_at, ease((t - 1.5) / 0.4));
        toy.quaternion.copy(lay).slerp(_hq, ease((t - 1.8) / 1.1));
    };
}

/** On his feet, the wooden sword held to his breast. */
function swordToHeart() {
    return (p, t) => {
        const { u } = p;
        const chest = p.at('spine2', V());
        p.bow(-0.02 + 0.012 * sin(t * 1.2));
        p.reach('right', 0.0, chest.y - 0.06 * u, chest.z + 0.22 * u, [1, -0.9, 0.1]);
        p.fingers('right', -1, 0.25, 0.15);
        p.fist('right', 0.6);
        p.arm('left', 0.16, -1, 0.0, 0.05, -1, 0.25);
    };
}

const HEART = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 0.1, -0.45));
const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _l = new THREE.Vector3();
const _u = new THREE.Vector3();
const _at = new THREE.Vector3();
const _at2 = new THREE.Vector3();
const _hq = new THREE.Quaternion();
const _hq2 = new THREE.Quaternion();
