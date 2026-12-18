import * as THREE from 'three';
import { VirtualLight } from './render/lights.js';
import { Fighter3D, loadCachedModel } from './fighter.js';
import { HEROES, CAPTIVE_MODELS, STAGES } from './stages.js';
import { dressVillager } from './villagers.js';

/**
 * The last scene of the campaign: the breaking of the great gate.
 *
 * When the Warlord has fallen the other champions come up the road and join the one who fought.
 * The five walk to the gate of the fort, break the bar that holds it with their own weapons
 * (blades on the timber, arrows from the archers who still have them), the doors go down flat
 * into the yard, and the people held behind them run out past their rescuers into the morning.
 * While they come the credits roll up beside the gate (the names are in index.html), and then the
 * campaign's last card comes up over the scene, which goes on playing behind it.
 *
 * The gate itself is scenery (StageWorld3D.greatGate); it hands over its two door leaves and
 * the halves of its bar in `world.gate`. Everyone on screen is an ordinary Fighter3D driven
 * directly, as on the title screen and in the night vigil: Fighter3D.update() would hold them
 * to the fighting lane.
 */

const $ = (id) => document.getElementById(id);
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const ease = (t) => {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
};
const rnd = (a, b) => a + Math.random() * (b - a);
/** Turn `cur` toward `want` by the fraction `k`, the short way round. */
const turnToward = (cur, want, k) => {
    const d = Math.atan2(Math.sin(want - cur), Math.cos(want - cur));
    return cur + d * k;
};

// How many people come out of the gate at once. Those who run out of sight come round again
// through the pens, so the stream does not end.
const CROWD_BY_QUALITY = { mobile: 12, low: 16, medium: 28, high: 44, ultra: 56 };
// A little difference in the cloth from one villager to the next of the same model.
const CLOTH_TINTS = [0xffffff, 0xf3e7d8, 0xe9eef4, 0xf6ded0, 0xe7efe0, 0xfff4e2, 0xeadfd2];

const FACE_GATE = Math.PI;        // yaw of someone looking at the doors (the gate faces the camera)
const LINE_Z = 0.7;               // where the five form up before they walk to the gate
const DOOR_GAP = 1.85;            // how far from the doors a blade is swung
const ARCHER_Z = -1.9;            // where an archer with arrows stands to shoot
const WALK_SPEED = 2.9;
const RUN_SPEED = 7.0;
const SWING_RATE = 1.2;
const IMPACT_AT = 0.46;           // seconds into an attack clip, at its own speed, when the blade lands
const FALL_ACCEL = 1.94;          // 3g / 2L for a door 7.6 m tall going over about its foot
const CREDITS_AT = 11.6;          // seconds after the doors land: the last words of the story have been read
const CREDITS_TAKE = 33;          // seconds from the first name coming in below to the last one gone above
const CREDITS_ASIDE = 1.25;       // the shape of window that has room for them beside the gate (see .credits)
// Afterwards the champions line the way out: the first of each side this far from the middle of the
// road and this far out from the gate, the next ones a step further out and FLANK_STEP nearer the camera.
const FLANK_X = 3.75;
const FLANK_Z = -5.2;
const FLANK_STEP = 2.6;

export class Finale {
    /** @param {object} game the Game: its world, camera, sound and effects are driven from here */
    constructor(game) {
        this.game = game;
        this.el = { root: $('finale'), caption: $('finale-caption'), skip: $('btn-finale-skip'), roll: $('credits-roll') };
        this.group = new THREE.Group();
        this.group.name = 'finale';
        // Daylight through the open gate, on whoever stands before it.
        this.gateLight = new VirtualLight(0xffd9a4, 0, 30, 1.35);
        this.gateLight.priority = 4;
        this.group.add(this.gateLight);
        // And in the yard behind it, on those still coming.
        this.yardLight = new VirtualLight(0xffcf98, 0, 34, 1.25);
        this.yardLight.priority = 3;
        this.group.add(this.yardLight);

        this.phase = 'idle';      // idle | wait | gather | approach | breaking | fall | exodus
        this.t = 0;               // time in the current phase
        this.clock = 0;           // time since the scene began
        this.token = 0;
        this.gate = null;
        this.pool = null;         // { heroes: Map<id, Fighter3D>, crowd: villager[] }, built with the chapter
        this.prepared = false;
        this.preparing = null;
        this.prepSeq = 0;
        this.cast = [];
        this.beats = [];
        this.arrows = [];
        this.debris = [];
        this.leaves = [];
        this.fx = null;
        this.look0 = null;
        this.sounds = [];
        this.flags = {};
        this.ended = false;
        this.rolled = -1;         // how much of the credits has gone by, 0..1; -1 while there are none
        this.aside = 0;           // how far the camera has moved over to make room for them
        this.slowMo = 0;
        this.shakeT = 0;
        this.shakeMag = 0;
        this.damage = 0;
        this.jolt = 0;
        this.joltV = 0;
        this.doorsDown = false;
        this.glow = 0;
        this.haze = 0;
        this.captionTimer = null;
        this.cam = { pos: v3(), look: v3(), fromPos: v3(), fromLook: v3() };
        this._a = v3();
        this._b = v3();
        this._q = new THREE.Quaternion();

        if (this.el.skip) this.el.skip.addEventListener('click', () => this.finish());
    }

    get active() {
        return this.phase !== 'idle';
    }

    // =====================================================================
    // Getting ready (while the chapter loads)
    // =====================================================================
    /**
     * Build everyone the scene needs: the five champions and the crowd. Done with the chapter,
     * behind its title card, so that nothing is built (and nothing stutters) while the scene plays.
     */
    prepare() {
        if (this.preparing) return this.preparing;
        const g = this.game;
        const seq = ++this.prepSeq;
        this.preparing = (async () => {
            const heroes = new Map();
            for (const hero of HEROES) {
                try {
                    const f = await g.buildHeroFighter(hero);
                    if (seq !== this.prepSeq) return;
                    f.root.visible = false;
                    heroes.set(hero.id, f);
                } catch (err) {
                    console.warn('A champion could not be made ready for the last scene:', hero.id, err);
                }
            }
            const want = CROWD_BY_QUALITY[g.pipeline.qualityName] || CROWD_BY_QUALITY.medium;
            const shadows = g.pipeline.qualityName === 'high' || g.pipeline.qualityName === 'ultra';
            const crowd = [];
            for (let i = 0; i < want; i++) {
                const def = CAPTIVE_MODELS[i % CAPTIVE_MODELS.length];
                try {
                    const model = await loadCachedModel(def.model);
                    if (seq !== this.prepSeq) return;
                    crowd.push(this.makeVillager(model, def, i, shadows));
                } catch (err) {
                    console.warn('A villager could not be made ready for the last scene:', def.model, err);
                }
                if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0));     // let the loading bar move
                if (seq !== this.prepSeq) return;
            }
            this.pool = { heroes, crowd };
            this.prepared = true;
        })();
        return this.preparing;
    }

    makeVillager(model, def, i, shadows) {
        const g = this.game;
        const kind = def.kind || (def.scale < 0.8 ? 'child' : 'adult');
        const tint = new THREE.Color(def.tint ?? 0xffffff);
        if (i >= CAPTIVE_MODELS.length) tint.multiply(new THREE.Color(CLOTH_TINTS[i % CLOTH_TINTS.length]));
        const f = new Fighter3D(model, g.retargeter, {
            name: def.name,
            role: 'captive',
            model: def.model,
            scale: def.scale * rnd(0.96, 1.04),
            tint: tint.getHex(),
            renderer: g.renderer,
        });
        dressVillager(f, def);
        if (!shadows) f.model.traverse((o) => { if (o.isMesh) o.castShadow = false; });
        f.root.visible = false;
        // Children dart, the old come as fast as they can, everyone else runs.
        const speed = kind === 'child' ? rnd(5.9, 6.7) : kind === 'elder' ? rnd(3.3, 3.9) : rnd(4.8, 5.7);
        const anim = kind === 'child' ? 'CivilianFastRun' : kind === 'elder' ? 'CivilianJog' : 'CivilianRun';
        const pace = kind === 'child' ? 6.6 : kind === 'elder' ? 4.3 : 5.4;      // the speed each clip is cut for
        return {
            f, kind, speed, anim, rate: speed / pace,
            r: kind === 'child' ? 0.3 : 0.38,
            x: 0, z: 0, vx: 0, vz: 0, yaw: 0, age: 0,
            state: 'hidden',      // hidden | queue | wait | run | cheer
            path: [], wp: 0, delay: 0, lane: 0, slot: null, go: false,
        };
    }

    /** Everything built for the scene, for the chapter's shader warm-up (see Game.loadStage). */
    warmUpRoots() {
        if (!this.pool) return [];
        return [...this.pool.heroes.values(), ...this.pool.crowd.map((v) => v.f)].map((f) => f.root);
    }

    // =====================================================================
    // Flow
    // =====================================================================
    /** Start the scene. @returns {boolean} false when this chapter has no gate to break */
    begin() {
        const g = this.game;
        const gate = g.world.gate;
        if (!gate || !g.player || this.active) return false;
        this.token = ++g.loadSeq;
        this.gate = gate;
        this.phase = 'wait';
        this.t = 0;
        this.clock = 0;
        this.ended = false;
        this.rolled = -1;
        this.aside = 0;
        this.flags = {};
        this.cast = [];
        this.beats = [];
        this.slowMo = 0;
        this.shakeT = 0;
        this.damage = 0;
        this.jolt = 0;
        this.joltV = 0;
        this.doorsDown = false;
        this.glow = 0;
        this.haze = 0;
        this.leaves = gate.leaves.map((leaf, i) => ({ leaf, theta: 0, omega: 0, delay: i * 0.17, falling: false, landed: false, rest: false }));

        g.mode = 'FINALE';
        g.paused = false;
        g.keys.clear();
        g.isSprinting = false;
        g.mouseMoveTarget = null;
        g.mouseAttackTarget = null;
        g.canvas.style.cursor = 'default';
        g.hud.showHud(false);
        g.hud.objective('');

        const look = g.pipeline.look;
        this.look0 = { shafts: look.shafts, bloom: look.bloom, dofFocus: look.dofFocus, dofRange: look.dofRange };
        // the fight's own view: see Game.updateCamera
        this.cam.pos.copy(g.camera.position);
        this.cam.look.set(g.camX, 1.5 + (g.camLift || 0), -0.5);

        this.clearField();
        this.buildFx();
        g.playGroup.add(this.group);

        const root = this.el.root;
        root.className = 'finale';
        void root.offsetWidth;                // let the bars slide in rather than appear
        root.classList.add('live');
        this.setCaption('');

        if (!this.prepared) this.prepare().catch((err) => console.error('The last scene could not be made ready:', err));
        return true;
    }

    /** The field as the fight left it is cleared of everything but the hero. */
    clearField() {
        const g = this.game;
        for (const e of g.enemies) g.playGroup.remove(e.root);
        for (const d of g.wildDogs) g.playGroup.remove(d.root);
        for (const b of g.skyBirds) g.playGroup.remove(b.root);
        g.enemies = [];
        g.wildDogs = [];
        g.skyBirds = [];
        for (const fh of g.fallenHeroes) g.playGroup.remove(fh.fighter.root);
        g.fallenHeroes = [];
        if (g.queuedFighter) g.playGroup.remove(g.queuedFighter.root);
        g.queuedFighter = null;
        g.queuedHeroIdx = null;
        g.queueSeq++;
        if (g.runner) g.runner.root.visible = false;
        g.hud.clearWorld();
        g.hud.hideBoss();
        g.hud.setAdvance(false);
        g.hud.setCombo(0);
        // The wagon opened on the way here is left out of the picture.
        for (const car of g.caravans) car.dispose();
        g.caravans = [];
        g.caravan = null;
    }

    /**
     * Advance the scene by one frame.
     * @returns {boolean} true when there is a frame to draw
     */
    update(dt) {
        if (this.phase === 'idle') return false;
        const g = this.game;
        this.clock += dt;
        if (this.phase === 'wait') {
            // The victory cheer plays on until everyone is ready (they were built with the chapter).
            const p = g.player;
            p.mixer.update(dt);
            if (p.bowRig) p.updateBowAlignment(false);
            if (p.swordRig) p.updateSwordAlignment();
            g.vfx.update(dt, null);
            g.world.update(dt, g.camX);
            if (this.prepared || this.clock > 20) this.start();
            return true;
        }

        let sdt = dt;
        if (this.slowMo > 0) {
            this.slowMo -= dt;
            sdt = dt * 0.3;
        }
        this.t += sdt;
        this.runPhase(sdt);
        for (const a of this.cast) this.updateActor(a, sdt);
        this.updateDoors(sdt);
        this.updateArrows(sdt);
        this.updateDebris(sdt);
        this.updateCrowd(sdt);
        this.updateGlow(sdt);
        this.rollCredits(dt);
        this.placeCamera(dt);
        g.vfx.update(sdt, null);
        g.world.update(sdt, g.camX);
        return true;
    }

    setPhase(name) {
        this.phase = name;
        this.t = 0;
        this.flags = {};
        // a shot that follows on from the last one starts where that one left the camera
        this.cam.fromPos.copy(this.cam.pos);
        this.cam.fromLook.copy(this.cam.look);
    }

    /** True the first time it is asked after `at` seconds of the current phase. */
    once(key, at) {
        if (this.flags[key] || this.t < at) return false;
        this.flags[key] = true;
        return true;
    }

    runPhase(dt) {
        const g = this.game;
        const lines = (STAGES[g.stageIdx] && STAGES[g.stageIdx].finale) || {};
        // The last two lines are not the same when wagons got away on the road.
        const told = (key) => (g.captivesLost && lines[`${key}Some`] ? lines[`${key}Some`].replace('{lost}', g.captivesLost) : lines[key]);
        switch (this.phase) {
            case 'gather':
                if (this.once('line', 0.9)) this.setCaption(lines.gather);
                if (this.once('music', 0.2)) g.sound.startBgm('forest');
                if (this.t > 2.9 && this.cast.every((a) => !a.goal)) this.beginApproach();
                break;
            case 'approach':
                if (this.once('line', 0.5)) this.setCaption(lines.approach);
                if (this.t > 2.6 && this.cast.every((a) => !a.goal)) this.beginBreaking();
                break;
            case 'breaking':
                if (this.once('line', 0.1)) this.setCaption('');
                while (this.beats.length && this.beats[0].at <= this.t) {
                    const b = this.beats.shift();
                    if (b.shot) this.drawBow(b.a);
                    else this.swing(b.a, b.kind, b.heavy, b.last);
                }
                break;
            case 'fall':
                break;
            case 'exodus':
                if (this.once('music', 0.55)) {
                    g.sound.startBgm('triumph');
                    g.sound.playFanfare();
                }
                if (this.once('flanks', 0.75)) this.sendToFlanks();
                if (this.once('line', 2.4)) this.setCaption(told('open'));
                if (this.once('line2', 8.2)) this.setCaption(told('home'));
                if (this.once('credits', CREDITS_AT) && !this.ended) {
                    this.setCaption('');
                    this.rolled = 0;
                    this.el.root.classList.add('rolling');
                }
                break;
            default:
                break;
        }
    }

    /** The names go up past the gate as the people come out of it. When the last has gone by, the last card comes up. */
    rollCredits(dt) {
        if (this.rolled < 0 || this.ended) return;
        this.rolled += dt / CREDITS_TAKE;
        // by its own height and that of the window it is seen through
        this.el.roll.style.transform = `translate3d(0, calc(${(-this.rolled).toFixed(5)} * (100% + 100cqh)), 0)`;
        if (this.rolled >= 1) this.finish();
    }

    /** Bring up the campaign's last card. The scene goes on behind it. */
    finish() {
        if (!this.active || this.ended) return;
        this.ended = true;
        this.setCaption('');
        this.el.root.classList.add('done');
        this.game.showEnd(true);
    }

    /** Keys while the scene plays: Enter or Escape brings the last card up at once. */
    onKey(e) {
        if ((e.code === 'Enter' || e.code === 'Escape') && !e.repeat && this.clock > 1.2) {
            e.preventDefault();
            this.finish();
        }
    }

    /** Something else is taking the screen (a chapter load, the title): drop the scene and what was built for it. */
    cancel() {
        this.dispose();
    }

    /** Take the scene off the stage and the screen, and let go of everyone built for it. Safe at any time. */
    dispose() {
        const g = this.game;
        this.prepSeq++;
        this.preparing = null;
        this.prepared = false;
        clearTimeout(this.captionTimer);
        for (const s of this.sounds) {
            try { s.stop(); } catch { /* already over */ }
        }
        this.sounds = [];
        if (this.pool) {
            for (const f of this.pool.heroes.values()) if (f.root.parent) f.root.parent.remove(f.root);
            for (const v of this.pool.crowd) if (v.f.root.parent) v.f.root.parent.remove(v.f.root);
        }
        this.pool = null;
        for (const a of this.arrows) if (a.mesh.parent) a.mesh.parent.remove(a.mesh);
        for (const d of this.debris) if (d.mesh.parent) d.mesh.parent.remove(d.mesh);
        this.arrows = [];
        this.debris = [];
        this.cast = [];
        this.beats = [];
        this.leaves = [];
        this.disposeFx();
        this.gateLight.intensity = 0;
        this.yardLight.intensity = 0;
        if (this.group.parent) this.group.parent.remove(this.group);
        if (this.look0) Object.assign(g.pipeline.look, this.look0);
        this.look0 = null;
        this.gate = null;
        if (this.el.root) this.el.root.className = 'finale hidden';
        const end = $('screen-end');
        if (end) end.classList.remove('over-finale');
        this.phase = 'idle';
    }

    setCaption(text) {
        const el = this.el.caption;
        if (!el) return;
        clearTimeout(this.captionTimer);
        el.classList.remove('shown');
        if (!text) return;
        // the old line fades out before the new one comes up
        this.captionTimer = setTimeout(() => {
            el.textContent = text;
            el.classList.add('shown');
        }, 420);
    }

    // =====================================================================
    // The five champions
    // =====================================================================
    start() {
        const g = this.game;
        const G = this.gate;
        const p = g.player;
        const heroes = this.pool ? this.pool.heroes : new Map();

        p.setBlocking(false);
        p.vel.set(0, 0, 0);
        p.state = 'IDLE';
        p.stateTimer = 0;
        p.playAnim('Idle', true, 1.0, 0.25);
        const cast = [{ f: p, hero: g.hero, own: true }];
        for (const hero of HEROES) {
            if (hero.id === g.hero.id) continue;
            const f = heroes.get(hero.id);
            if (f) cast.push({ f, hero, own: false });
        }
        for (const a of cast) {
            const f = a.f;
            // An archer shoots at the gate while she has arrows and her bow is out; otherwise it is the sword.
            a.melee = !(f.isArcherHero && f.bowReady);
            if (f.isArcherHero) f.setArcherCombatMode(a.melee);
            else f.setSwordSheathed(false);
            Object.assign(a, { x: f.pos.x, z: f.pos.z, yaw: f.root.rotation.y, wantYaw: f.root.rotation.y, goal: null, swing: null, shot: null, vx: 0, vz: 0, hold: 0 });
        }

        // Places: the blades in a rank before the doors, the bows behind and to either side.
        // The champion who fought the chapter stands in the middle of their own rank.
        const centred = (list) => {
            const own = list.findIndex((a) => a.own);
            if (own < 0) return list;
            const [me] = list.splice(own, 1);
            list.splice(Math.floor(list.length / 2), 0, me);
            return list;
        };
        const blades = centred(cast.filter((a) => a.melee));
        const bows = centred(cast.filter((a) => !a.melee));
        const gap = blades.length >= 4 ? 1.9 : 2.3;
        blades.forEach((a, i) => {
            const off = (i - (blades.length - 1) / 2) * gap;
            a.line = { x: G.x + off * 1.2, z: LINE_Z };
            a.door = { x: G.x + off, z: G.doorZ + DOOR_GAP };
        });
        bows.forEach((a, i) => {
            const side = bows.length === 1 ? 1 : i === 0 ? -1 : 1;
            a.line = { x: G.x + side * 5.7, z: LINE_Z + 0.9 };
            a.door = { x: G.x + side * 4.6, z: ARCHER_Z };
        });
        // Afterwards they line the way out, three to one side and two to the other.
        const sides = [[], []];
        [...cast].sort((a, b) => a.door.x - b.door.x).forEach((a, i, all) => sides[i < Math.ceil(all.length / 2) ? 0 : 1].push(a));
        sides.forEach((list, k) => {
            const s = k === 0 ? -1 : 1;
            list.sort((a, b) => (a.door.z - b.door.z) || (Number(b.own) - Number(a.own)));
            list.forEach((a, i) => {
                a.flank = { x: G.x + s * (FLANK_X + i * 0.42), z: FLANK_Z + i * FLANK_STEP, yaw: -s * 1.18 };
            });
        });

        // The others come up the road at a run; the one who fought walks over to meet them.
        const fromX = Math.min(g.camX, p.pos.x) - 14;
        let k = 0;
        for (const a of cast) {
            const f = a.f;
            if (!a.own) {
                a.x = fromX - k * 1.7;
                a.z = a.line.z + (k % 2 ? 0.9 : -0.7);
                a.yaw = a.wantYaw = Math.PI / 2;
                k++;
                f.state = 'IDLE';
                f.root.visible = true;
                this.group.add(f.root);
                this.send(a, a.line.x, a.line.z, { speed: RUN_SPEED, anim: 'Run', rate: 1.2, yaw: FACE_GATE });
            } else {
                const far = Math.hypot(a.line.x - a.x, a.line.z - a.z) > 5;
                this.send(a, a.line.x, a.line.z, { speed: far ? RUN_SPEED * 0.8 : WALK_SPEED, anim: far ? 'Run' : 'Walk', rate: far ? 1.0 : 0.78, yaw: FACE_GATE, delay: 0.5 });
            }
            this.placeActor(a);
        }
        this.cast = cast;
        this.setPhase('gather');
        g.clock.getDelta();
    }

    /** Set `a` moving to (x, z). They face the way they go, and turn to `yaw` when they get there. */
    send(a, x, z, { speed = WALK_SPEED, anim = 'Walk', rate = 1, yaw = null, delay = 0, then = null } = {}) {
        a.goal = { x, z, speed, anim, rate, yaw, delay, then, moving: false };
    }

    updateActor(a, dt) {
        const f = a.f;
        const goal = a.goal;
        a.vx = 0;
        a.vz = 0;
        if (goal) {
            if (goal.delay > 0) {
                goal.delay -= dt;
            } else {
                if (!goal.moving) {
                    goal.moving = true;
                    f.playAnim(goal.anim, true, goal.rate, 0.18);
                }
                const dx = goal.x - a.x;
                const dz = goal.z - a.z;
                const d = Math.hypot(dx, dz);
                const step = goal.speed * dt;
                if (d <= step || d < 0.02) {
                    a.x = goal.x;
                    a.z = goal.z;
                    a.goal = null;
                    if (goal.yaw !== null) a.wantYaw = goal.yaw;
                    f.playAnim('Idle', true, 1.0, 0.22);
                    if (goal.then) goal.then(a);
                } else {
                    a.vx = (dx / d) * goal.speed;
                    a.vz = (dz / d) * goal.speed;
                    a.x += a.vx * dt;
                    a.z += a.vz * dt;
                    a.wantYaw = Math.atan2(dx, dz);
                }
            }
        }
        a.yaw = turnToward(a.yaw, a.wantYaw, Math.min(1, dt * 9));

        // A blade on its way to the timber, an arrow on its way to the string.
        if (a.swing) {
            a.swing.t += dt;
            if (!a.swing.done && a.swing.t >= IMPACT_AT / SWING_RATE) {
                a.swing.done = true;
                this.strike(a, a.swing.heavy, a.swing.last);
            }
            if (a.swing.t > 2.2) a.swing = null;
        }
        if (a.shot) {
            a.shot.t += dt;
            if (!a.shot.loosed && a.shot.t >= 0.62) {
                a.shot.loosed = true;
                this.loose(a);
            }
            if (a.shot.t >= 1.05) {
                f.state = 'IDLE';
                a.shot = null;
            }
        }
        if (a.hold > 0) {
            // back to rest once the last blow has had its moment
            a.hold -= dt;
            if (a.hold <= 0 && !a.goal) f.playAnim('Idle', true, 1.0, 0.3);
        }
        f.vel.set(a.vx, 0, a.vz);
        this.placeActor(a, dt);
    }

    placeActor(a, dt = 0) {
        const f = a.f;
        f.pos.set(a.x, this.ground(a.x, a.z), a.z);
        f.root.position.copy(f.pos);
        f.currentYaw = a.yaw;
        f.root.rotation.y = a.yaw;
        f.mixer.update(dt);
        if (f.bowRig) f.updateBowAlignment(false);
        if (f.swordRig) f.updateSwordAlignment();
        if (f.cloak) f.updateCloak(dt);
    }

    ground(x, z) {
        return this.game.world.heightFn(x, z);
    }

    beginApproach() {
        const mid = this.cast.find((a) => a.own);
        for (const a of this.cast) {
            // the one who fought leads off; the rest fall in half a step behind
            this.send(a, a.door.x, a.door.z, { speed: WALK_SPEED, anim: 'Walk', rate: 0.78, yaw: FACE_GATE, delay: a === mid ? 0 : rnd(0.2, 0.42), then: (who) => this.takeStance(who) });
        }
        this.setPhase('approach');
    }

    /** At the gate: an archer turns side-on so that her drawn arrow points at the doors. */
    takeStance(a) {
        const f = a.f;
        if (a.melee) return;
        // Which way the drawn bow points, measured on the pose itself: every rig holds it a little differently.
        f.playAnim('BowShoot', false, 1.0, 0);
        f.root.rotation.y = 0;
        f.mixer.update(0);
        f.root.updateMatrixWorld(true);
        const l = f.leftHandBone ? f.root.worldToLocal(f.leftHandBone.getWorldPosition(this._a)) : this._a.set(0, 0, 1);
        const r = f.rightHandBone ? f.root.worldToLocal(f.rightHandBone.getWorldPosition(this._b)) : this._b.set(0, 0, 0);
        const aim = Math.atan2(l.x - r.x, l.z - r.z);
        // from her place to the upper middle of the doors
        const want = Math.atan2(this.gate.x - a.x, this.gate.doorZ - a.z);
        a.aimYaw = want - aim;
        a.wantYaw = a.aimYaw;
        f.root.rotation.y = a.yaw;
        f.playAnim('Idle', true, 1.0, 0.2);
    }

    // =====================================================================
    // Breaking the gate
    // =====================================================================
    beginBreaking() {
        const g = this.game;
        const blades = this.cast.filter((a) => a.melee);
        const bows = this.cast.filter((a) => !a.melee);
        const beats = [];
        // The one in the middle strikes first, then the blows go round and come faster.
        const mid = (blades.length - 1) / 2;
        const order = [...blades].sort((a, b) => Math.abs(blades.indexOf(a) - mid) - Math.abs(blades.indexOf(b) - mid));
        const count = new Map();
        const least = 0.82 / Math.max(1, order.length);     // nobody is asked to swing again before the last swing is through
        let t = 0.35;
        let gap = Math.max(least, 0.62);
        for (let k = 0; order.length && t < 5.0; k++) {
            const a = order[k % order.length];
            const n = (count.get(a) || 0) + 1;
            count.set(a, n);
            beats.push({ at: t, a, kind: ((n - 1) % 3) + 1, heavy: n % 3 === 0 });
            t += gap;
            gap = Math.max(least, gap * 0.9);
        }
        // A breath, and then all of them at once.
        const all = t + 0.8;
        for (const a of blades) beats.push({ at: all, a, kind: 3, heavy: true, last: true });
        this.breakAt = all + IMPACT_AT / SWING_RATE;
        // The archers shoot throughout, and their last arrows land with the last blow.
        bows.forEach((a, i) => {
            for (let s = 0.3 + i * 0.55; s < all - 1.2; s += 1.3) beats.push({ at: s, a, shot: true });
            beats.push({ at: this.breakAt - 0.62 - 0.22, a, shot: true });
        });
        if (!blades.length) beats.push({ at: this.breakAt, a: null, kind: 3, heavy: true, last: true });
        this.beats = beats.sort((p, q) => p.at - q.at);
        this.setPhase('breaking');
        g.sound.startBgm('boss');
    }

    swing(a, kind, heavy, last) {
        const g = this.game;
        if (!a) {
            this.breakBar();
            return;
        }
        a.f.playAnim(kind === 3 ? 'Attack3' : kind === 2 ? 'Attack2' : 'Attack1', false, SWING_RATE, 0.08);
        a.swing = { t: 0, heavy, last, done: false };
        g.sound.at(this.pan(a.x)).playSlash(heavy);
    }

    /** A blade lands on the doors. */
    strike(a, heavy, last) {
        const G = this.gate;
        const power = last ? 1 : heavy ? 0.8 : 0.55;
        this.hitDoor(a.x + rnd(-0.25, 0.25), G.ground + G.barY + rnd(-0.1, heavy ? 0.5 : 0.9), power, true);
        if (last) {
            a.hold = 1.5;
            if (this.phase === 'breaking') this.breakBar();
        }
    }

    hitDoor(x, y, power, steel) {
        const g = this.game;
        const G = this.gate;
        const at = v3(x, y, G.doorZ + 0.42);
        if (steel) g.vfx.spawnHitBurst(at, 0xffdca0, power > 0.7);
        g.vfx.burst(at, { color: 0x6e4b2c, count: Math.round(5 + power * 11), speed: 2.4 + power * 2.2, up: 2.6, gravity: 14, size: 0.055, life: 0.8, additive: false });
        if (power > 0.5) {
            // dust shaken down from the stonework over the doors
            g.vfx.glowPuff(v3(x + rnd(-1.2, 1.2), G.ground + G.height - 0.2, G.doorZ + 0.6), { color: 0xa8927c, size: 0.8, grow: 1.4, life: 1.3, rise: -1.3, opacity: 0.3, additive: false });
        }
        this.joltV += 0.42 * power;
        this.damage += power;
        this.shake(0.12 + power * 0.14, 0.035 + power * 0.085);
        this.thud(power, this.pan(x));
        if (steel && (power > 0.7 || Math.random() < 0.5)) g.sound.at(this.pan(x)).playShieldBlock();
    }

    /** An archer takes an arrow from the quiver; it flies when the string is back (see updateActor). */
    drawBow(a) {
        const f = a.f;
        if (a.aimYaw !== undefined) a.wantYaw = a.aimYaw;
        f.state = 'IDLE';
        f.playAnim('BowDraw', false, 1.05, 0.08);
        a.shot = { t: 0, loosed: false };
        this.game.sound.at(this.pan(a.x)).playBowDraw();
    }

    loose(a) {
        const g = this.game;
        const G = this.gate;
        const f = a.f;
        f.state = 'ARCHER_SHOOT';             // the string is seen to come forward empty
        f.playAnim('BowShoot', false, 1.15, 0.05);
        g.sound.at(this.pan(a.x)).playArrowRelease();
        const from = f.getArrowLaunchPoint();
        const side = Math.sign(a.x - G.x) || 1;
        const leaf = G.leaves.find((l) => l.dir === -side) || G.leaves[0];
        // high on the leaf on her own side, over the heads of those at the doors
        const to = v3(G.x + side * rnd(0.5, 3.0), G.ground + rnd(3.3, 6.3), G.doorZ + 0.14);
        const mesh = new THREE.Mesh(this.fx.arrowGeo, this.fx.arrowMat);
        mesh.castShadow = true;
        mesh.position.copy(from);
        mesh.lookAt(to);
        this.group.add(mesh);
        const dist = from.distanceTo(to);
        this.arrows.push({ mesh, from, to, leaf, t: 0, dur: dist / 30, stuck: false });
    }

    updateArrows(dt) {
        for (const ar of this.arrows) {
            if (ar.stuck) continue;
            ar.t += dt;
            const k = Math.min(1, ar.t / ar.dur);
            ar.mesh.position.lerpVectors(ar.from, ar.to, k);
            if (k >= 1) {
                // It stands in the timber and goes wherever the door goes.
                ar.stuck = true;
                ar.leaf.group.attach(ar.mesh);
                this.hitDoor(ar.to.x, ar.to.y, 0.22, false);
            }
        }
    }

    /** The last blow: the bar parts in the middle and the doors start to go. */
    breakBar() {
        const g = this.game;
        const G = this.gate;
        const mid = v3(G.x, G.ground + G.barY, G.doorZ + 0.55);
        this.slowMo = 1.05;
        g.pipeline.addFlash(0.42);
        this.shake(0.55, 0.26);
        g.sound.stopBgm();
        this.crack();
        this.thud(1.4, 0);
        this.creak(2.6);
        g.voice.trigger(g.hero, 'whirlwind', { priority: true, interrupt: true });

        // The bar is in pieces, and the brackets that held it go with it.
        const wood = g.world.envMats.wood ? g.world.envMats.wood.material : this.fx.arrowMat;
        for (const bar of G.bars) {
            bar.mesh.visible = false;
            const pieces = 3;
            for (let i = 0; i < pieces; i++) {
                const len = (bar.len / pieces) * rnd(0.7, 1.0);
                const mesh = new THREE.Mesh(this.fx.chunkGeo, wood);
                mesh.scale.set(len, rnd(0.3, 0.4), rnd(0.26, 0.34));
                mesh.castShadow = true;
                mesh.position.set(G.x + bar.side * (i + 0.5) * (bar.len / pieces), G.ground + G.barY, G.doorZ + 0.52);
                mesh.rotation.z = rnd(-0.2, 0.2);
                this.group.add(mesh);
                this.debris.push({
                    mesh,
                    vel: v3(bar.side * rnd(1.5, 4.6), rnd(2.2, 5.2), rnd(0.6, 2.6)),
                    spin: v3(rnd(-5, 5), rnd(-3, 3), rnd(-6, 6)),
                    floor: G.ground + 0.17, age: 0, rest: false,
                });
            }
        }
        for (const leaf of G.leaves) if (leaf.brackets) leaf.brackets.visible = false;
        g.vfx.spawnHitBurst(mid, 0xfff0c4, true);
        g.vfx.burst(mid, { color: 0x7a5432, count: 34, speed: 6.5, up: 4.5, gravity: 13, size: 0.085, life: 1.2, additive: false });
        g.vfx.burst(mid, { color: 0xffe2a8, count: 22, speed: 7.5, up: 4, gravity: 10, size: 0.05, life: 0.7 });
        g.vfx.glowPuff(mid, { color: 0xffe6b8, size: 1.6, grow: 3.4, life: 0.7, opacity: 0.9 });

        for (const l of this.leaves) {
            l.falling = true;
            l.theta = 0.03;
            l.omega = 0.4;
        }
        for (const a of this.cast) a.hold = Math.max(a.hold, 1.5);
        this.stageCrowd();
        this.setPhase('fall');
    }

    updateDoors(dt) {
        const G = this.gate;
        // Shut: the leaves give at the middle under each blow and spring back against the bar.
        this.joltV += (-230 * this.jolt - 13 * this.joltV) * dt;
        this.jolt += this.joltV * dt;
        const lean = Math.min(0.032, this.damage * 0.0026);
        const give = lean + Math.max(-0.01, this.jolt);
        const sag = Math.min(0.06, this.damage * 0.005);

        for (const l of this.leaves) {
            const grp = l.leaf.group;
            if (!l.falling) {
                grp.rotation.set(-give * 0.3, l.leaf.dir * give, 0);
                continue;
            }
            if (l.rest) continue;
            if (l.delay > 0) {
                l.delay -= dt;
            } else {
                l.omega += FALL_ACCEL * Math.sin(l.theta) * dt;
                l.theta += l.omega * dt;
                if (l.theta >= Math.PI / 2) {
                    l.theta = Math.PI / 2;
                    if (!l.landed) {
                        l.landed = true;
                        this.onLeafDown(l);
                    }
                    if (l.omega > 0.55) l.omega *= -0.2;      // it jumps once and lies still
                    else {
                        l.omega = 0;
                        l.rest = true;
                    }
                }
            }
            grp.rotation.set(-l.theta, l.leaf.dir * lean * Math.cos(l.theta), 0);
            grp.position.y = G.ground + 0.14 * Math.sin(l.theta);      // lying on the ground, not sunk half into it
        }
        if (this.phase !== 'breaking' && this.phase !== 'approach' && this.phase !== 'gather') return;
        for (const bar of G.bars) {
            bar.mesh.rotation.set(0, -bar.side * give, bar.side * sag);
            bar.mesh.position.z = G.doorZ + 0.52 - give * 1.5;
        }
    }

    onLeafDown(l) {
        const g = this.game;
        const G = this.gate;
        const first = !this.doorsDown;
        const dir = l.leaf.dir;
        const x0 = l.leaf.hingeX;
        // What stood in the timber is under it now, or broken off.
        for (const ar of this.arrows) if (ar.leaf === l.leaf) ar.mesh.visible = false;
        this.shake(0.7, first ? 0.34 : 0.22);
        this.boom(first ? 1 : 0.7);
        for (let i = 0; i < 9; i++) {
            const along = rnd(0.2, G.height);
            const across = rnd(-0.6, G.half + 0.6);
            g.vfx.glowPuff(v3(x0 + dir * across, G.ground + rnd(0.2, 0.7), G.doorZ - along), {
                color: 0x9c8672, size: rnd(1.5, 2.6), grow: 2.3, life: rnd(2.2, 3.4), rise: rnd(0.25, 0.6), opacity: 0.4, additive: false, delay: i * 0.02,
            });
        }
        // and a cloud of it rolls out through the gate at the champions
        for (let i = 0; i < 6; i++) {
            g.vfx.glowPuff(v3(G.x + dir * rnd(0, G.half), G.ground + rnd(0.3, 1.2), G.doorZ + rnd(0.2, 2.8)), {
                color: 0xb09a84, size: rnd(1.3, 2.1), grow: 2.6, life: rnd(1.8, 2.8), rise: 0.5, opacity: 0.3, additive: false, delay: 0.08 + i * 0.05,
            });
        }
        g.vfx.burst(v3(x0 + dir * G.half * 0.5, G.ground + 0.2, G.doorZ - G.height * 0.6), { color: 0x8d7a66, count: 26, speed: 5.5, up: 3.2, gravity: 9, size: 0.09, life: 1.2, additive: false, opacity: 0.8 });
        if (!first) return;
        this.doorsDown = true;
        g.pipeline.addFlash(0.3);
        g.vfx.spawnShockwave(v3(G.x, 0, G.doorZ - 1), 7.5, 0xffe2b4, 0.75);
        this.roar();
        this.releaseCrowd();
        this.setPhase('exodus');
    }

    updateDebris(dt) {
        for (const d of this.debris) {
            d.age += dt;
            if (!d.rest) {
                d.vel.y -= 16 * dt;
                d.mesh.position.addScaledVector(d.vel, dt);
                d.mesh.rotation.x += d.spin.x * dt;
                d.mesh.rotation.y += d.spin.y * dt;
                d.mesh.rotation.z += d.spin.z * dt;
                if (d.mesh.position.y <= d.floor && d.vel.y < 0) {
                    d.mesh.position.y = d.floor;
                    if (d.vel.y < -3) {
                        d.vel.y *= -0.28;
                        d.vel.x *= 0.5;
                        d.vel.z *= 0.5;
                        d.spin.multiplyScalar(0.4);
                    } else {
                        d.rest = true;
                        d.mesh.rotation.set(0, d.mesh.rotation.y, 0);
                    }
                }
            } else if (d.age > 3.2) {
                // kicked aside and lost underfoot: nobody runs through a beam
                const k = Math.max(0, 1 - (d.age - 3.2) / 0.8);
                d.mesh.scale.multiplyScalar(k > 0 ? Math.pow(k, dt * 6) : 0);
                if (k <= 0) d.mesh.visible = false;
            }
        }
    }

    /** After the doors are down the champions stand aside and line the way out. */
    sendToFlanks() {
        this.cast.forEach((a, i) => {
            const f = a.f;
            if (f.isArcherHero && !a.melee) a.shot = null;
            f.state = 'IDLE';
            this.send(a, a.flank.x, a.flank.z, {
                speed: 5.2, anim: 'Run', rate: 0.95, yaw: a.flank.yaw, delay: i * 0.08,
                then: (who) => {
                    // the one who fought cheers them home; the others each in their own time
                    who.f.playAnim('Cheer', true, who.own ? 1.0 : rnd(0.85, 1.1), 0.25);
                    who.f.mixer.update(who.own ? 0 : rnd(0, 1.4));
                },
            });
        });
    }

    // =====================================================================
    // The people
    // =====================================================================
    /** As the doors start to go: the first of them are standing in the yard, where they will be seen through the dust. */
    stageCrowd() {
        if (!this.pool) return;
        const G = this.gate;
        const crowd = this.pool.crowd;
        const front = Math.min(crowd.length, Math.max(6, Math.round(crowd.length * 0.34)));
        // Places beside the champions for those who stop to bless them, children first.
        const gapA = FLANK_Z + FLANK_STEP * 0.5;      // between the first and second champion of a side
        const gapB = FLANK_Z + FLANK_STEP * 1.5;
        const slots = [
            { x: -2.7, z: gapA }, { x: 2.75, z: gapA - 0.2 }, { x: -5.4, z: gapA }, { x: 5.35, z: gapA },
            { x: -5.75, z: gapB }, { x: 5.6, z: gapB }, { x: -3.1, z: 2.0 }, { x: 4.9, z: 1.6 },
        ].map((s) => ({ x: G.x + s.x, z: s.z }));
        const nStop = Math.min(slots.length, front, Math.round(crowd.length * 0.2));
        const stoppers = [...crowd.keys()].filter((i) => i < front).sort((a, b) => (crowd[a].kind === 'child' ? 0 : 1) - (crowd[b].kind === 'child' ? 0 : 1)).slice(0, nStop);
        // Ground on either side, outside the champions, where the first out turn round to watch the rest come:
        // filled from the wall outward, so nobody has to push through those already standing.
        const field = [];
        for (const s of [-1, 1]) {
            for (let c = 0; c < 4; c++) {
                for (let r = 0; r < 5; r++) {
                    field.push({ x: G.x + s * (6.9 + c * 1.15 + (r % 2) * 0.5 + rnd(-0.34, 0.34)), z: -4.3 + r * 1.42 + rnd(-0.42, 0.42), s, rank: r * 1.3 - c + rnd(0, 1.6) });
                }
            }
        }
        field.sort((a, b) => a.rank - b.rank);
        const gatherers = [...crowd.keys()].filter((i) => !stoppers.includes(i)).slice(0, Math.min(field.length, Math.round(crowd.length * 0.32)));
        crowd.forEach((v, i) => {
            v.lane = ((i * 0.618034) % 1) * 2 - 1;      // spread evenly across the gateway, in no order
            v.slot = null;
            v.spot = null;
            v.face = undefined;
            v.vx = 0;
            v.vz = 0;
            v.go = false;
            this.group.add(v.f.root);      // (until now it sat where the chapter's warm-up left it)
            if (i < front) {
                const row = Math.floor(i / 5);
                v.x = G.x + clamp(v.lane * 4.4 + rnd(-0.4, 0.4), -4.6, 4.6);
                v.z = G.doorZ - G.height - 2.2 - row * 1.5 - rnd(0, 0.9);
                v.yaw = rnd(-0.25, 0.25);
                v.state = 'wait';
                v.f.root.visible = true;
                v.f.playAnim('Idle', true, rnd(0.8, 1.1), 0);
                v.f.mixer.update(rnd(0, 2));
                this.placeVillager(v, 0);
            } else {
                v.state = 'hidden';
                v.f.root.visible = false;
            }
        });
        stoppers.forEach((i, k) => { crowd[i].slot = slots[k]; });
        gatherers.forEach((i, k) => {
            crowd[i].spot = field[k];
            crowd[i].lane = field[k].s * Math.abs(crowd[i].lane);      // they come out on their own side of the road
        });
        this.front = front;
    }

    /** The doors are down: they come. Those in sight first, then everyone from the pens, without end. */
    releaseCrowd() {
        if (!this.pool) return;
        const crowd = this.pool.crowd;
        const order = crowd.slice(0, this.front).sort((a, b) => b.z - a.z);
        order.forEach((v, k) => {
            v.go = true;
            v.delay = 0.75 + k * 0.11 + rnd(0, 0.25) - (v.kind === 'child' ? 0.3 : 0);
        });
        crowd.slice(this.front).forEach((v, k) => {
            v.state = 'queue';
            v.delay = 2.0 + k * 0.3 + rnd(0, 0.25);
        });
    }

    /** The way out for `v`: through the gateway, between the champions, and away. */
    route(v, fromPens) {
        const G = this.gate;
        const side = Math.sign(v.lane) || 1;
        const path = [];
        if (fromPens) {
            // out from behind the stockade (it starts PEN_INNER from the middle of the yard), round its inner end
            v.x = G.x + side * rnd(6.4, 12.6);
            v.z = G.penZ - rnd(1.1, 2.6);
            path.push({ x: G.x + side * rnd(3.5, 4.7), z: G.penZ - rnd(0.6, 1.4), r: 1.0 });
        }
        path.push({ x: G.x + v.lane * 2.9, z: G.doorZ - G.height + 0.6, r: 1.3 });
        path.push({ x: G.x + v.lane * 2.6, z: G.doorZ + 0.7, r: 1.0 });
        if (v.slot) {
            // down the road as far as their place, then across to it between two champions
            const sx = v.slot.x - G.x;
            const inside = Math.abs(sx) < FLANK_X - 0.4;
            path.push({ x: G.x + Math.sign(sx) * Math.min(Math.abs(sx), 2.4), z: v.slot.z - (inside ? 1.3 : 0), r: 0.7 });
            path.push({ x: v.slot.x, z: v.slot.z, r: 0.35, stop: true });
        } else if (v.spot) {
            // down the road past the last of the champions, round the end of their line, and to a place to see from
            const s = v.spot.s;
            path.push({ x: G.x + s * rnd(1.3, 2.5), z: rnd(0.6, 1.3), r: 1.0 });
            path.push({ x: G.x + s * rnd(5.6, 6.2), z: rnd(2.2, 2.9), r: 0.9 });
            path.push({ x: v.spot.x, z: v.spot.z, r: 0.35, stop: true });
        } else {
            // past the champions, keeping clear of the middle of the road, then away: on down the hill, or
            // along the road to either side. Each way ends where no view of the scene reaches (it reaches
            // further to the right, where the camera moves over for the credits).
            path.push({ x: G.x + side * (1.25 + Math.abs(v.lane) * 1.7), z: -1.4, r: 1.2 });
            const pick = Math.random();
            if (pick < 0.46) path.push({ x: G.x + side * rnd(3.5, 9.5), z: rnd(11.5, 13.5), r: 1.4 });
            else if (side < 0) path.push({ x: G.x - rnd(13, 15.5), z: rnd(0.4, 3.6), r: 1.6 });
            else path.push({ x: G.x + rnd(18, 20.5), z: rnd(0.4, 3.6), r: 1.6 });
        }
        v.path = path;
        v.wp = 0;
        v.age = 0;
        v.state = 'run';
        v.f.root.visible = true;
        v.f.playAnim(v.anim, true, v.rate, 0.18);
        if (fromPens) {
            v.yaw = Math.atan2(path[0].x - v.x, path[0].z - v.z);
            v.f.mixer.update(rnd(0, 0.6));
            this.placeVillager(v, 0);
        }
    }

    updateCrowd(dt) {
        if (!this.pool || this.phase === 'gather' || this.phase === 'approach' || this.phase === 'breaking') return;
        const G = this.gate;
        const crowd = this.pool.crowd;
        const cam = this.game.camera.position;
        for (const v of crowd) {
            switch (v.state) {
                case 'queue':
                    v.delay -= dt;
                    if (v.delay <= 0) this.route(v, true);
                    break;
                case 'wait':
                    if (v.go) {
                        v.delay -= dt;
                        if (v.delay <= 0) this.route(v, false);
                    }
                    break;
                case 'run': {
                    v.age += dt;
                    if ((v.slot || v.spot) && v.age > 13) {
                        // could not reach their place for the press: they stand where they are
                        this.arrive(v, { stop: true });
                        break;
                    }
                    let wp = v.path[v.wp];
                    let dx = wp.x - v.x;
                    let dz = wp.z - v.z;
                    let d = Math.hypot(dx, dz);
                    if (d < wp.r) {
                        if (v.wp + 1 >= v.path.length) {
                            this.arrive(v, wp);
                            break;
                        }
                        wp = v.path[++v.wp];
                        dx = wp.x - v.x;
                        dz = wp.z - v.z;
                        d = Math.hypot(dx, dz);
                    }
                    const sp = v.speed * Math.min(1, 0.35 + v.age * 1.6);
                    const k = Math.min(1, dt * 5.5);
                    v.vx += ((dx / (d || 1)) * sp - v.vx) * k;
                    v.vz += ((dz / (d || 1)) * sp - v.vz) * k;
                    v.x += v.vx * dt;
                    v.z += v.vz * dt;
                    break;
                }
                default:
                    break;
            }
        }

        // Nobody runs through anybody: the runners give way to each other, to whoever is standing, and to the camera.
        for (let i = 0; i < crowd.length; i++) {
            const a = crowd[i];
            if (a.state !== 'run') continue;
            for (let j = 0; j < crowd.length; j++) {
                if (j === i) continue;
                const b = crowd[j];
                if (b.state === 'hidden' || b.state === 'queue') continue;
                if (b.state === 'run' && j < i) continue;      // each running pair once
                const dx = a.x - b.x;
                const dz = a.z - b.z;
                const min = a.r + b.r;
                const d2 = dx * dx + dz * dz;
                if (d2 >= min * min || d2 < 1e-6) continue;
                const d = Math.sqrt(d2);
                const push = (min - d) / d;
                if (b.state === 'run') {
                    a.x += dx * push * 0.5;
                    a.z += dz * push * 0.5;
                    b.x -= dx * push * 0.5;
                    b.z -= dz * push * 0.5;
                } else {
                    a.x += dx * push;
                    a.z += dz * push;
                }
            }
            for (const h of this.cast) this.keepClear(a, h.x, h.z, 0.72 + a.r);
            if (cam.y < G.ground + 3.2) this.keepClear(a, cam.x, cam.z, 1.45);
            for (const s of [-1, 1]) this.keepClear(a, G.x + s * (G.half + 1.7), G.wallZ + 3.5, 0.9 + a.r);      // the braziers
            // the gateway is only so wide
            if (a.z < G.doorZ + 1.9 && a.z > G.wallZ - 1.6) a.x = clamp(a.x, G.x - G.half + 0.5, G.x + G.half - 0.5);
        }

        for (const v of crowd) {
            if (v.state === 'run') {
                if (v.vx * v.vx + v.vz * v.vz > 0.2) v.yaw = turnToward(v.yaw, Math.atan2(v.vx, v.vz), Math.min(1, dt * 10));
                this.placeVillager(v, dt);
            } else if (v.state === 'wait' || v.state === 'cheer') {
                if (v.face !== undefined) v.yaw = turnToward(v.yaw, v.face, Math.min(1, dt * 6));
                this.placeVillager(v, dt);
            }
        }
    }

    keepClear(v, x, z, min) {
        const dx = v.x - x;
        const dz = v.z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min || d2 < 1e-6) return;
        const d = Math.sqrt(d2);
        v.x = x + (dx / d) * min;
        v.z = z + (dz / d) * min;
    }

    arrive(v, wp) {
        if (wp.stop) {
            // Stops by the nearest champion, turns to them and gives thanks.
            let near = null;
            let best = Infinity;
            for (const h of this.cast) {
                const d = Math.hypot(h.x - v.x, h.z - v.z);
                if (d < best) {
                    best = d;
                    near = h;
                }
            }
            v.state = 'cheer';
            v.face = near ? Math.atan2(near.x - v.x, near.z - v.z) : 0;
            v.vx = 0;
            v.vz = 0;
            v.f.playAnim('Cheer', true, rnd(0.9, 1.15), 0.2);
            return;
        }
        // Out of sight: round through the pens and out again, so the gate never runs dry.
        v.state = 'queue';
        v.delay = rnd(0.3, 1.5);
        v.lane = rnd(-1, 1);
        v.f.root.visible = false;
    }

    placeVillager(v, dt) {
        const f = v.f;
        const G = this.gate;
        let y = this.ground(v.x, v.z);
        if (this.doorsDown) {
            // up and over the doors where they lie
            const along = G.doorZ - v.z;
            const inX = G.half + 0.1 - Math.abs(v.x - G.x);
            if (along > 0 && along < G.height && inX > 0) y += 0.29 * clamp(Math.min(along, G.height - along, inX) / 0.35, 0, 1);
        }
        f.pos.set(v.x, y, v.z);
        f.root.position.copy(f.pos);
        f.root.rotation.y = v.yaw;
        f.mixer.update(dt);
    }

    // =====================================================================
    // Light
    // =====================================================================
    buildFx() {
        this.disposeFx();
        const G = this.gate;
        const glowTex = (draw, cw = 64, ch = 128) => {
            const c = document.createElement('canvas');
            c.width = cw;
            c.height = ch;
            draw(c.getContext('2d'), c.width, c.height);
            const tex = new THREE.CanvasTexture(c);
            tex.colorSpace = THREE.SRGBColorSpace;
            return tex;
        };
        const additive = (map, color) => new THREE.MeshBasicMaterial({
            map, color, transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        });

        // The crack between the leaves, brighter with every blow.
        const seamTex = glowTex((ctx, w, h) => {
            const gr = ctx.createLinearGradient(0, 0, w, 0);
            gr.addColorStop(0, 'rgba(255,255,255,0)');
            gr.addColorStop(0.5, 'rgba(255,255,255,1)');
            gr.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = gr;
            ctx.fillRect(0, 0, w, h);
        });
        const seam = new THREE.Mesh(new THREE.PlaneGeometry(1, G.height - 0.5), additive(seamTex, 0xffb060));
        seam.position.set(G.x, G.ground + G.height / 2 - 0.1, G.doorZ + 0.2);
        seam.renderOrder = 4;

        // The open gateway: a breath of lit dust in it as the doors go over, no more.
        const doorTex = glowTex((ctx, w, h) => {
            const up = ctx.createLinearGradient(0, h, 0, 0);
            up.addColorStop(0, 'rgba(255,226,180,1)');
            up.addColorStop(0.45, 'rgba(255,200,140,0.6)');
            up.addColorStop(1, 'rgba(255,170,100,0.15)');
            ctx.fillStyle = up;
            ctx.fillRect(0, 0, w, h);
            // soft at the jambs
            ctx.globalCompositeOperation = 'destination-in';
            const side = ctx.createLinearGradient(0, 0, w, 0);
            side.addColorStop(0, 'rgba(0,0,0,0.15)');
            side.addColorStop(0.3, 'rgba(0,0,0,1)');
            side.addColorStop(0.7, 'rgba(0,0,0,1)');
            side.addColorStop(1, 'rgba(0,0,0,0.15)');
            ctx.fillStyle = side;
            ctx.fillRect(0, 0, w, h);
        });
        const door = new THREE.Mesh(new THREE.PlaneGeometry(G.half * 2, G.height), additive(doorTex, 0xffb870));
        door.position.set(G.x, G.ground + G.height / 2, G.wallZ - 1.4);
        door.renderOrder = 2;

        // The morning itself, low at the back of the yard: everyone who comes out comes out of it.
        const hazeTex = glowTex((ctx, w, h) => {
            ctx.translate(w / 2, h);
            ctx.scale(w / 2 / h, 1);
            const sun = ctx.createRadialGradient(0, 0, 0, 0, 0, h);
            sun.addColorStop(0, 'rgba(255,244,216,1)');
            sun.addColorStop(0.3, 'rgba(255,220,160,0.86)');
            sun.addColorStop(0.62, 'rgba(255,176,96,0.4)');
            sun.addColorStop(1, 'rgba(255,140,60,0)');
            ctx.fillStyle = sun;
            ctx.fillRect(-h, -h, h * 2, h);
        }, 128, 128);
        const hazeW = 29;
        const hazeH = 12.5;
        const haze = new THREE.Mesh(new THREE.PlaneGeometry(hazeW, hazeH), additive(hazeTex, 0xffe2b8));
        haze.position.set(G.x, G.ground + hazeH / 2 - 0.2, G.backZ + 2.4);      // well clear of the wall's face
        haze.renderOrder = 0;

        // ...and lying across the floor of the yard, brightest where it comes from.
        const floorTex = glowTex((ctx, w, h) => {
            const out = ctx.createLinearGradient(0, 0, 0, h);
            out.addColorStop(0, 'rgba(255,236,196,1)');
            out.addColorStop(0.4, 'rgba(255,206,144,0.6)');
            out.addColorStop(1, 'rgba(255,176,104,0.12)');
            ctx.fillStyle = out;
            ctx.fillRect(0, 0, w, h);
            ctx.globalCompositeOperation = 'destination-in';
            const side = ctx.createLinearGradient(0, 0, w, 0);
            side.addColorStop(0, 'rgba(0,0,0,0)');
            side.addColorStop(0.28, 'rgba(0,0,0,1)');
            side.addColorStop(0.72, 'rgba(0,0,0,1)');
            side.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = side;
            ctx.fillRect(0, 0, w, h);
        }, 64, 64);
        const floorD = G.wallZ - 1.2 - (G.backZ + 2.4);
        const floor = new THREE.Mesh(new THREE.PlaneGeometry(27, floorD).rotateX(-Math.PI / 2), additive(floorTex, 0xffd8a8));
        // (the plane's top edge, v = 1, is the far one once it lies flat: the bright end of the texture is drawn at y = 0)
        floor.position.set(G.x, G.ground + 0.05, G.backZ + 2.4 + floorD / 2);
        floor.renderOrder = 0;

        // And the light it throws on the ground before it.
        const spillTex = glowTex((ctx, w, h) => {
            const out = ctx.createLinearGradient(0, 0, 0, h);
            out.addColorStop(0, 'rgba(255,230,190,1)');
            out.addColorStop(0.35, 'rgba(255,214,160,0.5)');
            out.addColorStop(1, 'rgba(255,200,140,0)');
            ctx.fillStyle = out;
            ctx.fillRect(0, 0, w, h);
            ctx.globalCompositeOperation = 'destination-in';
            const side = ctx.createLinearGradient(0, 0, w, 0);
            side.addColorStop(0, 'rgba(0,0,0,0)');
            side.addColorStop(0.3, 'rgba(0,0,0,1)');
            side.addColorStop(0.7, 'rgba(0,0,0,1)');
            side.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = side;
            ctx.fillRect(0, 0, w, h);
        });
        const reach = 12;
        const spillGeo = new THREE.BufferGeometry();
        const near = G.half + 0.4;
        const far = G.half + 4.6;
        // near edge at the threshold (v = 1), far edge down the road (v = 0)
        spillGeo.setAttribute('position', new THREE.Float32BufferAttribute([
            -near, 0, 0, near, 0, 0, -far, 0, reach, far, 0, reach,
        ], 3));
        spillGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
        spillGeo.setIndex([0, 2, 1, 1, 2, 3]);
        const spill = new THREE.Mesh(spillGeo, additive(spillTex, 0xffcf98));
        spill.position.set(G.x, G.ground + 0.06, G.doorZ + 0.3);
        spill.renderOrder = 1;

        // One arrow, for every arrow shot: it points along +z, the way lookAt turns it.
        const shaft = new THREE.CylinderGeometry(0.017, 0.017, 1.0, 5).rotateX(Math.PI / 2);
        const head = new THREE.ConeGeometry(0.045, 0.16, 5).rotateX(Math.PI / 2).translate(0, 0, 0.56);
        const vane = new THREE.BoxGeometry(0.11, 0.004, 0.2).translate(0, 0, -0.4);
        const vane2 = new THREE.BoxGeometry(0.004, 0.11, 0.2).translate(0, 0, -0.4);
        const parts = [shaft, head, vane, vane2].map((geo) => (geo.index ? geo.toNonIndexed() : geo));
        const arrowGeo = new THREE.BufferGeometry();
        for (const name of ['position', 'normal']) {
            const all = [];
            for (const p of parts) all.push(...p.attributes[name].array);
            arrowGeo.setAttribute(name, new THREE.Float32BufferAttribute(all, 3));
        }
        for (const p of [shaft, head, vane, vane2, ...parts]) p.dispose();
        // it stands a hand deep in the timber
        arrowGeo.translate(0, 0, -0.42);
        const arrowMat = new THREE.MeshStandardMaterial({ color: 0xd9c4a0, roughness: 0.6, metalness: 0.1 });
        const chunkGeo = new THREE.BoxGeometry(1, 1, 1);

        this.group.add(seam, door, haze, floor, spill);
        this.gateLight.position.set(G.x, G.ground + 3.6, G.doorZ + 1.2);
        this.yardLight.position.set(G.x, G.ground + 5.2, G.wallZ - 9.5);
        this.fx = { seam, door, haze, floor, spill, arrowGeo, arrowMat, chunkGeo, textures: [seamTex, doorTex, hazeTex, floorTex, spillTex] };
    }

    disposeFx() {
        const fx = this.fx;
        if (!fx) return;
        for (const m of [fx.seam, fx.door, fx.haze, fx.floor, fx.spill]) {
            if (m.parent) m.parent.remove(m);
            m.geometry.dispose();
            m.material.dispose();
        }
        for (const t of fx.textures) t.dispose();
        fx.arrowGeo.dispose();
        fx.arrowMat.dispose();
        fx.chunkGeo.dispose();
        this.fx = null;
    }

    updateGlow(dt) {
        const fx = this.fx;
        const look = this.game.pipeline.look;
        if (!fx) return;
        const t = this.clock;
        if (!this.leaves.some((l) => l.falling)) {
            // shut: only the crack between the leaves
            const k = clamp(this.damage / 9, 0, 1);
            fx.seam.scale.x = 0.025 + k * 0.05 + Math.max(0, this.jolt) * 1.6;
            fx.seam.material.opacity = k * (0.85 + 0.12 * Math.sin(t * 17));
            return;
        }
        // The gateway opens from the top as the doors go over, and the day comes through.
        const open = Math.max(...this.leaves.map((l) => Math.sin(l.theta)));
        const settled = this.doorsDown ? clamp(this.t / 3.2, 0, 1) : 0;
        this.glow += ((this.doorsDown ? lerp(1, 0.4, ease(settled)) : open) - this.glow) * Math.min(1, dt * 5);
        fx.seam.material.opacity = Math.max(0, fx.seam.material.opacity - dt * 4);
        // the day behind them comes up with the doors and stays; the dust in the doorway thins away
        this.haze += ((this.doorsDown ? 1 : open) - this.haze) * Math.min(1, dt * 3.5);
        // (seen from above it would be a blank bright wall: it thins as the camera climbs, and the yard shows through)
        const high = clamp((this.cam.pos.y - this.gate.ground - 2.5) / 6.5, 0, 1);
        fx.haze.material.opacity = lerp(0.92, 0.6, high) * this.haze * (0.97 + 0.03 * Math.sin(t * 1.7));
        fx.floor.material.opacity = 0.3 * this.haze;
        fx.door.material.opacity = (this.doorsDown ? lerp(0.3, 0.07, ease(settled)) : 0.3 * open) * (0.96 + 0.04 * Math.sin(t * 2.3));
        fx.spill.material.opacity = 0.34 * this.glow;
        this.gateLight.intensity = 150 * this.glow;
        this.yardLight.intensity = 190 * this.haze;
        look.shafts = lerp(this.look0.shafts, Math.max(this.look0.shafts, 0.8), open);
        look.bloom = lerp(this.look0.bloom, this.look0.bloom + 0.22, this.glow);
    }

    // =====================================================================
    // Camera
    // =====================================================================
    shake(dur, mag) {
        if (!this.game.settings.shake) return;
        this.shakeT = Math.max(this.shakeT, dur);
        this.shakeMag = Math.max(this.shakeMag, mag);
    }

    placeCamera(dt) {
        const g = this.game;
        const G = this.gate;
        const cam = g.camera;
        const pos = this.cam.pos;
        const look = this.cam.look;
        const gx = G.x;
        const gy = G.ground;
        const t = this.t;
        const from = this.cam.fromPos;
        const fromLook = this.cam.fromLook;
        switch (this.phase) {
            case 'gather': {
                // back from the fight's own view to the whole gate, over the heads of those coming up
                const k = ease(t / 2.7);
                pos.lerpVectors(from, this._a.set(gx - 1.2, gy + 3.7, 15.4), k);
                look.lerpVectors(fromLook, this._a.set(gx, gy + 2.9, G.wallZ), k);
                pos.z -= Math.max(0, t - 2.7) * 0.3;
                break;
            }
            case 'approach': {
                // in behind them as they walk, and down, until the gate stands over everything
                const k = ease(t / 3.4);
                pos.lerpVectors(from, this._a.set(gx + 0.9, gy + 2.0, 1.6), k);
                look.lerpVectors(fromLook, this._a.set(gx, gy + 3.3, G.wallZ), k);
                break;
            }
            case 'breaking': {
                const last = this.breakAt - 1.75;
                const bow = this.cast.find((a) => !a.melee);
                if (t >= last) {
                    // low behind them for the blow that does it
                    const k = ease((t - last) / 2.2);
                    pos.set(gx + 0.25, gy + 1.15, lerp(-0.6, -1.7, k));
                    look.set(gx, gy + lerp(2.9, 3.5, k), G.doorZ);
                } else if (t < 2.1) {
                    // close in on their left, inside the brazier
                    const k = t / 2.1;
                    pos.set(gx - 4.5 + k * 0.4, gy + 1.9, -4.5);
                    look.set(gx + 0.9, gy + 1.9, G.doorZ + 0.3);
                } else if (t < 3.7 && bow) {
                    // over an archer's shoulder
                    const s = Math.sign(bow.x - gx) || 1;
                    const k = (t - 2.1) / 1.6;
                    pos.set(bow.x + s * 1.3, gy + 2.05, bow.z + 3.0 - k * 0.3);
                    look.set(gx - s * 0.6, gy + 3.0, G.doorZ);
                } else {
                    const k = (t - (bow ? 3.7 : 2.1)) / 2;
                    pos.set(gx + 5.7 - k * 0.5, gy + 1.3, -4.3);
                    look.set(gx - 0.9, gy + 2.3, G.doorZ + 0.2);
                }
                break;
            }
            case 'fall': {
                // back and down a little as the doors go over
                const k = ease(t / 2.4);
                pos.lerpVectors(from, this._a.set(gx + 0.25, gy + 1.4, 0.2), k);
                look.lerpVectors(fromLook, this._a.set(gx, gy + 3.2, G.doorZ - 2), k);
                break;
            }
            case 'exodus': {
                // in the road, as they come through the dust and past on both sides...
                const k = ease(t / 6.4);
                pos.lerpVectors(from, this._a.set(gx + 0.25, gy + 1.25, 3.4), k);
                look.lerpVectors(fromLook, this._a.set(gx, gy + 2.2, G.doorZ - 2), k);
                if (t > 5.6) {
                    // ...and then up and back over their heads, to see how many there are
                    const u = ease((t - 5.6) / 8.5);
                    const drift = Math.min(2.5, Math.max(0, t - 14.1) * 0.05);
                    pos.lerp(this._a.set(gx - 1.3, gy + 9.4 + drift, 14.6 + drift), u);
                    look.lerp(this._a.set(gx, gy + 2.6, -7), u);
                }
                // The credits have the right side of the picture to themselves: the gate goes over to the left for them.
                const room = this.rolled >= 0 && !this.ended && cam.aspect > CREDITS_ASIDE ? 1 : 0;
                this.aside += (room - this.aside) * (1 - Math.exp(-dt * 0.6));
                pos.x += this.aside * 1.2;
                look.x += this.aside * 4.2;
                break;
            }
            default:
                break;
        }

        let sx = 0;
        let sy = 0;
        if (this.shakeT > 0) {
            this.shakeT -= dt;
            const k = Math.min(1, Math.max(0, this.shakeT * 4));
            sx = (Math.random() - 0.5) * 2 * this.shakeMag * k;
            sy = (Math.random() - 0.5) * 2 * this.shakeMag * k;
            if (this.shakeT <= 0) this.shakeMag = 0;
        }
        cam.position.set(pos.x + sx, pos.y + sy, pos.z);
        cam.lookAt(look.x + sx * 0.4, look.y, look.z);
        cam.updateMatrixWorld();

        // What the rest of the engine steers by: sound placing, the fires that get a light, the hero's key light.
        g.camX = pos.x;
        let cx = 0;
        let cz = 0;
        for (const a of this.cast) {
            cx += a.x;
            cz += a.z;
        }
        const n = Math.max(1, this.cast.length);
        cx /= n;
        cz /= n;
        g.lightFocus.set(cx, gy + 1.6, cz);
        g.heroLight.position.set(cx, gy + 4.2, cz + 5.4);
        g.heroLight.intensity = 85 * ((g.world.env && g.world.env.heroLight) ?? 1);
        const lk = g.pipeline.look;
        lk.dofFocus = pos.distanceTo(this._a.set(cx, gy + 1.5, cz));
        lk.dofRange = Math.max(this.look0.dofRange, 60);
    }

    pan(x) {
        return clamp((x - this.game.camera.position.x) / 9, -1, 1) * 0.7;
    }

    // =====================================================================
    // Sound
    // =====================================================================
    /** The audio context and where an effect goes, or null when there is to be no sound. */
    audio(pan = 0) {
        const s = this.game.sound;
        if (s.muted) return null;
        s.ensureContext();
        const ctx = s.ctx;
        if (!ctx || !s.noiseBuf || !s.sfxBus) return null;
        let out = s.sfxBus;
        if (pan && ctx.createStereoPanner) {
            out = ctx.createStereoPanner();
            out.pan.value = clamp(pan, -1, 1);
            out.connect(s.sfxBus);
        }
        return { s, ctx, out, t: ctx.currentTime };
    }

    /** Steel into a thick oak door: the knock of it, and the body of the door answering. */
    thud(power, pan) {
        const a = this.audio(pan);
        if (!a) return;
        const { s, ctx, out, t } = a;
        const j = rnd(0.9, 1.1);
        const body = ctx.createOscillator();
        const bg = ctx.createGain();
        body.type = 'sine';
        body.frequency.setValueAtTime(118 * j, t);
        body.frequency.exponentialRampToValueAtTime(44, t + 0.26);
        bg.gain.setValueAtTime(Math.min(0.9, 0.5 * power), t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
        body.connect(bg).connect(out);
        body.start(t);
        body.stop(t + 0.34);

        const knock = ctx.createOscillator();
        const kg = ctx.createGain();
        knock.type = 'triangle';
        knock.frequency.setValueAtTime(250 * j, t);
        knock.frequency.exponentialRampToValueAtTime(120 * j, t + 0.09);
        kg.gain.setValueAtTime(Math.min(0.5, 0.26 * power), t);
        kg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        knock.connect(kg).connect(out);
        knock.start(t);
        knock.stop(t + 0.15);

        const src = ctx.createBufferSource();
        src.buffer = s.noiseBuf;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1300, t);
        lp.frequency.exponentialRampToValueAtTime(220, t + 0.16);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(Math.min(0.6, 0.34 * power), t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        src.connect(lp).connect(ng).connect(out);
        src.start(t, Math.random() * 0.4, 0.22);
    }

    /** The bar parting: dry, loud, and a clatter of pieces. */
    crack() {
        const a = this.audio();
        if (!a) return;
        const { s, ctx, out, t } = a;
        for (const [at, len, level, freq] of [[0, 0.11, 0.7, 1800], [0.05, 0.07, 0.4, 2600], [0.13, 0.09, 0.34, 1400], [0.24, 0.05, 0.2, 3000]]) {
            const src = ctx.createBufferSource();
            src.buffer = s.noiseBuf;
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = freq;
            bp.Q.value = 0.8;
            const gn = ctx.createGain();
            gn.gain.setValueAtTime(level, t + at);
            gn.gain.exponentialRampToValueAtTime(0.001, t + at + len);
            src.connect(bp).connect(gn).connect(out);
            src.start(t + at, Math.random() * 0.5, len + 0.02);
        }
    }

    /** Great doors going over: timber and iron complaining all the way down. */
    creak(dur) {
        const a = this.audio();
        if (!a) return;
        const { ctx, out, t } = a;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(58, t);
        o.frequency.linearRampToValueAtTime(96, t + dur * 0.6);
        o.frequency.linearRampToValueAtTime(70, t + dur);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 7;
        bp.frequency.setValueAtTime(260, t);
        bp.frequency.linearRampToValueAtTime(520, t + dur * 0.7);
        bp.frequency.linearRampToValueAtTime(300, t + dur);
        const trem = ctx.createOscillator();
        const depth = ctx.createGain();
        const gn = ctx.createGain();
        trem.frequency.value = 11;
        depth.gain.value = 0.05;
        gn.gain.setValueAtTime(0.0001, t);
        gn.gain.exponentialRampToValueAtTime(0.13, t + 0.35);
        gn.gain.setValueAtTime(0.13, t + dur * 0.75);
        gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        trem.connect(depth).connect(gn.gain);
        o.connect(bp).connect(gn).connect(out);
        o.start(t);
        trem.start(t);
        o.stop(t + dur + 0.05);
        trem.stop(t + dur + 0.05);
        this.sounds.push(o, trem);
    }

    /** Tons of oak and iron meeting the ground. */
    boom(level) {
        const a = this.audio();
        if (!a) return;
        const { s, ctx, out, t } = a;
        const drive = s.createDrive(2.2);
        drive.output.connect(out);
        const sub = ctx.createOscillator();
        const sg = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(92, t);
        sub.frequency.exponentialRampToValueAtTime(26, t + 0.9);
        sg.gain.setValueAtTime(0.85 * level, t);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
        sub.connect(sg).connect(drive.input);
        sub.start(t);
        sub.stop(t + 1.55);
        const src = ctx.createBufferSource();
        src.buffer = s.noiseBuf;
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1500, t);
        lp.frequency.exponentialRampToValueAtTime(90, t + 1.5);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.6 * level, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
        src.connect(lp).connect(ng).connect(drive.input);
        src.start(t, Math.random() * 0.4);
        src.stop(t + 1.85);
    }

    /** A great many people, all at once: it swells as they come and stays under the music. */
    roar() {
        const a = this.audio();
        if (!a) return;
        const { s, ctx, t } = a;
        const out = s.ambBus || s.sfxBus;
        const bands = [[620, 0.9, 0.085, 0.31], [1150, 1.1, 0.06, 0.47], [2100, 1.4, 0.03, 0.23]];
        for (const [freq, q, level, wobble] of bands) {
            const src = ctx.createBufferSource();
            src.buffer = s.noiseBuf;
            src.loop = true;
            src.playbackRate.value = rnd(0.8, 1.1);
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = freq;
            bp.Q.value = q;
            const gn = ctx.createGain();
            gn.gain.setValueAtTime(0.0001, t);
            gn.gain.exponentialRampToValueAtTime(level * 0.5, t + 1.6);
            gn.gain.exponentialRampToValueAtTime(level, t + 4.2);
            gn.gain.setValueAtTime(level, t + 14);
            gn.gain.exponentialRampToValueAtTime(level * 0.45, t + 22);
            // voices rise and fall
            const lfo = ctx.createOscillator();
            const depth = ctx.createGain();
            lfo.frequency.value = wobble;
            depth.gain.value = level * 0.35;
            lfo.connect(depth).connect(gn.gain);
            src.connect(bp).connect(gn).connect(out);
            src.start(t, Math.random() * 0.5);
            lfo.start(t);
            src.stop(t + 600);
            lfo.stop(t + 600);
            this.sounds.push(src, lfo);
        }
    }
}
