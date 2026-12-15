import * as THREE from 'three';
import { VirtualLight } from './render/lights.js';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { STAGES, HEROES } from './stages.js';
import { scriptureFor } from './scriptures.js';

/**
 * The night vigil between chapters.
 *
 * When a chapter is won the screen goes dark and comes up on a camp at night: the warrior
 * kneels in prayer before a small fire with their weapon set in the ground, and a scroll
 * unrolls beside them with a scripture for the fight ahead (see scriptures.js). The player
 * may send a different champion into the next chapter, who then takes the place at the fire,
 * and says Amen; the next chapter loads.
 *
 * The kneel has no motion-capture clip. It is posed on the skeleton each frame from limb
 * directions and the bones' own lengths, so it fits every champion's rig and proportions.
 */

const $ = (id) => document.getElementById(id);

const VEIL_TIME = 0.7;        // fade to black, in and out
const T_SCROLL = 0.9;         // the rolled scroll appears
const T_OPEN = 1.6;           // it unrolls
const T_WRITE = 3.0;          // the first line is written
const LINE_GAP = 0.62;        // seconds between lines (matches --line-gap in the stylesheet)
const SWAP_TIME = 0.32;       // the camp goes dark this long while one champion gives place to another

const BONE_NAMES = [
    'hips', 'spine', 'spine1', 'spine2', 'neck', 'head',
    'leftupleg', 'leftleg', 'leftfoot', 'lefttoebase', 'rightupleg', 'rightleg', 'rightfoot', 'righttoebase',
    'leftarm', 'leftforearm', 'lefthand', 'lefthandmiddle1', 'rightarm', 'rightforearm', 'righthand', 'righthandmiddle1',
];

const _rootQ = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _box = new THREE.Box3();
const _dir = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _clasp = new THREE.Vector3();
const _shoulder = new THREE.Vector3();
const _elbow = new THREE.Vector3();
const _wrist = new THREE.Vector3();
const _n = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

export class Interlude {
    /** @param {object} game the Game: its world, camera, sound and chapter flow are driven from here */
    constructor(game) {
        this.game = game;
        this.el = {
            root: $('interlude'), kicker: $('vigil-kicker'), scroll: $('vigil-scroll'),
            verse: $('vigil-verse'), ref: $('vigil-ref'), btn: $('btn-vigil'),
            heroes: $('vigil-heroes'), heroNote: $('vigil-hero-note'),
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

        this.phase = 'idle';      // idle | veil | building | show | leaving
        this.t = 0;               // time in the current phase
        this.night = 0;           // time since the camp came into view
        this.token = 0;
        this.nextStage = 0;
        this.preview = false;
        this.warrior = null;
        this.anchors = null;
        this.bones = {};
        this.base = [];
        this.drop = null;
        this.swapSeq = 0;         // counts champion changes, so a slow one cannot land after a later one
        this.swapping = false;
        this.lineCount = 0;
        this.steps = { scroll: false, open: false, write: false, ready: false };
        this.guardUntil = 0;
        this.cricketTimer = null;
        this.veilTimer = null;

        this.el.btn.addEventListener('click', () => this.advance());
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

            const f = await g.buildHeroFighter(g.hero);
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

    /** Enter, Space or the button. Pressed early it finishes the reading; pressed again it moves on. */
    advance() {
        const g = this.game;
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
        this.phase = 'leaving';
        this.t = 0;
        this.el.btn.disabled = true;
        for (const b of this.heroBtns) b.disabled = true;
        this.el.root.classList.add('veiled');
        this.el.root.classList.remove('ready');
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
        this.bones = {};
        this.base = [];
        this.drop = null;
        this.swapSeq++;
        this.swapping = false;
        this.fill.intensity = 0;
        if (this.group.parent) this.group.parent.remove(this.group);
        this.el.btn.disabled = true;
        for (const b of this.heroBtns) b.disabled = true;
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
        this.warrior = f;
        this.group.add(f.root);
        this.placeWarrior();
        this.poseKneel(0);
        this.plantWeapon();
    }

    placeWarrior() {
        const f = this.warrior;
        const { kneel, fire } = this.anchors;
        // Facing the fire, turned a little toward the camera so the bowed head and hands can be seen.
        const yaw = Math.atan2(fire.x - kneel.x, fire.z - kneel.z) - 0.34;
        f.setPosition(kneel.x, kneel.y, kneel.z);
        f.currentYaw = yaw;
        f.root.rotation.y = yaw;

        // Nothing in the hands: the bow is put away and the blade stands in the earth (see plantWeapon).
        if (f.isArcherHero) f.setArcherCombatMode(true);
        else f.setSwordSheathed(false);

        // A calm standing pose with open hands is the starting point; it is held still, and
        // the kneel is laid over it.
        f.playAnim(f.actions.has('PoseBlade') ? 'PoseBlade' : 'Idle', true, 1.0, 0);
        f.mixer.update(0.4);
        if (f.currentAction) f.currentAction.paused = true;

        this.bones = {};
        f.model.traverse((obj) => {
            if (!obj.isBone) return;
            const name = MixamoAnimRetargeter.normalizeBoneName(obj.name);
            if (BONE_NAMES.includes(name) && !this.bones[name]) this.bones[name] = obj;
        });
        this.base = Object.values(this.bones).map((bone) => [bone, bone.quaternion.clone()]);
        this.drop = null;
    }

    /** A bone's position in the warrior's own space: +z ahead, +y up, +x to their left. */
    local(bone, out) {
        return this.warrior.root.worldToLocal(bone.getWorldPosition(out));
    }

    /**
     * Kneeling on both knees, back bowed, head down, hands together before the chest.
     * @param {number} breath -1..1, the slow rise and fall of breathing
     */
    poseKneel(breath) {
        const f = this.warrior;
        const B = this.bones;
        if (!f || !B.leftupleg || !B.rightupleg) return;
        for (const [bone, q] of this.base) bone.quaternion.copy(q);
        f.model.position.set(0, this.drop === null ? 0 : -this.drop, 0);
        f.root.updateMatrixWorld(true);
        const rootQ = f.root.getWorldQuaternion(_rootQ);

        // Legs: thighs straight down to the knees, shins laid back along the ground, feet flat behind.
        for (const [side, s] of [['left', 1], ['right', -1]]) {
            f._aimBone(B[`${side}upleg`], B[`${side}leg`], _dir.set(0.13 * s, -1, 0.1), rootQ, 1);
            f._aimBone(B[`${side}leg`], B[`${side}foot`], _dir.set(0.03 * s, -0.05, -1), rootQ, 1);
            f._aimBone(B[`${side}foot`], B[`${side}toebase`], _dir.set(0, -0.15, -1), rootQ, 1);
        }

        // Back and head bowed.
        f._pitchBone(B.spine, 0.15 + breath * 0.012, rootQ);
        f._pitchBone(B.spine1, 0.08, rootQ);
        f._pitchBone(B.spine2, 0.07 + breath * 0.012, rootQ);
        f._pitchBone(B.neck, 0.18, rootQ);
        f._pitchBone(B.head, 0.27 - breath * 0.02, rootQ);

        // Hands: the wrists are brought together in front of the breastbone, fingers pointing up.
        if (B.leftarm && B.rightarm && B.leftforearm && B.rightforearm && B.lefthand && B.righthand) {
            const upper = this.local(B.leftarm, _t1).distanceTo(this.local(B.leftforearm, _t2));
            _clasp.copy(this.local(B.leftarm, _t1)).add(this.local(B.rightarm, _t2)).multiplyScalar(0.5);
            // An arm's upper length below the shoulders, and out from the chest rather than from the
            // shoulders, which the bowed back carries forward by a different amount on every build.
            if (B.spine2) _clasp.z = this.local(B.spine2, _t1).z;
            _clasp.y -= 1.0 * upper;
            _clasp.z += 0.78 * upper + breath * 0.004;
            this.reachArm('left', 1, upper, rootQ);
            this.reachArm('right', -1, upper, rootQ);
        }
        if (f.twistJoints && f.twistJoints.size) f.twistJoints.update();

        // Set the knees on the ground. Measured once: breathing does not move the legs.
        if (this.drop === null) {
            f.root.updateMatrixWorld(true);
            const shin = B.leftleg && B.leftfoot ? B.leftleg.getWorldPosition(_t1).distanceTo(B.leftfoot.getWorldPosition(_t2)) : 0.42;
            let low = Infinity;
            for (const [name, pad] of [['leftleg', 0.17], ['rightleg', 0.17], ['leftfoot', 0.12], ['rightfoot', 0.12], ['lefttoebase', 0.07], ['righttoebase', 0.07]]) {
                if (B[name]) low = Math.min(low, B[name].getWorldPosition(_t1).y - pad * shin);
            }
            this.drop = Number.isFinite(low) ? low - f.root.position.y : 0;
            f.model.position.y = -this.drop;
        }
    }

    /** Two-bone reach: bend the elbow so the wrist lands on its own side of the clasp point. */
    reachArm(side, s, unit, rootQ) {
        const f = this.warrior;
        const B = this.bones;
        const arm = B[`${side}arm`];
        const fore = B[`${side}forearm`];
        const hand = B[`${side}hand`];
        this.local(arm, _shoulder);
        const l1 = _shoulder.distanceTo(this.local(fore, _t1));
        const l2 = this.local(fore, _t1).distanceTo(this.local(hand, _t2));
        _wrist.copy(_clasp);
        _wrist.x += 0.13 * unit * s;                      // a palm's thickness to its own side
        _n.subVectors(_wrist, _shoulder);
        const dist = THREE.MathUtils.clamp(_n.length(), Math.abs(l1 - l2) + 0.005, l1 + l2 - 0.005);
        _n.normalize();
        const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
        const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
        // The elbow hangs down and out to the side.
        _pole.set(0.8 * s, -1, -0.1);
        _pole.addScaledVector(_n, -_pole.dot(_n)).normalize();
        _elbow.copy(_shoulder).addScaledVector(_n, along).addScaledVector(_pole, out);
        f._aimBone(arm, fore, _dir.subVectors(_elbow, _shoulder), rootQ, 1);
        f._aimBone(fore, hand, _dir.subVectors(_wrist, this.local(fore, _t1)), rootQ, 1);
        f._aimBone(hand, B[`${side}handmiddle1`], _dir.set(-0.16 * s, 0.9, 0.42), rootQ, 1);
    }


    /** Stand the champion's own blade (or axe) upright in the earth between them and the fire. */
    plantWeapon() {
        const f = this.warrior;
        const rig = f.swordRig;
        if (!rig || !rig.group) return;
        const grp = rig.group;
        grp.visible = true;

        // How far the weapon reaches past the grip, measured on the weapon itself.
        grp.position.set(0, 0, 0);
        grp.quaternion.identity();
        f.root.updateMatrixWorld(true);
        _m.copy(grp.matrixWorld).invert();
        const reach = new THREE.Box3();
        grp.traverse((o) => {
            if (!o.isMesh || !o.geometry) return;
            if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
            reach.union(_box.copy(o.geometry.boundingBox).applyMatrix4(_m2.multiplyMatrices(_m, o.matrixWorld)));
        });
        const tip = (reach.isEmpty() ? rig.bladeLen || 1 : reach.max.y) * grp.scale.y;

        // Point down, the cross-guard square to the camera, leaning a hand's breadth.
        _y.set(0.06, -1, -0.07).normalize();
        _x.set(1, 0, 0).addScaledVector(_y, -_y.x).normalize();
        _z.crossVectors(_x, _y);
        _q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
        grp.quaternion.copy(f.root.getWorldQuaternion(_rootQ).invert()).multiply(_q);

        // An axe rests on its head; a sword is driven in for a fifth of its length.
        const sink = rig.isAxe ? 0.03 : 0.2;
        const yaw = f.root.rotation.y;
        _t1.copy(f.root.position);
        _t1.x += Math.sin(yaw) * 0.86;
        _t1.z += Math.cos(yaw) * 0.86 + 0.16;
        _t1.y = this.game.world.heightFn(_t1.x, _t1.z) + tip * (1 - sink);
        grp.position.copy(f.root.worldToLocal(_t1));
    }

    // =====================================================================
    // Camera and light
    // =====================================================================
    placeCamera() {
        const g = this.game;
        const cam = g.camera;
        const { kneel, fire } = this.anchors;
        // With room to spare the scroll opens beside the warrior; on a narrow screen it opens above.
        const wide = cam.aspect > 1.25 && window.innerWidth > 820;
        const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
        const t = this.night;
        const push = 1 - Math.exp(-t / 16);                              // a slow move in that never quite stops
        let dist = 6.3 - 0.8 * push;
        let cx;
        let lookY;
        if (wide) {
            cx = kneel.x + 0.5 * tanHalf * dist * cam.aspect;            // the warrior a quarter of the way across
            lookY = 1.18;
        } else {
            dist = Math.max(dist, 2.1 / (tanHalf * cam.aspect));         // far enough back to hold warrior and fire
            cx = (kneel.x + fire.x) / 2;
            lookY = 1.3 + 0.2 * tanHalf * dist;                          // the camp sits in the lower part of the frame
        }
        cam.position.set(cx + Math.sin(t * 0.19) * 0.07, 1.32 + Math.sin(t * 0.15) * 0.03, kneel.z + dist);
        cam.lookAt(cx, lookY, kneel.z - 0.6);
        cam.updateMatrixWorld();
        g.lightFocus.set(kneel.x + 0.5, 1.0, kneel.z);
        g.heroLight.intensity = 0;
        this.fill.position.set(kneel.x - 0.4, 1.7, kneel.z + 3.4);
        this.fill.intensity = 15;
    }

    animate(dt) {
        this.poseKneel(Math.sin(this.night * 1.05));
        this.placeCamera();
        this.game.world.update(dt, 0);
    }

    // =====================================================================
    // Sound
    // =====================================================================
    /** Dry parchment unrolling, and the rods coming to rest. */
    playUnroll() {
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
        bp.frequency.exponentialRampToValueAtTime(3000, t + 1.2);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.085, t + 0.3);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.45);
        src.connect(bp).connect(gain).connect(s.sfxBus);
        src.start(t);
        src.stop(t + 1.48);
        for (const at of [1.3, 1.4]) {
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
