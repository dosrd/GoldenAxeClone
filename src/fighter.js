import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { BASE_HP, MELEE_DAMAGE } from './stages.js';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { refineModelMaterials, attachCharacterGear } from './characterForge.js';
import { VirtualLight, lightAsFighter } from './render/lights.js';
import { TwistJoints } from './twistJoints.js';
import { BOW_IDLE, buildBowIdleClip } from './bowIdle.js';
import { withRetry } from './loadRetry.js';
import { WorldGroup } from './lash.js';
import { edgeGlow } from './edgeGlow.js';
import { RoundKick, KICK_BONES, KICK_DUR, kickIsLive } from './roundKick.js';

const gltfLoader = new GLTFLoader();
const modelCache = new Map();

/** Loads each model file once (concurrent callers share the request) and hands out skeleton clones. */
export async function loadCachedModel(url) {
    if (!modelCache.has(url)) {
        const pending = withRetry(() => gltfLoader.loadAsync(url)).then((gltf) => gltf.scene);
        modelCache.set(url, pending);
        // A load that failed for good must not be remembered, or the chapter could never be retried.
        pending.catch(() => { if (modelCache.get(url) === pending) modelCache.delete(url); });
    }
    const scene = await modelCache.get(url);
    return SkeletonUtils.clone(scene);
}

// Shared soft radial contact-shadow texture so every fighter feels crisp and grounded on y = 0
let contactShadowTex = null;
function getContactShadowTexture() {
    if (contactShadowTex) return contactShadowTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.24)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    contactShadowTex = new THREE.CanvasTexture(c);
    return contactShadowTex;
}

const YAW_RIGHT = 1.18;       // 3/4 camera-facing right (~68 deg)
const YAW_LEFT  = -1.18;      // 3/4 camera-facing left
const YAW_BLOCK_RIGHT = 1.38; // Squared-up heroic shield guard stance (~79 deg)
const YAW_BLOCK_LEFT  = -1.38;

/**
 * Hardware-skinned fighter: the body, gear and state machine shared by the
 * player's champion, every enemy and the captives.
 * - Skeleton height normalisation (handles 100cm and 967cm rigs alike)
 * - Bone-attached gear and live two-hand weapon rigs
 * - Combat states: combo chain (slashes, with a knee or a backhand cut worked in), spin,
 *   whirlwind, kick, diving thrust, block, dash, hit / knockdown,
 *   plus the enemy-only moves the AI drives (wind-up, guard, evade, slam, roar)
 */
const BUSY_STATES = new Set([
    'DEAD', 'KNOCKDOWN', 'GET_UP', 'HIT', 'WINDUP', 'ARCHER_DRAW', 'ARCHER_SHOOT',
    'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SLAM_WINDUP', 'RECOVER', 'EVADE', 'ROAR', 'MAGIC', 'RISE', 'LEAP', 'HOLDING', 'SPECIAL',
    'FLEE', 'MOUNTED',
]);
// Broken ground (stages with a lane terrain). A rise up to TERRAIN_STEP is climbed in stride;
// anything taller is a wall until the feet are within TERRAIN_AIR_STEP of its top in a jump.
const TERRAIN_STEP = 0.42;
const TERRAIN_AIR_STEP = 0.3;
const TERRAIN_DROP = 0.5;      // a fall shorter than this is just a step down
const TERRAIN_LEAD = 0.25;     // how far ahead of the feet a rock face stops the body
const LEAP_VY = 9.6;
const LEAP_AIRTIME = (2 * LEAP_VY) / 28;
// Rising from the grave: how deep the body starts, how long the climb takes, and the pace of the clip.
const RISE_DEPTH = 1.3;
const RISE_DUR = 1.55;
const RISE_ANIM_SPEED = 1.15;
// Where an enemy takes up the recorded swings, so that the weapon comes through while the blow is live: the first
// with it already raised (the wind-up plays the raising of it), the others a little way in. In seconds of the clip.
const SWING_FROM = { ATTACK_1: 0.53, ATTACK_2: 0.36, ATTACK_3: 0.2 };
/** When the weapon comes down in the clip of the leaping blow. */
export const LEAP_BLOW = 1.19;
const KNEE_DUR = 0.38;
const BACKHAND_DUR = 0.46;
// Moves posed on the bones each frame over the idle stance, instead of played from a clip.
const POSED_STATES = new Set(['KICK', 'DIVE', 'KNEE', 'BACKHAND', 'SEATED', 'SEIZE', 'HOLDING', 'HELD', 'SPECIAL', 'MOUNTED']);
// A shot in hand is finished with the bow even if it took the last arrow; the sword comes out after it.
const MID_SHOT_STATES = new Set(['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN']);
const BOW_SWING_MS = 180;     // the hero's bow going from carried to the low ready, or back
const RENOCK_MS = 170;        // after a shot, how long before her next arrow is on the string
// Links of the attack chain: a press during any of these carries the chain on.
const CHAIN_STATES = new Set(['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'KNEE', 'BACKHAND']);
const CHAIN_SKILLS = ['KNEE', 'BACKHAND'];
const _kq = new THREE.Quaternion();
const _kq2 = new THREE.Quaternion();
const _kq3 = new THREE.Quaternion();
const _kAxisX = new THREE.Vector3(1, 0, 0);
const _kAxisY = new THREE.Vector3(0, 1, 0);
const _kv1 = new THREE.Vector3();
const _kv2 = new THREE.Vector3();
const _kv3 = new THREE.Vector3();
const _kv4 = new THREE.Vector3();
const _kv5 = new THREE.Vector3();
const _kv6 = new THREE.Vector3();
const _kdir = new THREE.Vector3();
const THRUST_DIR = new THREE.Vector3(0, 0.02, 1).normalize();

const FRICTION_STATES = new Set([
    'HIT', 'KNOCKDOWN', 'DEAD', 'BLOCK', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN',
    'GUARD', 'RECOVER', 'SLAM_WINDUP', 'ROAR', 'KICK', 'KNEE', 'BACKHAND', 'RISE', 'SPECIAL',
]);

/** A point at the lips of a body in its modelled pose, riding on the head: +Z straight out of the mouth, +Y up.
 *  A body finished by tools/meshy-bake/finish.mjs may bring its own (`Lips`); the rest go by a man's proportions. */
function markMouth(model, scale) {
    const own = model.getObjectByName('Lips');
    if (own) return own;
    let head = null;
    model.traverse((o) => { if (!head && o.isBone && MixamoAnimRetargeter.normalizeBoneName(o.name) === 'head') head = o; });
    if (!head) return null;
    model.updateMatrixWorld(true);
    const mark = new THREE.Object3D();
    head.getWorldPosition(mark.position);
    mark.position.y += 0.035 * scale;
    mark.position.z += 0.135 * scale;
    mark.updateMatrixWorld(true);
    head.attach(mark);
    return mark;
}

export class Fighter3D {
    constructor(sceneRoot, retargeter, opts) {
        this.name = opts.name;
        this.role = opts.role; // 'player' | 'melee' | 'archer' | 'mini_boss' | 'boss' | 'captive'
        this.aiProfile = opts.ai || 'grunt';
        this.epithet = opts.epithet || '';
        this.poise = opts.poise ?? 3;          // light hits absorbed before a knockdown
        this.power = opts.power ?? 1;          // damage multiplier
        this.canGuard = opts.canGuard || 0;    // chance to raise a guard against a light attack
        this.canSlam = Boolean(opts.canSlam);
        this.isArcherHero = Boolean(opts.isArcherHero);
        this.isBoss = Boolean(opts.isBoss || opts.role === 'boss');
        this.heavyKnockdown = Boolean(opts.heavyKnockdown);
        this.hasFireball = Boolean(opts.hasFireball);
        this.canThrowAxe = Boolean(opts.canThrowAxe);
        this.heavyAxe = Boolean(opts.heavyAxe);
        this.canThrowKnife = Boolean(opts.canThrowKnife);
        this.knifeColor = opts.knifeColor || 0xa8e8ff;
        this.bossMagic = opts.bossMagic || null;
        this.spawnsDogs = opts.spawnsDogs || 0;
        this.dogVariant = opts.dogVariant || 'dire';
        this.dogsSpawned = false;
        this.eliteArrows = Boolean(opts.eliteArrows);
        this.tint = opts.tint ?? 0xffffff;
        this.rises = Boolean(opts.rises);        // enters by climbing out of the ground
        this.shatters = Boolean(opts.shatters);  // breaks into loose bones when killed
        this.riseDelay = 0;
        this.riseAge = 0;
        this.riseStage = 0;
        this.pendingRiseFx = 0;                  // 1: the ground breaks, 2: the body is half out
        this.damage = opts.damage ?? MELEE_DAMAGE;
        this.meleeReach = opts.meleeReach || 0;  // how far ahead of him a blow lands, where a weapon is longer than most
        this.moves = opts.moves || null;         // a boss's blows with his own weapon (bossMoves.js)
        this.summons = opts.summons || null;     // ...and the men he can call in
        this.speed = opts.speed || 4.8;
        this.runSpeed = opts.runSpeed || this.speed * 1.5;
        this.attackFreq = opts.attackFreq ?? 4;
        this.bodyRadius = this.role === 'boss' || this.role === 'mini_boss' ? 0.90 : 0.70;

        this.root = new THREE.Group();
        this.model = sceneRoot;

        // Automatic height normalization from Hips height * Armature scale
        // (normalizes 967cm rigs like Dreyar AND 96..124cm rigs cleanly to true visual stature!)
        let hipsUnits = 100;
        let armScale = 0.01;
        this.model.traverse((obj) => {
            if (obj.name === 'Armature') {
                armScale = Math.max(0.0001, Math.abs(obj.scale.y || obj.scale.x || 0.01));
            }
            if (obj.isBone && MixamoAnimRetargeter.normalizeBoneName(obj.name) === 'hips') {
                const len = Math.max(Math.abs(obj.position.y), Math.abs(obj.position.z));
                if (len > 0.01) hipsUnits = len;
            }
        });
        const rawWorldHips = hipsUnits * armScale; // ~1.0m normal, ~9.67m Dreyar
        const normalizedScale = (1.0 / Math.max(0.25, rawWorldHips)) * (opts.scale || 1.24);
        this.model.scale.setScalar(normalizedScale);

        // Refine PBR textures (anisotropy + mipmaps + normal calibration + hero texture polish)
        this.materials = refineModelMaterials(this.model, opts.renderer, opts.tint, opts.gearPreset);

        // While the body still stands as it was modelled: where a horn is set to be blown.
        this.mouth = opts.summons ? markMouth(this.model, opts.scale || 1.24) : null;

        // Attach bespoke sculpted 3D weapons, helms, horns, capes, hero shields, or live two-hand rigs!
        const forged = attachCharacterGear(this.model, opts.gearPreset, opts.gearAccent || opts.tint || 0xd8b050, (opts.scale || 1.24) / 1.24);
        this.bowFlameGroup = forged.bowFlameGroup;
        this.bowFlameBaseScale = 1.0;
        this.bowRig = forged.bowRig;
        this.swordRig = forged.swordRig;
        this.leftHandBone = forged.leftHandBone;
        this.rightHandBone = forged.rightHandBone;
        this.leftFingerBone = forged.leftFingerBone;
        this.rightFingerBone = forged.rightFingerBone;
        this.leftForearmBone = forged.leftForearmBone;
        this.spine2Bone = forged.spine2Bone;
        this.backShield = forged.backShield;
        this.armShield = forged.armShield;
        this.armShieldBaseZ = this.armShield ? this.armShield.position.z : 0;
        this.heroBow = forged.heroBow;
        this.heroSword = forged.heroSword;
        this.hipScabbardSword = forged.hipScabbardSword;
        this.cloak = forged.cloak || null;          // boss cloaks hang with gravity instead of riding the spine
        this.gearTick = forged.gearTick || null;    // gear that moves by itself: lamps on a yoke, embers in burnt skin
        this.drape = forged.drape || null;          // a cloak of cloth
        this.stance = (this.swordRig && this.swordRig.stance) || null;   // how he holds a weapon no clip was recorded for (whipHand.js)
        this.trample = opts.trample || 0;           // what his horse does to whoever it rides down
        this.mount = null;                          // the horse he is on (cavalry.js), while his state is MOUNTED
        this.special = null;                        // the boss move he is in the middle of (bossMoves.js), while his state is SPECIAL
        if (forged.extraMaterials) {              // armour takes the hit and rage glow with the body
            for (const mat of forged.extraMaterials) this.materials.push({ mat, baseEmissive: mat.emissive.clone() });
        }
        // The big men show a wind-up, a hit or their rage along their outline instead of all over.
        this.edge = this.role === 'boss' || this.role === 'mini_boss' ? edgeGlow(this.materials.map((m) => m.mat)) : null;
        this.cloakHang = 1;
        this.gearScale = (opts.scale || 1.24) / 1.24;
        this.archerMeleeMode = false;
        // The archer hero's quiver. The game fills it at the start of a stage; with none left she fights
        // with her sword. Everyone else (the Horde's archers included) never runs out.
        this.arrows = Infinity;
        this.bowStowed = false;   // the archer hero's bow put away by the player: sword at any range, arrows kept
        this.quiverArrows = forged.quiverArrows || null;
        // How the bow is being held (0 carried, 1 low ready, 2 aimed), and the swing from one hold to the next.
        this._bowHold = -1;
        this._bowSwingAt = -1e9;
        this._bowSwingFromQ = new THREE.Quaternion();
        this._bowSwingFromDraw = 0;
        this._bowDraw = 0;
        this._arrowBackAt = 0;
        this._bowTmp = {
            lWorld: new THREE.Vector3(),
            rWorld: new THREE.Vector3(),
            fWorld: new THREE.Vector3(),
            faWorld: new THREE.Vector3(),
            lLoc: new THREE.Vector3(),
            rLoc: new THREE.Vector3(),
            faLoc: new THREE.Vector3(),
            aimDir: new THREE.Vector3(),
            side: new THREE.Vector3(),
            up: new THREE.Vector3(),
            topTip: new THREE.Vector3(),
            botTip: new THREE.Vector3(),
            nock: new THREE.Vector3(),
            segDir: new THREE.Vector3(),
            mat4: new THREE.Matrix4(),
            wantQ: new THREE.Quaternion(),
            upY: new THREE.Vector3(0, 1, 0),
        };
        this._swordTmp = {
            lWorld: new THREE.Vector3(),
            rWorld: new THREE.Vector3(),
            fWorld: new THREE.Vector3(),
            sWorld: new THREE.Vector3(),
            lLoc: new THREE.Vector3(),
            rLoc: new THREE.Vector3(),
            sLoc: new THREE.Vector3(),
            twoDir: new THREE.Vector3(),
            oneDir: new THREE.Vector3(),
            bladeY: new THREE.Vector3(),
            refOut: new THREE.Vector3(),
            flatZ: new THREE.Vector3(),
            edgeX: new THREE.Vector3(),
            rootQ: new THREE.Quaternion(),
            spineQ: new THREE.Quaternion(),
            hangQ: new THREE.Quaternion(),
            rHandQ: new THREE.Quaternion(),
            rLocalQ: new THREE.Quaternion(),
            invRLocalQ: new THREE.Quaternion(),
            mat4: new THREE.Matrix4(),
            upY: new THREE.Vector3(0, 1, 0),
        };
        // Mixamo RightHand local +X is the thumb-side grip axis; +Y extends toward fingers!
        this._swordHandLocalDir = new THREE.Vector3(0.93, 0.30, -0.18).normalize();
        this._swordCalibrated = false;
        this.isBlocking = false;
        this.blockRecoilTimer = 0;
        this.whirlwindDuration = 1.14;
        this.whirlwindBaseYaw = YAW_RIGHT;
        this.whirlwindDir = 1;
        this.whirlwindLastRev = -1;
        this.whirlwindRevPending = -1;

        this.root.add(this.model);
        if (this.bowRig) {
            this.root.add(this.bowRig.group);
        }
        if (this.swordRig) {
            const swScale = (opts.scale || 1.24) / 1.24;
            this.swordRig.group.scale.setScalar(swScale);
            this.root.add(this.swordRig.group);
        }
        // What hangs in the world rather than on the body: a lash, a ball on its chain, fire off a blade, cloth.
        const loose = [...((this.swordRig && this.swordRig.world) || []), ...(this.drape ? [this.drape.mesh] : [])];
        this.worldGear = loose.length ? new WorldGroup() : null;
        if (this.worldGear) {
            this.worldGear.add(...loose);
            this.root.add(this.worldGear);
        }

        // Soft ground contact shadow disc right beneath feet
        const shadowSize = this.bodyRadius * 2.4;
        this.contactShadow = new THREE.Mesh(
            new THREE.PlaneGeometry(shadowSize, shadowSize),
            new THREE.MeshBasicMaterial({
                map: getContactShadowTexture(),
                transparent: true,
                depthWrite: false,
            })
        );
        this.contactShadow.rotation.x = -Math.PI / 2;
        this.contactShadow.position.y = 0.018;
        this.root.add(this.contactShadow);
        lightAsFighter(this.root);

        // Retarget all 16 Mixamo mocap clips (14 melee + 2 archery) onto this cloned skeleton
        this.mixer = new THREE.AnimationMixer(this.model);
        // Twist joints (Kael's upper arms) are set from the pose of their limb bone. The mixer is advanced
        // from several places in the game, so they follow it from here rather than from each of those.
        this.twistJoints = new TwistJoints(this.model);
        if (this.twistJoints.size) {
            const advance = this.mixer.update.bind(this.mixer);
            this.mixer.update = (dt) => {
                advance(dt);
                this.twistJoints.update();
                return this.mixer;
            };
        }
        this.actions = new Map();
        const clips = retargeter.retargetAllFor(this.model, opts.model || null);
        // The archer hero stands with her bow at the low ready. No clip was captured for that: it is built.
        if (this.isArcherHero && this.bowRig && !clips.has(BOW_IDLE)) {
            const clip = buildBowIdleClip(this.model, clips);
            if (clip) clips.set(BOW_IDLE, clip);
        }
        for (const [name, clip] of clips.entries()) {
            const action = this.mixer.clipAction(clip);
            this.actions.set(name, action);
        }
        this.currentAction = null;
        this.currentAnimName = '';

        this.pos = new THREE.Vector3();
        this.vel = new THREE.Vector3();
        this.facingRight = true;
        this.currentYaw = YAW_RIGHT;

        this.maxHp = opts.hp || BASE_HP;
        this.hp = this.maxHp;
        this.lives = 3;

        this.state = 'IDLE';
        this.stateTimer = 0;
        this.attackCooldown = 0.55 + Math.random() * 0.65;
        this.fireballCooldown = 2.6 + Math.random() * 1.4;
        this.axeCooldown = 2.2 + Math.random() * 1.3;
        this.knifeCooldown = 1.9 + Math.random() * 1.2;
        this.bossMagicCooldown = 3.2 + Math.random() * 1.8;
        this.arrowCooldown = 1.4 + Math.random() * 0.9;
        this.pendingArrowFire = false;
        this.hitFlashTimer = 0;
        this.invulnTimer = 0;
        this.attackHitApplied = false;
        this.slashSpawned = false;
        this.comboQueued = false;
        // The attack chain. The slashes come in order; a knee or a backhand cut can go in between
        // them, asked for with its own key or, for a player on the attack key alone, by chance.
        this.comboStep = 0;             // slashes thrown so far in this chain
        this.comboNext = null;          // 'KNEE' | 'BACKHAND': asked for as the next link
        this.chainSkills = new Set();   // the ones already used in this chain; each goes in once
        this.chainSkillChance = this.role === 'player' ? 0.3 : 0;
        this.backhandCooldown = 0;
        this.onGround = true;
        /** @type {import('./world.js').LaneTerrain|null} set by the game on stages with rocks and pits */
        this.terrain = null;
        this.floorY = 0;          // height of the ground under the feet
        this.flankSide = opts.flankSide || 1;
        this.charging = false;
        this.chargeTimer = 0;

        this.consecutiveLightHits = 0;
        this.lastLightHitMs = 0;

        // Enemy-only move state (driven by ai.js)
        this.brain = null;
        this.enemyComboLeft = 0;
        this.pendingHeavy = false;
        this.pendingSlam = false;
        this.superArmor = false;
        this.enraged = false;
        this.slamCooldown = 4 + Math.random() * 3;
        this.guardCooldown = 0;
        this.evadeCooldown = 0;
        this.dashCooldown = 0;
        this.blockStartedAt = -1e9;
        this.removed = false;
        // Optional (fighter) => boolean, asked at the moment of death. Returning true holds
        // the death off: the fighter drops to the ground alive instead (see Game.beginBossRevive).
        this.deathWard = null;
        // Set from the difficulty when an enemy is spawned (see Game.spawnEnemyBatch).
        this.attackTempo = 1;   // >1: shorter wind-ups and quicker swings
        this.riseSpeed = 1;     // >1: less time on the ground after a knockdown

        // Kicks have no mocap clip; they are posed on these bones each frame.
        this.kickBones = {};
        this.model.traverse((obj) => {
            if (!obj.isBone) return;
            const n = MixamoAnimRetargeter.normalizeBoneName(obj.name);
            if (KICK_BONES.includes(n)) this.kickBones[n] = obj;
        });
        // The heroes' kick is measured on the body as it was modelled, so before any clip has moved it.
        this.roundKick = this.role === 'player' && KICK_BONES.every((n) => this.kickBones[n]) ? new RoundKick(this) : null;
        this.kickCooldown = 0;
        this.onAttack = null;        // called as each of the hero's attacks begins; the game counts them
        this.kickAge = 0;
        this.kickPhaseOverride = null;
        // Footwork of a posed move: where each foot was put down (world space), and working values.
        this.footPlant = {
            fresh: true, landed: false, lead: new THREE.Vector3(), rear: new THREE.Vector3(), leadY: 0, rearY: 0,
            at: new THREE.Vector3(), la: new THREE.Vector3(), ra: new THREE.Vector3(), lk: new THREE.Vector3(), rk: new THREE.Vector3(),
            tl: new THREE.Vector3(), tr: new THREE.Vector3(), lq: new THREE.Quaternion(), rq: new THREE.Quaternion(),
            inv: new THREE.Quaternion(), mi: new THREE.Matrix4(),
        };
        this._poseDt = 0;
        // A posed move can take the weapon out of the hands' keeping: 0-1, how far the blade is
        // turned to lie along bladeAim (and its flat to face bladeFlat, when that is set).
        this.bladeAimBlend = 0;
        this.bladeAim = new THREE.Vector3().copy(THRUST_DIR);
        this.bladeFlat = new THREE.Vector3();
        // ...or leave it in the off hand alone: 0-1, how far, and how far down the hilt that hand holds it.
        this.offHandHold = 0;
        this.offHandGrip = 0.2;
        // The same for a bow: 0-1, how far it is turned to point along bowAim, and how far it is canted over (radians).
        this.bowAimBlend = 0;
        this.bowAim = new THREE.Vector3(0, 0, 1);
        this.bowCant = 0;
        this.hipHeight = 1.1;

        // A boss stands out from the dark behind it: a soft light of its own colour on the camera side.
        if (this.isBoss) {
            this.auraLight = new VirtualLight(opts.auraColor || 0xffb090, 26, 7.5, 1.7);
            this.auraLight.priority = 1.4;
            this.root.add(this.auraLight);
        }

        this.playAnim('Idle', true, 1.0, 0);
        if (this.swordRig || this.bowRig) {
            this.mixer.update(0);
            if (this.swordRig) {
                if (this.swordRig.autoGrip) this.calibrateGrip();
                this.updateSwordAlignment();
            }
            if (this.bowRig) this.updateBowAlignment(false);
        }
    }

    /**
     * The two-hand lock in updateSwordAlignment is tuned to a hero's hand spacing. Big-framed
     * bosses hold a haft with their hands much further apart, so measure the spacing in the
     * guard stance and stretch the lock thresholds to match.
     */
    calibrateGrip() {
        if (!this.leftHandBone || !this.rightHandBone) return;
        this.root.updateMatrixWorld(true);
        const t = this._swordTmp;
        this._getPalmLocalPos(this.leftHandBone, this.leftFingerBone, 0.52, t.lWorld, t.fWorld, t.lLoc);
        this._getPalmLocalPos(this.rightHandBone, this.rightFingerBone, 0.52, t.rWorld, t.fWorld, t.rLoc);
        const idle = t.lLoc.distanceTo(t.rLoc);
        this.swordRig.gripScale = Math.max(1, Math.min(3.4, idle / 0.26));
    }

    /** Let a cloak hang: mostly plumb, trailing when the wearer moves, rigid on the body when it is on the ground. */
    updateCloak(dt) {
        const cloak = this.cloak;
        if (!cloak || !this.spine2Bone) return;
        const down = this.state === 'DEAD' || this.state === 'KNOCKDOWN' || this.state === 'GET_UP';
        this.cloakHang += ((down ? 0 : 1) - this.cloakHang) * Math.min(1, dt * 6);
        const t = this._swordTmp;
        this.root.getWorldQuaternion(t.rootQ);
        this.spine2Bone.getWorldQuaternion(t.spineQ);
        // Plumb, with the hem swept back a little; more at a run.
        const speed = Math.min(1, Math.hypot(this.vel.x, this.vel.z) / 6);
        const sweep = 0.1 + speed * 0.38 + Math.sin(performance.now() * 0.0021 + this.pos.x) * 0.03;
        t.hangQ.setFromAxisAngle(_kAxisX, sweep);
        t.hangQ.premultiply(t.rootQ);
        // Into the spine's frame, then part-way from the rigid pose toward the hanging one.
        t.hangQ.premultiply(t.spineQ.invert());
        cloak.quaternion.copy(cloak.userData.restQ).slerp(t.hangQ, 0.78 * this.cloakHang);
    }

    /** Move the gear that moves by itself. Comes last in a frame, when the body stands where it will be drawn. */
    tickGear(dt) {
        const weapon = this.swordRig && this.swordRig.tick;
        if (!weapon && !this.drape && !this.gearTick) return;
        this.root.updateMatrixWorld(true);
        if (this.drape) this.drape.update(dt, this.floorY, this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP');
        if (weapon) this.swordRig.tick(dt, this);
        if (this.gearTick) this.gearTick(dt, this);
    }

    /** What 'Idle' means right now: standing still with her bow out, the archer hero holds the low ready. */
    idleClip() {
        return this.isArcherHero && !this.archerMeleeMode && this.state === 'IDLE' && this.actions.has(BOW_IDLE) ? BOW_IDLE : 'Idle';
    }

    playAnim(name, loop = true, speed = 1.0, fade = 0.10) {
        if (name === 'Idle') name = this.idleClip();
        const next = this.actions.get(name) || this.actions.get('Idle');
        if (!next) return;
        if (this.currentAnimName === name && loop && this.currentAction === next) {
            next.setEffectiveTimeScale(speed);
            return;
        }
        next.reset();
        next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
        next.clampWhenFinished = !loop;
        next.setEffectiveTimeScale(speed);
        next.setEffectiveWeight(1);
        next.play();
        if (this.currentAction && this.currentAction !== next && fade > 0) {
            this.currentAction.crossFadeTo(next, fade, false);
        } else if (this.currentAction && this.currentAction !== next) {
            this.currentAction.stop();
        }
        this.currentAction = next;
        this.currentAnimName = name;
    }

    setPosition(x, y, z) {
        this.pos.set(x, y, z);
        this.root.position.copy(this.pos);
    }

    setFacingInstant(right) {
        this.facingRight = right;
        this.currentYaw = right ? YAW_RIGHT : YAW_LEFT;
        this.root.rotation.y = this.currentYaw;
    }

    isSolid() {
        return this.role !== 'captive' && this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP' && this.state !== 'RISE' && this.state !== 'HOLDING' && this.state !== 'MOUNTED';
    }

    isActiveCombatant() {
        return this.role !== 'captive' && this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP' && this.state !== 'RISE' && this.state !== 'MOUNTED';
    }

    isAlive() {
        return this.state !== 'DEAD';
    }

    isHittable() {
        if (this.invulnTimer > 0 || this.role === 'captive') return false;
        return this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP' && this.state !== 'MAGIC' && this.state !== 'RISE' && this.state !== 'MOUNTED';
    }

    /** True while the AI must leave this fighter alone to finish its current move. */
    isBusy() {
        return BUSY_STATES.has(this.state);
    }

    /**
     * Start buried and climb out of the ground. Until it is standing the fighter cannot be
     * hit, cannot act and blocks nobody. `delay` keeps it under the soil first, so a group
     * can come up one after another.
     */
    beginRise(delay = 0) {
        this.state = 'RISE';
        this.riseDelay = delay;
        this.riseAge = 0;
        this.riseStage = 0;
        this.pendingRiseFx = 0;
        this.stateTimer = delay + RISE_DUR;
        this.vel.set(0, 0, 0);
        this.model.position.y = -RISE_DEPTH;
        this.model.visible = false;
        if (this.contactShadow) this.contactShadow.visible = false;
        // Held on the first frame of the get-up (lying flat) until the climb starts.
        this.playAnim('GetUp', false, 0, 0);
    }

    updateRise(dt) {
        this.riseAge += dt;
        const t = this.riseAge - this.riseDelay;
        if (t < 0) return;
        if (this.riseStage === 0) {
            this.riseStage = 1;
            this.pendingRiseFx = 1;
            this.model.visible = true;
            if (this.currentAction) this.currentAction.setEffectiveTimeScale(RISE_ANIM_SPEED);
        }
        const k = Math.min(1, t / RISE_DUR);
        if (this.riseStage === 1 && k > 0.4) {
            this.riseStage = 2;
            this.pendingRiseFx = 2;
        }
        // Out of the earth over the first two thirds of the climb; the rest is finding its feet.
        const up = Math.min(1, k / 0.68);
        this.model.position.y = -RISE_DEPTH * (1 - up) * (1 - up);
        if (this.contactShadow) {
            this.contactShadow.visible = k > 0.25;
        }
    }

    /** Stand on the ground again after a rise (or if one is cut short). */
    endRise() {
        this.model.position.y = 0;
        this.model.visible = true;
        if (this.contactShadow) this.contactShadow.visible = true;
    }

    /**
     * Telegraphed enemy melee attack.
     * @param {object} o windup seconds, heavy (knocks down), combo (1-3 chained swings)
     */
    enemyWindup({ windup = 0.32, heavy = false, combo = 1 } = {}) {
        if (this.isBusy()) return false;
        this.charging = false;
        // Never so short that the red wind-up glow cannot be read.
        windup = Math.max(0.14, windup / this.attackTempo);
        this.state = 'WINDUP';
        this.stateTimer = windup;
        this.pendingHeavy = heavy;
        this.enemyComboLeft = Math.max(1, combo);
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim('Attack1', false, SWING_FROM.ATTACK_1 / windup, 0.07);
        return true;
    }

    /** Raise a guard that deflects light frontal hits for `dur` seconds. */
    enemyGuard(dur = 0.6) {
        if (this.isBusy()) return false;
        this.state = 'GUARD';
        this.stateTimer = dur;
        this.guardCooldown = 2.4;
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim('BlockIdle', true, 1.0, 0.06);
        return true;
    }

    isGuardingAgainst(knockDirX) {
        if (this.state !== 'GUARD') return false;
        return this.facingRight ? knockDirX < 0 : knockDirX > 0;
    }

    /** Quick hop out of reach with a few frames of invulnerability. */
    enemyEvade(dirX, dirZ = 0) {
        if (this.isBusy()) return false;
        this.state = 'EVADE';
        this.stateTimer = 0.34;
        this.evadeCooldown = 2.2;
        this.invulnTimer = Math.max(this.invulnTimer, 0.16);
        this.vel.x = dirX * 9.5;
        this.vel.z = dirZ * 5.0;
        this.playAnim('Jump', false, 2.4, 0.05);
        return true;
    }

    /** Heavy area attack: a long tell, then a shockwave around the fighter. */
    enemySlam(windup = 0.85) {
        if (this.isBusy()) return false;
        this.state = 'SLAM_WINDUP';
        this.stateTimer = windup;
        this.superArmor = true;
        this.pendingSlam = false;
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim('JumpAttack', false, LEAP_BLOW / windup, 0.08);
        return true;
    }

    /**
     * A boss's own move. `move` (see bossMoves.js) says how long it takes, how it is posed and what it looks
     * like from outside; what it does to the hero is up to the game. A blow that staggers him ends it.
     */
    enemySpecial(move) {
        if (this.isBusy()) return false;
        this.charging = false;
        this.state = 'SPECIAL';
        this.stateTimer = move.dur;
        this.special = move;
        this.kickAge = 0;
        this.superArmor = Boolean(move.armored);
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim(move.clip || 'Idle', move.loop ?? true, move.clipSpeed || 1, 0.12);
        if (move.clipFrom) this.currentAction.time = move.clipFrom;
        return true;
    }

    /** Boss phase change: brief invulnerable roar. */
    enemyRoar(dur = 1.1) {
        if (this.state === 'DEAD') return false;
        this.state = 'ROAR';
        this.stateTimer = dur;
        this.invulnTimer = Math.max(this.invulnTimer, dur);
        this.superArmor = false;
        this.vel.set(0, 0, 0);
        if (this.floorY > -5) {
            this.pos.y = this.floorY;
            this.onGround = true;
        }
        this.playAnim('Cheer', false, 1.3, 0.1);
        return true;
    }

    /**
     * Flame Archer telegraph: nocks and draws a blazing flaming arrow (`BowDraw` mocap)!
     */
    triggerArcherDraw() {
        if (this.isBusy()) return false;
        this.state = 'ARCHER_DRAW';
        this.stateTimer = this.eliteArrows ? 0.56 : 0.68;
        this.vel.x = 0;
        this.vel.z = 0;
        this.pendingArrowFire = false;
        if (this.bowFlameGroup) this.bowFlameGroup.visible = true;
        this.playAnim('BowDraw', false, 1.05, 0.08);
        return true;
    }

    setBlocking(active) {
        if (this.role !== 'player') return;
        const canBlock =
            active &&
            this.onGround &&
            !['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND', 'DASH', 'KICK', 'DIVE', 'KNEE', 'BACKHAND'].includes(this.state);

        if (canBlock) {
            if (!this.isBlocking) {
                this.isBlocking = true;
                this.blockStartedAt = performance.now();
                this.state = 'BLOCK';
                this.vel.x = 0;
                this.vel.z = 0;
                this.playAnim('BlockIdle', true, 1.0, 0.07);
            }
            if (this.backShield) this.backShield.visible = false;
            if (this.armShield) this.armShield.visible = true;
            // Prevent archer hero's left-hand bow from clipping through the raised shield while blocking!
            if (this.isArcherHero && this.heroBow) this.heroBow.visible = false;
        } else if (this.isBlocking) {
            this.isBlocking = false;
            this.blockRecoilTimer = 0;
            if (this.backShield) this.backShield.visible = true;
            if (this.armShield) this.armShield.visible = false;
            if (this.isArcherHero && this.heroBow) this.heroBow.visible = !this.archerMeleeMode;
            if (this.state === 'BLOCK') {
                this.state = 'IDLE';
                this.playAnim('Idle', true, 1.0, 0.10);
            }
        }
    }

    /**
     * Checks whether an incoming blow pushing in `knockDirX` hits the hero's
     * raised FRONT shield (`true`) or strikes their EXPOSED BACK (`false`).
     */
    canBlockFromDirection(knockDirX) {
        if (!this.isBlocking || this.state !== 'BLOCK') return false;
        // Facing right (+X): front attacks push left (knockDirX < 0).
        // Facing left  (-X): front attacks push right (knockDirX > 0).
        return this.facingRight ? knockDirX < 0 : knockDirX > 0;
    }

    onShieldBlocked(knockDirX) {
        this.blockRecoilTimer = 0.24;
        this.vel.x = knockDirX * 2.1; // Slight braced slide, zero damage!
        this.vel.z = 0;
        this.playAnim('BlockHit', false, 1.35, 0.04);
    }

    /**
     * Computes the exact closed-palm / finger grip point in `this.root` local space by
     * blending between the wrist (`handBone`) and base knuckle (`fingerBone` = HandMiddle1/Index1).
     */
    _getPalmLocalPos(handBone, fingerBone, blend, tmpWorld, tmpFinger, outLocal) {
        handBone.getWorldPosition(tmpWorld);
        if (fingerBone) {
            fingerBone.getWorldPosition(tmpFinger);
            tmpWorld.lerp(tmpFinger, blend);
        }
        outLocal.copy(tmpWorld);
        this.root.worldToLocal(outLocal);
    }

    /**
     * Exact live Two-Hand Palm-Locked Bow, Dynamic V-String, & Shelf-Aligned Arrow Rig!
     * Runs every frame (both in combat AND in the Ancient Hall of Champions):
     * - Locks the sculpted recurve bow riser dead-center inside LeftHand's closed palm
     * - Aims cleanly along the exact RightFingers -> LeftPalm draw line (or forearm-guided carry when relaxed)
     * - Pulls the 2-segment taut bowstring V straight into RightHand's drawing fingertips
     * - Aligns the 3-vane feathered arrow right across the golden arrow rest shelf above LeftHand's knuckle!
     * The hero keeps an arrow on the string for as long as she has one: standing at the low ready it lies
     * between her hands, on the move it rides the bow undrawn.
     */
    updateBowAlignment(forceAiming = false) {
        if (!this.bowRig || !this.leftHandBone || !this.rightHandBone) return;
        const rig = this.bowRig;
        if (!rig.group.visible) return;

        // Ensure animated skeleton matrices are current this frame
        this.root.updateMatrixWorld(true);
        const t = this._bowTmp;
        this._getPalmLocalPos(this.leftHandBone, this.leftFingerBone, 0.52, t.lWorld, t.fWorld, t.lLoc);
        this._getPalmLocalPos(this.rightHandBone, this.rightFingerBone, 0.66, t.rWorld, t.fWorld, t.rLoc);

        // Check whether the archer is actively drawing/aiming a shot
        const isAimPose =
            forceAiming ||
            this.currentAnimName === 'PoseArcher' ||
            this.currentAnimName === 'BowDraw' ||
            this.currentAnimName === 'BowShoot' ||
            this.state === 'ARCHER_DRAW' ||
            this.state === 'ARCHER_SHOOT' ||
            (this.isArcherHero && !this.archerMeleeMode && ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN'].includes(this.state));
        // Standing at the low ready: not aimed, but the bow lies on the line between the hands just the same.
        const isReady = !isAimPose && this.currentAnimName === BOW_IDLE;
        const handsLed = isAimPose || isReady;

        // 1. Place bow riser grip dead-center inside LeftHand closed palm
        rig.bowStave.position.copy(t.lLoc);

        // 2. Compute crisp upright aim basis (+X = aim forward, +Y = vertical bow limbs, +Z = side)
        if (handsLed) {
            t.aimDir.subVectors(t.lLoc, t.rLoc);
            if (t.aimDir.lengthSq() < 0.015) t.aimDir.set(0, 0, 1);
            else t.aimDir.normalize();
        } else {
            // Natural forearm-guided carry: blends forearm direction with forward + outward clearance
            // so the lower recurve limb NEVER clips into the archer's legs while running or idle!
            if (this.leftForearmBone) {
                this.leftForearmBone.getWorldPosition(t.faWorld);
                t.faLoc.copy(t.faWorld);
                this.root.worldToLocal(t.faLoc);
                t.aimDir.subVectors(t.lLoc, t.faLoc);
                if (t.aimDir.lengthSq() > 0.002) {
                    t.aimDir.normalize();
                    t.aimDir.set(
                        t.aimDir.x * 0.45 + 0.22,
                        Math.max(-0.22, Math.min(0.18, t.aimDir.y * 0.35 - 0.08)),
                        Math.max(0.55, t.aimDir.z * 0.45 + 0.82)
                    ).normalize();
                } else {
                    t.aimDir.set(0.24, -0.10, 0.96).normalize();
                }
            } else {
                t.aimDir.set(0.24, -0.10, 0.96).normalize();
            }
        }
        if (this.bowAimBlend > 0) t.aimDir.lerp(this.bowAim, this.bowAimBlend).normalize();
        t.side.crossVectors(t.aimDir, t.upY);
        if (t.side.lengthSq() < 0.001) t.side.set(1, 0, 0);
        else t.side.normalize();
        t.up.crossVectors(t.side, t.aimDir).normalize();
        if (this.bowAimBlend > 0) {
            t.up.applyAxisAngle(t.aimDir, this.bowCant * this.bowAimBlend);
            t.side.crossVectors(t.aimDir, t.up);
        }
        t.mat4.makeBasis(t.aimDir, t.up, t.side);
        t.wantQ.setFromRotationMatrix(t.mat4);

        // How far back the string is: at rest it sits on the line between the limb tips; held between the
        // hands it comes back to the drawing fingers.
        const justReleased = this.state === 'ARCHER_SHOOT' || (this.isArcherHero && !this.archerMeleeMode && this.attackHitApplied && ['ATTACK_1', 'ATTACK_2', 'ATTACK_3'].includes(this.state));
        // Is there an arrow on the string? Not once it has flown, and the hero's next one is not there the
        // instant the shot ends: it comes as her hands settle back (a shot chained straight on has it at once).
        const now = performance.now();
        if (justReleased) this._arrowBackAt = now + RENOCK_MS;
        const arrowOn = this.arrows > 0 && !justReleased && (isAimPose || !this.isArcherHero || now >= this._arrowBackAt);
        const drawn = handsLed && arrowOn;
        let draw = drawn ? Math.max(0.32, Math.min(0.76, t.lLoc.distanceTo(t.rLoc))) : -rig.topTipLocal.x;

        // The hero's bow swings from one hold to the next (setting off, coming to a stop) rather than
        // jumping across. A shot is never softened: aimed, the bow is exactly on the line between the hands.
        if (this.isArcherHero) {
            const hold = isAimPose ? 2 : isReady ? 1 : 0;
            if (hold !== this._bowHold) {
                const soft = this._bowHold >= 0 && hold !== 2 && this._bowHold !== 2;
                this._bowSwingAt = soft ? now : -1e9;
                this._bowSwingFromQ.copy(rig.bowStave.quaternion);
                this._bowSwingFromDraw = this._bowDraw;
                this._bowHold = hold;
            }
            const u = (now - this._bowSwingAt) / BOW_SWING_MS;
            if (u < 1) {
                const k = u * u * (3 - 2 * u);
                rig.bowStave.quaternion.slerpQuaternions(this._bowSwingFromQ, t.wantQ, k);
                draw = this._bowSwingFromDraw + (draw - this._bowSwingFromDraw) * k;
            } else {
                rig.bowStave.quaternion.copy(t.wantQ);
            }
        } else {
            rig.bowStave.quaternion.copy(t.wantQ);
        }
        this._bowDraw = draw;
        // The axes the bow has now, part-way through a swing or not.
        t.aimDir.set(1, 0, 0).applyQuaternion(rig.bowStave.quaternion);
        t.up.set(0, 1, 0).applyQuaternion(rig.bowStave.quaternion);

        // 3. Compute exact top & bottom recurve tip positions in root local space
        t.topTip.copy(rig.topTipLocal).applyQuaternion(rig.bowStave.quaternion).add(t.lLoc);
        t.botTip.copy(rig.botTipLocal).applyQuaternion(rig.bowStave.quaternion).add(t.lLoc);

        // 4. Nock point: with an arrow on the string, lifted slightly onto the golden arrow shelf!
        const shelfLift = 0.040;
        const carried = this.isArcherHero && this.role === 'player' && !['KNOCKDOWN', 'GET_UP', 'DEAD'].includes(this.state);
        const showArrow = arrowOn && (handsLed || carried);
        t.nock.copy(t.lLoc).addScaledVector(t.aimDir, -draw).addScaledVector(t.up, showArrow ? shelfLift : 0);

        // Helper to stretch a unit-height Y cylinder seamlessly from ptA to ptB
        const placeSegment = (mesh, ptA, ptB) => {
            t.segDir.subVectors(ptB, ptA);
            const len = Math.max(0.01, t.segDir.length());
            mesh.position.addVectors(ptA, ptB).multiplyScalar(0.5);
            mesh.scale.set(1, len, 1);
            mesh.quaternion.setFromUnitVectors(t.upY, t.segDir.divideScalar(len));
        };
        placeSegment(rig.stringTop, t.topTip, t.nock);
        placeSegment(rig.stringBot, t.botTip, t.nock);

        // 5. Align 3-vane Nocked Arrow dead-straight from the nock right over LeftHand's arrow shelf!
        rig.nockedArrow.visible = showArrow;
        if (showArrow) {
            rig.nockedArrow.position.copy(t.nock);
            rig.nockedArrow.quaternion.copy(rig.bowStave.quaternion);
        }
    }

    /**
     * Exact Live Two-Hand Palm-Locked Broadsword & Twin Battleaxe Alignment!
     * Runs every frame for the melee heroes and for Lyra at close range:
     * - Locks the upper hilt/haft dead-center inside RightHand's closed palm (not wrist!)
     * - Passes cleanly through LeftHand's closed palm during two-hand Idle, Walk, Run, Slashes, & Spins
     * - Smoothly hands off to RightHand's true thumb-side weapon axis during one-hand poses (Block, Dwarf_Idle, Hit)!
     */
    updateSwordAlignment(dt = 0) {
        if (!this.swordRig || !this.leftHandBone || !this.rightHandBone) return;
        const rig = this.swordRig;
        if (!rig.group.visible) return;

        this.root.updateMatrixWorld(true);
        const t = this._swordTmp;
        this._getPalmLocalPos(this.leftHandBone, this.leftFingerBone, 0.52, t.lWorld, t.fWorld, t.lLoc);
        this._getPalmLocalPos(this.rightHandBone, this.rightFingerBone, 0.52, t.rWorld, t.fWorld, t.rLoc);

        if (this.spine2Bone) {
            this.spine2Bone.getWorldPosition(t.sWorld);
        } else {
            t.sWorld.set(this.pos.x, this.pos.y + 1.35, this.pos.z);
        }
        t.sLoc.copy(t.sWorld);
        this.root.worldToLocal(t.sLoc);

        // Compute RightHand bone orientation in this.root local space
        this.root.getWorldQuaternion(t.rootQ);
        this.rightHandBone.getWorldQuaternion(t.rHandQ);
        t.rLocalQ.copy(t.rootQ).invert().multiply(t.rHandQ);

        // Measure exact palm-to-palm hilt axis (LeftPalm lower grip -> RightPalm upper grip)
        t.twoDir.subVectors(t.rLoc, t.lLoc);
        const rawDist = t.twoDir.length();
        // Compared against a hero's hand spacing; bosses are measured in calibrateGrip().
        const handDist = rawDist / (rig.gripScale || 1);
        if (rawDist > 0.04) {
            t.twoDir.divideScalar(rawDist);
        } else {
            t.twoDir.set(0, 0.7, 0.7).normalize();
        }

        // Self-calibrate RightHand-local weapon vector whenever hands are in locked 2-hand grip!
        if (!rig.oneHand && handDist >= 0.09 && handDist <= 0.38) {
            t.invRLocalQ.copy(t.rLocalQ).invert();
            t.oneDir.copy(t.twoDir).applyQuaternion(t.invRLocalQ).normalize();
            if (!this._swordCalibrated) {
                this._swordHandLocalDir.copy(t.oneDir);
                this._swordCalibrated = true;
            } else {
                this._swordHandLocalDir.lerp(t.oneDir, 0.22).normalize();
            }
        }

        // One-hand fallback direction rigidly following RightHand's thumb-side weapon axis
        t.oneDir.copy(this._swordHandLocalDir).applyQuaternion(t.rLocalQ).normalize();

        // Stay 100% locked through BOTH closed palms during 2-hand stances & swings,
        // and blend smoothly into RightHand carry whenever LeftHand separates (Block, Dwarf_Idle, follow-through)
        if (rig.oneHand) {
            t.bladeY.copy(t.oneDir);
        } else if (handDist >= 0.06 && handDist <= 0.40) {
            t.bladeY.copy(t.twoDir);
        } else if (handDist > 0.40 && handDist < 0.56) {
            const u = (handDist - 0.40) / 0.16;
            const s = u * u * (3 - 2 * u);
            t.bladeY.copy(t.twoDir).lerp(t.oneDir, s).normalize();
        } else {
            t.bladeY.copy(t.oneDir);
        }

        // Diving thrust, backhand cut: the pose says where the blade lies, whatever the hands are doing.
        if (this.bladeAimBlend > 0) t.bladeY.lerp(this.bladeAim, this.bladeAimBlend).normalize();

        // Compute crisp right-handed swing-plane orientation (edgeX = cutting edge/crossguard, bladeY = blade, flatZ = wide steel face)
        t.refOut.subVectors(t.rLoc, t.sLoc);
        if (t.refOut.lengthSq() < 0.002) t.refOut.set(0, 0, 1);
        else t.refOut.normalize();

        t.flatZ.crossVectors(t.bladeY, t.refOut);
        if (t.flatZ.lengthSq() < 0.002) {
            t.flatZ.crossVectors(t.bladeY, t.upY);
            if (t.flatZ.lengthSq() < 0.002) t.flatZ.set(1, 0, 0);
        }
        t.flatZ.normalize();
        if (rig.edges === 1) t.flatZ.negate();          // a single edge faces away from him, not his own chest
        if (this.bladeAimBlend > 0 && this.bladeFlat.lengthSq() > 0) {
            // ...and which way its flat faces, so the edge leads the cut.
            t.refOut.copy(t.flatZ).lerp(this.bladeFlat, this.bladeAimBlend);
            t.refOut.addScaledVector(t.bladeY, -t.refOut.dot(t.bladeY));
            if (t.refOut.lengthSq() > 1e-4) t.flatZ.copy(t.refOut).normalize();
        }
        t.edgeX.crossVectors(t.bladeY, t.flatZ).normalize();
        if (rig.edges) this.leadWithEdge(rig, t, dt);

        t.mat4.makeBasis(t.edgeX, t.bladeY, t.flatZ);
        rig.group.quaternion.setFromRotationMatrix(t.mat4);
        // Lock upper hilt/haft dead-center inside RightHand's closed palm!
        rig.group.position.copy(t.rLoc);
        if (this.offHandHold > 0) rig.group.position.lerp(t.lLoc.addScaledVector(t.bladeY, this.offHandGrip), this.offHandHold);
    }

    /**
     * Turns a weapon about its haft while the blow comes through, so that an edge leads and not the flat or
     * the back. Only for rigs that say how many `edges` they have: 1, or 2 (then the nearer one leads).
     */
    leadWithEdge(rig, t, dt) {
        const swing = this._swing || (this._swing = { roll: 0, head: new THREE.Vector3(), last: new THREE.Vector3(), v: new THREE.Vector3(), fresh: true });
        const { head, last, v } = swing;
        if (dt > 1e-4) {
            // How the head moves as he swings it, seen from himself
            head.copy(t.rLoc).addScaledVector(t.bladeY, rig.bladeLen * 0.8 * rig.group.scale.y);
            v.copy(head).sub(last).divideScalar(dt);
            last.copy(head);
            const speed = swing.fresh ? 0 : v.length();
            swing.fresh = false;
            // Being raised for the blow, or carried at a walk, it is left alone.
            const striking = this.state === 'ATTACK_1' || this.state === 'ATTACK_2' || this.state === 'ATTACK_3' || v.y < -0.35 * speed;
            const k = striking ? Math.min(1, Math.max(0, (speed - 5) / 6)) : 0;
            let want = k > 0 ? Math.atan2(-v.dot(t.flatZ), v.dot(t.edgeX)) : 0;
            const turn = rig.edges === 2 ? Math.PI : Math.PI * 2;
            want -= swing.roll;
            want -= Math.round(want / turn) * turn;       // the short way round
            swing.roll += want * (1 - Math.exp(-dt * (k > 0 ? 36 * k : 9)));
        }
        if (Math.abs(swing.roll) < 1e-3) return;
        const c = Math.cos(swing.roll), s = Math.sin(swing.roll);
        v.copy(t.flatZ);
        t.flatZ.multiplyScalar(c).addScaledVector(t.edgeX, s);
        t.edgeX.multiplyScalar(c).addScaledVector(v, -s);
    }

    /**
     * Returns the exact world position of the bow's arrow launch shelf (LeftHand palm!)
     * so fired arrows emerge cleanly from the sculpted recurve bow with ZERO hand offset!
     */
    getArrowLaunchPoint() {
        if (this.bowRig && this.leftHandBone) {
            this.root.updateMatrixWorld(true);
            const wp = new THREE.Vector3();
            this.leftHandBone.getWorldPosition(wp);
            if (this.leftFingerBone) {
                const fp = new THREE.Vector3();
                this.leftFingerBone.getWorldPosition(fp);
                wp.lerp(fp, 0.52);
            }
            wp.y += 0.04;
            return wp;
        }
        return this.pos.clone().add(new THREE.Vector3(this.facingRight ? 0.9 : -0.9, 1.44, 0));
    }

    /**
     * Sheathes or draws a melee hero's sword cleanly into/out of their hip scabbard
     * (used on the title screen, where the heroes stand at rest).
     */
    setSwordSheathed(sheathed) {
        if (!this.heroSword || !this.hipScabbardSword) return;
        this.heroSword.visible = !sheathed;
        this.hipScabbardSword.visible = Boolean(sheathed);
    }

    /**
     * Switches Lyra Flamebow cleanly between her Elven Ranger Sword (close-range melee)
     * and her Elven Recurve Longbow (long-range arrow combat)!
     */
    setArcherCombatMode(isMelee) {
        if (!this.isArcherHero) return;
        const melee = Boolean(isMelee) || !this.bowReady;   // an empty quiver, or a bow put away, leaves her the sword
        const changed = melee !== this.archerMeleeMode;
        this.archerMeleeMode = melee;
        if (this.heroSword) this.heroSword.visible = this.archerMeleeMode;
        if (this.hipScabbardSword) this.hipScabbardSword.visible = !this.archerMeleeMode;
        if (this.heroBow) this.heroBow.visible = !this.archerMeleeMode && !this.isBlocking;
        // Standing still, she changes stance with the weapon: sword guard up close, low ready with the bow.
        if (changed && this.state === 'IDLE' && this.currentAnimName === (melee ? BOW_IDLE : 'Idle')) {
            this.playAnim('Idle', true, 1.0, 0.16);
        }
    }

    /** Fills (or empties) the archer hero's quiver. */
    setArrows(n) {
        this.arrows = Math.max(0, n);
        if (this.quiverArrows) this.quiverArrows.visible = this.arrows > 0;
        if (this.arrows <= 0 && !this.archerMeleeMode && !MID_SHOT_STATES.has(this.state)) this.setArcherCombatMode(true);
    }

    /** The archer hero has a bow to shoot with: arrows in the quiver, and the bow not put away. */
    get bowReady() {
        return this.isArcherHero && this.arrows > 0 && !this.bowStowed;
    }

    /**
     * The player puts the archer hero's bow away, to keep her arrows for the fights that matter,
     * or takes it up again. Away, she fights with her sword at any range. A shot already on the
     * string is still loosed.
     */
    setBowStowed(on) {
        this.bowStowed = Boolean(on);
        if (this.bowStowed && !this.archerMeleeMode && !MID_SHOT_STATES.has(this.state)) this.setArcherCombatMode(true);
    }

    /** One arrow leaves the quiver for a shot. False, and nothing taken, when it is empty. */
    spendArrow() {
        if (this.arrows <= 0) return false;
        this.setArrows(this.arrows - 1);
        return true;
    }

    /** A block raised within this window of the blow landing counts as a parry. */
    isParryWindow() {
        return this.isBlocking && performance.now() - this.blockStartedAt < 190;
    }

    /** Short burst of movement with invulnerability frames. */
    triggerDash(dirX, dirZ = 0) {
        if (this.isBlocking) this.setBlocking(false);
        if (this.dashCooldown > 0 || !this.onGround) return false;
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'WHIRLWIND', 'DASH', 'KICK', 'KNEE', 'DIVE'].includes(this.state)) return false;
        const len = Math.hypot(dirX, dirZ) || 1;
        this.state = 'DASH';
        this.stateTimer = 0.30;
        this.dashCooldown = 0.75;
        this.invulnTimer = Math.max(this.invulnTimer, 0.26);
        this.comboQueued = false;
        this.vel.x = (dirX / len) * 13.5;
        this.vel.z = (dirZ / len) * 8.5;
        if (Math.abs(dirX) > 0.2) this.facingRight = dirX > 0;
        this.playAnim('Run', true, 1.9, 0.04);
        return true;
    }

    /** Round kick (roundKick.js): short reach, shoves the target away and breaks a raised guard. */
    triggerKick() {
        if (this.isBlocking) this.setBlocking(false);
        if (!this.onGround || this.kickCooldown > 0) return false;
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'DASH', 'KICK', 'DIVE', 'WHIRLWIND', 'SPIN', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'KNEE', 'BACKHAND'].includes(this.state)) return false;
        this.state = 'KICK';
        this.stateTimer = KICK_DUR;
        this.kickAge = 0;
        this.kickCooldown = 0.5;
        this.comboQueued = false;
        this.onAttack?.();
        this.vel.x = (this.facingRight ? 1 : -1) * 1.6;
        this.vel.z = 0;
        this.roundKick?.begin(this);
        this.playAnim('Idle', true, 1.0, 0.05);
        return true;
    }

    /**
     * Diving thrust: from a run the hero launches flat out, weapon levelled ahead,
     * and runs through everyone in the way. Needs a run-up.
     */
    triggerDive() {
        if (this.isBlocking) this.setBlocking(false);
        if (!this.onGround || this.kickCooldown > 0) return false;
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'DASH', 'KICK', 'DIVE', 'WHIRLWIND', 'SPIN', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'KNEE', 'BACKHAND'].includes(this.state)) return false;
        if (this.isArcherHero) this.setArcherCombatMode(true); // the archer dives sword-first
        if (this.kickBones.hips) {
            // Measured while still upright: the body pivots about this height when it goes horizontal.
            this.hipHeight = this.kickBones.hips.getWorldPosition(new THREE.Vector3()).y - this.pos.y;
        }
        this.state = 'DIVE';
        this.stateTimer = 1.2; // ends on landing
        this.kickAge = 0;
        this.kickCooldown = 1.0;
        this.comboQueued = false;
        this.onAttack?.();
        this.onGround = false;
        this.vel.y = 6.4;
        this.vel.x = (this.facingRight ? 1 : -1) * 12.5;
        this.vel.z = 0;
        this.playAnim('Idle', true, 0.0, 0.05);
        return true;
    }

    /** Knee strike: steps in close and drives a knee into the target, which doubles over where it stands. */
    triggerKnee() {
        return this.triggerSkill('KNEE');
    }

    /** Backhand cut: a one-handed reverse sweep, wide across the lanes, that also reaches whoever is close behind. */
    triggerBackhand() {
        return this.triggerSkill('BACKHAND');
    }

    /**
     * Either skill opens a chain of its own from a standstill. Asked for in the middle of a chain
     * it goes in as the next link instead, and the slashes carry on after it from where they were.
     */
    triggerSkill(skill) {
        if (this.isBlocking) this.setBlocking(false);
        if (!this.onGround) return false;
        if (CHAIN_STATES.has(this.state)) {
            if (this.state === skill || this.chainSkills.has(skill)) return false;   // once per chain
            this.comboNext = skill;
            this.comboQueued = true;
            return true;
        }
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'DASH', 'KICK', 'DIVE', 'WHIRLWIND', 'SPIN'].includes(this.state)) return false;
        if ((skill === 'KNEE' ? this.kickCooldown : this.backhandCooldown) > 0) return false;
        this.beginChain();
        this.startSkill(skill);
        return true;
    }

    startSkill(skill) {
        const knee = skill === 'KNEE';
        if (this.isArcherHero && !knee) this.setArcherCombatMode(true);   // the archer cuts with her sword
        this.state = skill;
        this.stateTimer = knee ? KNEE_DUR : BACKHAND_DUR;
        this.kickAge = 0;
        if (!knee) this.markFeet();
        this.attackHitApplied = false;
        this.slashSpawned = false;
        this.comboQueued = false;
        this.comboNext = null;
        this.chainSkills.add(skill);
        if (knee) this.kickCooldown = 0.6;
        else this.backhandCooldown = 0.8;
        this.onAttack?.();
        this.vel.x = (this.facingRight ? 1 : -1) * (knee ? 4.6 : 2.2);
        this.vel.z = 0;
        this.playAnim('Idle', true, 1.0, 0.08);
    }

    /** The next move is the first of a new chain. */
    /** Note where the feet stand (in the fighter's own space) as a stepping move begins. */
    markFeet() {
        const fp = this.footPlant;
        const b = this.kickBones;
        fp.fresh = true;
        if (!b.leftfoot || !b.rightfoot) return;
        b.leftfoot.getWorldPosition(fp.lead);
        b.rightfoot.getWorldPosition(fp.rear);
        const mi = fp.mi.copy(this.root.matrixWorld).invert();
        fp.lead.applyMatrix4(mi);
        fp.rear.applyMatrix4(mi);
    }

    beginChain() {
        this.comboStep = 0;
        this.comboNext = null;
        this.chainSkills.clear();
    }

    /**
     * The move in hand has run its course with another press waiting: start the chain's next link.
     * Returns false when the chain has nothing more to give.
     */
    continueChain() {
        const player = this.role === 'player';
        let useBow = this.isArcherHero && !this.archerMeleeMode;
        if (useBow && !this.bowReady) {
            // The last shot emptied the quiver, or the bow was put away: the chain goes on with the sword.
            this.setArcherCombatMode(true);
            useBow = false;
        }
        if (player) {
            let skill = this.comboNext && !this.chainSkills.has(this.comboNext) ? this.comboNext : null;
            // On the attack key alone, the chain now and then works a skill in between the slashes.
            if (!skill && !useBow && this.onGround && (this.state === 'ATTACK_1' || this.state === 'ATTACK_2')
                && Math.random() < this.chainSkillChance) {
                const unused = CHAIN_SKILLS.filter((s) => !this.chainSkills.has(s));
                if (unused.length) skill = unused[Math.floor(Math.random() * unused.length)];
            }
            if (skill) {
                this.startSkill(skill);
                return true;
            }
        }
        if (this.comboStep <= 0) {
            // The chain opened with a skill: the slashes start from the first.
            this.startAttack('ATTACK_1', useBow ? 'BowShoot' : 'Attack1', useBow ? 0.34 : 0.40, useBow ? 1.55 : 1.9);
        } else if (this.comboStep === 1) {
            this.startAttack('ATTACK_2', useBow ? 'BowShoot' : 'Attack2', useBow ? 0.34 : 0.42, useBow ? 1.65 : 1.9);
            if (!player) this.comboQueued = --this.enemyComboLeft > 0;
        } else if (this.comboStep === 2) {
            this.startAttack('ATTACK_3', useBow ? 'BowShoot' : 'Attack3', useBow ? 0.40 : 0.48, useBow ? 1.40 : 1.78);
            if (!player) this.enemyComboLeft = 0;
        } else if (player) {
            // After the third slash the next press unleashes the 3× 360° Whirlwind Blade Cyclone!
            this.startWhirlwind();
        } else {
            return false;
        }
        return true;
    }

    /** True while a kick, a knee or the diving thrust can connect. */
    kickActive() {
        if (this.state === 'DIVE') return this.kickAge > 0.05;
        if (this.state === 'KNEE') {
            const ph = this.kickAge / KNEE_DUR;
            return ph > 0.28 && ph < 0.66;
        }
        return this.state === 'KICK' && kickIsLive(this.kickAge);
    }

    /**
     * Where the backhand cut is live: 1 as the blade crosses the front, 2 as it comes round behind,
     * 3 where the two overlap, 0 before and after.
     */
    backhandSides() {
        if (this.state !== 'BACKHAND') return 0;
        const ph = this.kickAge / BACKHAND_DUR;
        return (ph > 0.46 && ph < 0.62 ? 1 : 0) | (ph > 0.58 && ph < 0.78 ? 2 : 0);
    }

    /** Turn `bone` by `angle` about the fighter's side-to-side axis, whatever the rig's own bone axes are. */
    _pitchBone(bone, angle, rootQ) {
        this._turnBone(bone, _kAxisX, angle, rootQ);
    }

    /** Turn `bone` by `angle` about the fighter's upright axis; positive turns it toward the off (left) side. */
    _yawBone(bone, angle, rootQ) {
        this._turnBone(bone, _kAxisY, angle, rootQ);
    }

    _turnBone(bone, axis, angle, rootQ) {
        if (!bone || !angle) return;
        _kq.setFromAxisAngle(axis, angle);
        _kq2.copy(rootQ).multiply(_kq).multiply(_kq3.copy(rootQ).invert()); // rotation in world space
        bone.parent.getWorldQuaternion(_kq);
        _kq3.copy(_kq).invert();
        bone.quaternion.premultiply(_kq3.multiply(_kq2).multiply(_kq));
    }

    /** Point `bone` so that its `child` lies along `dir` (given in the fighter's own space), blended by `k`. */
    _aimBone(bone, child, dir, rootQ, k) {
        if (!bone || !child) return;
        this._aimWorld(bone, child, _kv3.copy(dir).applyQuaternion(rootQ), k);
    }

    /** The same, with `dir` already in world space. */
    _aimWorld(bone, child, dir, k) {
        const from = bone.getWorldPosition(_kv1);
        const cur = child.getWorldPosition(_kv2).sub(from).normalize();
        const want = _kv3.copy(dir).normalize();
        _kq2.setFromUnitVectors(cur, want);
        if (k < 1) _kq2.slerp(_kq.identity(), 1 - k);
        bone.parent.getWorldQuaternion(_kq);
        _kq3.copy(_kq).invert();
        bone.quaternion.premultiply(_kq3.multiply(_kq2).multiply(_kq));
    }

    /** Bend a leg so that its ankle sits at `target`, the knee held toward `pole` (both in world space). */
    _reachLeg(upleg, shin, foot, target, pole) {
        const hip = upleg.getWorldPosition(_kv4);
        const l1 = hip.distanceTo(shin.getWorldPosition(_kv1));
        const l2 = _kv1.distanceTo(foot.getWorldPosition(_kv2));
        const to = _kv5.copy(target).sub(hip);
        // A foot put down too far off is as far as the leg goes: it trails.
        const d = Math.min(Math.max(to.length(), Math.abs(l1 - l2) + 1e-3), (l1 + l2) * 0.996);
        to.normalize();
        // The knee lies `along` the hip-to-ankle line and `out` from it, on the pole's side.
        const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
        const knee = _kv6.copy(pole).addScaledVector(to, -pole.dot(to)).normalize().multiplyScalar(out).addScaledVector(to, along);
        this._aimWorld(upleg, shin, knee, 1);
        this._aimWorld(shin, foot, _kv6.copy(hip).addScaledVector(to, d).sub(shin.getWorldPosition(_kv1)), 1);
    }

    /** Give a foot the attitude `worldQ` whatever its leg is doing, then lift its heel and turn its toes. */
    _setFoot(foot, worldQ, heel, turn, rootQ) {
        foot.parent.getWorldQuaternion(_kq);
        foot.quaternion.copy(_kq.invert()).multiply(worldQ);
        this._pitchBone(foot, heel, rootQ);
        this._yawBone(foot, turn, rootQ);
    }

    applyKickPose() {
        const b = this.kickBones;
        if (!b.rightupleg) return;
        // The mixer only rewrites a bone when its animated value changes, so start each
        // frame from the animation's own value rather than from last frame's pose.
        for (const bone of Object.values(b)) {
            const m = (this._kickMem ||= new Map());
            let rec = m.get(bone);
            if (!rec) m.set(bone, (rec = { base: bone.quaternion.clone(), written: new THREE.Quaternion(0, 0, 0, 0) }));
            if (bone.quaternion.equals(rec.written)) bone.quaternion.copy(rec.base);
            else rec.base.copy(bone.quaternion);
        }
        this._kickPosed = true;
        // Each pose sets what it needs of these; one posed move can follow another in a chain.
        this.bladeAimBlend = 0;
        this.offHandHold = 0;
        this.bowAimBlend = 0;
        this.model.rotation.x = 0;
        this.model.position.set(0, 0, 0);
        const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
        if (this.state === 'DIVE') this.poseDive(b, rootQ);
        else if (this.state === 'KNEE') this.poseKnee(b, rootQ);
        else if (this.state === 'BACKHAND') this.poseBackhand(b, rootQ);
        else if (this.state === 'SEATED') this.poseSeated(b, rootQ);
        else if (this.state === 'SEIZE' || this.state === 'HOLDING') this.poseSeize(b, rootQ, this.state === 'HOLDING');
        else if (this.state === 'HELD') this.poseHeld(b, rootQ);
        else if (this.state === 'SPECIAL') this.special.pose(b, rootQ, this);
        else if (this.state === 'MOUNTED' && this.mount) this.mount.pose(b, rootQ, this);
        else if (this.state !== 'KICK' && this.stance) this.stance.pose(b, rootQ, this);
        // Last, and for a moment longer than the kick itself: it goes over into whatever he does next.
        if (this.roundKick?.on) this.roundKick.pose(this, this._poseDt);
        for (const [bone, rec] of this._kickMem) rec.written.copy(bone.quaternion);
    }

    /** On a wagon's bench with the reins in hand (see caravan.js). `whip` (0-1) runs through one crack of the whip. */
    poseSeated(b, rootQ) {
        const v = _kdir;
        const ph = this.whip ?? 1;
        const ease = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
        const up = ease(ph / 0.36) * (1 - ease((ph - 0.4) / 0.14));                  // the arm goes back over the shoulder
        const out = ease((ph - 0.4) / 0.14) * (1 - ease((ph - 0.62) / 0.38));       // and snaps forward
        this._pitchBone(b.spine, 0.16 - 0.2 * up + 0.16 * out, rootQ);
        this._aimBone(b.leftupleg, b.leftleg, v.set(0.2, -0.1, 1), rootQ, 1);
        this._aimBone(b.rightupleg, b.rightleg, v.set(-0.2, -0.1, 1), rootQ, 1);
        this._aimBone(b.leftleg, b.leftfoot, v.set(0.03, -1, 0.3), rootQ, 1);
        this._aimBone(b.rightleg, b.rightfoot, v.set(-0.03, -1, 0.3), rootQ, 1);
        this._aimBone(b.leftarm, b.leftforearm, v.set(0.24, -0.86, 0.42), rootQ, 1);
        this._aimBone(b.leftforearm, b.lefthand, v.set(-0.22, 0.12, 1), rootQ, 1);
        const rest = 1 - up - out;
        this._aimBone(b.rightarm, b.rightforearm, v.set(-0.24 - 0.2 * up, -0.86 * rest + 0.9 * up + 0.2 * out, 0.42 * rest - 0.25 * up + out), rootQ, 1);
        this._aimBone(b.rightforearm, b.righthand, v.set(0.22 * rest - 0.05 * up, 0.12 * rest + 0.75 * up - 0.05 * out, rest - 0.7 * up + out), rootQ, 1);
    }

    /** A guard's arms: held out wide for the hero as he runs in, then locked round him (see grapple.js). */
    poseSeize(b, rootQ, holding) {
        const v = _kdir;
        if (!holding) {
            this._pitchBone(b.spine, 0.22, rootQ);
            this._aimBone(b.leftarm, b.leftforearm, v.set(0.62, 0.02, 1), rootQ, 1);
            this._aimBone(b.rightarm, b.rightforearm, v.set(-0.62, 0.02, 1), rootQ, 1);
            this._aimBone(b.leftforearm, b.lefthand, v.set(-0.12, 0.3, 1), rootQ, 1);
            this._aimBone(b.rightforearm, b.righthand, v.set(0.12, 0.3, 1), rootQ, 1);
            return;
        }
        const s = this.strain || 0;
        const sway = Math.sin(this.kickAge * 9) * (0.05 + 0.16 * s);
        this._pitchBone(b.spine, -0.16 + 0.22 * s, rootQ);       // leaning back with the weight, bent over it when it fights
        this._yawBone(b.spine, sway, rootQ);
        this._aimBone(b.leftarm, b.leftforearm, v.set(0.42, -0.42, 0.85), rootQ, 1);
        this._aimBone(b.rightarm, b.rightforearm, v.set(-0.42, -0.3, 0.85), rootQ, 1);
        this._aimBone(b.leftforearm, b.lefthand, v.set(-0.95, 0.05, 0.42), rootQ, 1);
        this._aimBone(b.rightforearm, b.righthand, v.set(0.95, 0.02, 0.5), rootQ, 1);
    }

    /** The hero with a guard's arms round him: elbows pinned, wrenching from side to side with every press. */
    poseHeld(b, rootQ) {
        const v = _kdir;
        const s = this.strain || 0;
        const turn = Math.sin(this.kickAge * 9) * (0.08 + 0.34 * s);
        this._pitchBone(b.spine, -0.12 - 0.12 * s, rootQ);
        this._yawBone(b.spine, turn, rootQ);
        this._pitchBone(b.head, -0.22 - 0.2 * s, rootQ);
        this._aimBone(b.leftarm, b.leftforearm, v.set(0.3, -1, 0.22 + 0.2 * s), rootQ, 1);
        this._aimBone(b.rightarm, b.rightforearm, v.set(-0.3, -1, 0.1 - 0.2 * s), rootQ, 1);
        this._aimBone(b.leftforearm, b.lefthand, v.set(-0.5, 0.62, 0.62), rootQ, 1);      // a hand at the arms about his chest
        this._aimBone(b.rightforearm, b.righthand, v.set(-0.12, -0.5, 0.85), rootQ, 1);
        this._pitchBone(b.leftupleg, -0.5 * s, rootQ);
        this._pitchBone(b.leftleg, 0.7 * s, rootQ);
        this.bladeAim.set(-0.3, -0.62, 0.72).normalize();                                 // the weapon hangs in the pinned hand
        this.bladeFlat.set(0, 0, 0);
        this.bladeAimBlend = 1;
    }

    /** Knee driven up and in ahead of the body, the hips behind it, hands and hilt lifted clear. */
    poseKnee(b, rootQ) {
        const ph = this.kickPhaseOverride ?? Math.min(1, this.kickAge / KNEE_DUR);
        // Up fast, held through the strike, down again.
        const up = ph < 0.3 ? ph / 0.3 : ph < 0.62 ? 1 : Math.max(0, 1 - (ph - 0.62) / 0.38);
        const k = up * up * (3 - 2 * up);
        const v = _kdir;
        this._pitchBone(b.spine, -0.3 * k, rootQ);                                      // shoulders back, hips in
        this._aimBone(b.rightupleg, b.rightleg, v.set(-0.1, 0.42, 1), rootQ, k);        // thigh above level
        this._aimBone(b.rightleg, b.rightfoot, v.set(-0.08, -1, -0.35), rootQ, k);      // shin folded under it
        this._pitchBone(b.rightfoot, 0.5 * k, rootQ);                                   // toes pointed down
        this._pitchBone(b.rightarm, -0.4 * k, rootQ);
        this._pitchBone(b.leftarm, -0.4 * k, rootQ);
        this.model.position.set(0, 0.08 * k, 0);                                        // up off the standing heel
    }

    /**
     * One-handed reverse cut. The blade is wound back over the off shoulder, then swept flat across
     * the front and on round behind the sword side, the body unwinding with it.
     */
    poseBackhand(b, rootQ) {
        const ph = this.kickPhaseOverride ?? Math.min(1, this.kickAge / BACKHAND_DUR);
        // k: how far the pose has taken over from the stance. s: how far through the sweep.
        const k = ph < 0.2 ? ph / 0.2 : ph < 0.74 ? 1 : Math.max(0, 1 - (ph - 0.74) / 0.26);
        const u = ph < 0.26 ? 0 : ph < 0.7 ? (ph - 0.26) / 0.44 : 1;
        const s = u * u * (3 - 2 * u);
        const whip = Math.pow(s, 1.3);     // the blade trails the arm, then comes through past it
        // Headings about the upright axis, from straight ahead: positive is the off side, negative the sword side.
        // The elbow never bends backwards (the forearm stays on the off side of the upper arm);
        // it is the wrist that lets the blade come through past the hand.
        const arm = 0.95 - 2.85 * s;
        const fore = 2.0 - 3.9 * s;
        const blade = 2.6 - 5.3 * whip;
        const v = _kdir;
        // The legs first: the hips turn with the cut, and everything above rides on them.
        const stepping = b.hips && b.leftupleg && b.leftleg && b.leftfoot && b.rightleg && b.rightfoot;
        if (stepping) this.stepBackhand(b, rootQ, ph, s, k);
        const hipTurn = stepping ? 1 : 0;      // the share of the twist the hips have taken
        this._yawBone(b.spine, (0.36 - 0.8 * s - hipTurn * (0.1 - 0.26 * s)) * k, rootQ);
        this._yawBone(b.spine1, (0.24 - 0.54 * s - hipTurn * (0.06 - 0.14 * s)) * k, rootQ);
        this._yawBone(b.spine2, (0.16 - 0.36 * s - hipTurn * (0.04 - 0.1 * s)) * k, rootQ);
        this._aimBone(b.rightarm, b.rightforearm, v.set(Math.sin(arm), 0.12 - 0.2 * s, Math.cos(arm)), rootQ, k);
        this._aimBone(b.rightforearm, b.righthand, v.set(Math.sin(fore), 0.2 - 0.3 * s, Math.cos(fore)), rootQ, k);
        // The off hand lets go of the hilt and is drawn back to the hip.
        this._aimBone(b.leftarm, b.leftforearm, v.set(0.6, -0.62, -0.42), rootQ, k);
        this._aimBone(b.leftforearm, b.lefthand, v.set(0.62, -0.5, 0.3), rootQ, k);
        this.bladeAim.set(Math.sin(blade), 0.32 - 0.5 * whip, Math.cos(blade)).normalize();
        this.bladeFlat.set(0, 1, 0);
        this.bladeAimBlend = k;
    }

    /**
     * Footwork for the backhand: a step into the cut. The off-side foot steps out while the blade is
     * wound back (from the ready stance that is a lunge; after a slash, which ends sword foot forward,
     * it comes through from behind), the cut goes across over that stance with the trailing foot
     * turned up on its ball, and the trailing foot is drawn up under the body as the blade comes to
     * rest. A foot that is down stays where it was put while the body travels on over it.
     */
    stepBackhand(b, rootQ, ph, s, k) {
        const fp = this.footPlant;
        const clamp01 = (x) => Math.min(1, Math.max(0, x));
        const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
        const mi = fp.mi.copy(this.root.matrixWorld).invert();
        const inv = fp.inv.copy(rootQ).invert();
        // The stance the clip holds this frame, in the fighter's own space: ankles, knee lines, how the feet lie.
        const lA = b.leftfoot.getWorldPosition(fp.la).applyMatrix4(mi);
        const rA = b.rightfoot.getWorldPosition(fp.ra).applyMatrix4(mi);
        const lK = b.leftleg.getWorldPosition(fp.lk).sub(b.leftupleg.getWorldPosition(_kv1)).applyQuaternion(inv);
        const rK = b.rightleg.getWorldPosition(fp.rk).sub(b.rightupleg.getWorldPosition(_kv1)).applyQuaternion(inv);
        const leg = lK.length() + b.leftfoot.getWorldPosition(_kv1).distanceTo(b.leftleg.getWorldPosition(_kv2));
        const hipZ = b.rightupleg.getWorldPosition(_kv1).applyMatrix4(mi).z;
        b.leftfoot.getWorldQuaternion(fp.lq);
        b.rightfoot.getWorldQuaternion(fp.rq);

        // The pose is set before the body is moved this frame; this is where the root will be drawn.
        const at = fp.at.copy(this.pos);
        at.x += this.vel.x * this._poseDt;
        at.z += this.vel.z * this._poseDt;
        const toLocal = (world, out) => out.copy(world).sub(at).applyQuaternion(inv);
        if (fp.fresh) {
            // Both feet start where they were last drawn (see markFeet), at the height they stood at.
            fp.fresh = false;
            fp.landed = false;
            fp.leadY = fp.lead.y;
            fp.rearY = fp.rear.y;
            fp.lead.applyQuaternion(rootQ).add(this.pos);
            fp.rear.applyQuaternion(rootQ).add(this.pos);
        }
        // Standing height of each ankle. While the clip before is still fading out, the stance
        // the mixer gives is a blend that does not keep its feet on the ground.
        const settle = smooth(ph / 0.25);
        const lY = fp.leadY + (lA.y - fp.leadY) * settle;
        const rY = fp.rearY + (rA.y - fp.rearY) * settle;

        // Stepping foot: off the ground at once, down again just before the blade crosses the front.
        const u = clamp01((ph - 0.02) / 0.4);
        const tl = fp.tl;
        if (!fp.landed) {
            // It comes down a little past where the stance will want it once the body has finished travelling.
            const glide = (1 - Math.pow(0.015, (1 - ph) * BACKHAND_DUR)) / 4.2;     // what friction leaves of the lunge
            const land = _kv4.set(this.vel.x * glide, 0, this.vel.z * glide).applyQuaternion(inv).add(lA);
            land.z += 0.08 * leg;
            if (u >= 1) {
                fp.landed = true;
                fp.lead.copy(land).applyQuaternion(rootQ).add(at);
            }
            toLocal(fp.lead, tl);
            const far = Math.hypot(land.x - tl.x, land.z - tl.z);
            tl.lerp(land, smooth(u));
            tl.y = lY + Math.sin(Math.PI * u) * Math.min(0.11 * leg, 0.02 * leg + 0.3 * far);
        } else {
            // Down; at the end it is eased back into the stance.
            toLocal(fp.lead, tl);
            tl.y = lY;
            const back = clamp01((ph - 0.72) / 0.28);
            const far = Math.hypot(lA.x - tl.x, lA.z - tl.z);
            tl.lerp(lA, smooth(back));
            tl.y += Math.sin(Math.PI * back) * Math.min(0.03 * leg, 0.3 * far);
        }
        const toe = 0.3 * Math.sin(2 * Math.PI * u);      // peels off heel first, comes down heel first

        // Trailing foot: stays down, and is drawn up to the stance at the end.
        const up = clamp01((ph - 0.66) / 0.34);
        const draw = smooth(up);
        const tr = toLocal(fp.rear, fp.tr);
        tr.y = rY;

        // The body sinks into the stance, the more the longer it is, rides forward over the leading
        // leg, and comes up again.
        const long = clamp01((tl.z - tr.z - 0.38 * leg) / (0.36 * leg));
        const sink = smooth(ph / 0.34) * (1 - smooth((ph - 0.64) / 0.36));
        const ride = 0.1 * leg * long * sink;
        this.model.position.set(0, -(0.035 + 0.085 * long) * leg * sink, ride);
        this._yawBone(b.hips, (0.2 - 0.5 * s) * k, rootQ);

        // Left behind the hips, the trailing foot rolls up onto its ball and its toes swing out as
        // the hips open. Turning on the ball carries the ankle forward and up.
        const roll = smooth((hipZ + ride - tr.z - 0.08 * leg) / (0.34 * leg)) * clamp01(ph / 0.12) * (1 - draw);
        const heel = 0.7 * roll;
        const turn = -0.45 * s * roll;
        const fwd = rY * (0.9 * (1 - Math.cos(heel)) + 0.8 * Math.sin(heel));
        tr.x += Math.sin(turn) * fwd;
        tr.z += Math.cos(turn) * fwd;
        tr.y += rY * (0.9 * Math.sin(heel) - 0.8 * (1 - Math.cos(heel)));
        const far = Math.hypot(rA.x - tr.x, rA.z - tr.z);
        tr.lerp(rA, draw);
        tr.y += Math.sin(Math.PI * up) * Math.min(0.06 * leg, 0.3 * far);

        // Knees: the leading one over its foot, the trailing one opened out with the hips.
        lK.normalize().lerp(_kv4.set(0.24, 0, 0.97), k);
        rK.normalize().lerp(_kv4.set(-0.5, 0, 0.87), k);
        const m = this.root.matrixWorld;
        this._reachLeg(b.leftupleg, b.leftleg, b.leftfoot, tl.applyMatrix4(m), lK.applyQuaternion(rootQ));
        this._reachLeg(b.rightupleg, b.rightleg, b.rightfoot, tr.applyMatrix4(m), rK.applyQuaternion(rootQ));
        this._setFoot(b.leftfoot, fp.lq, toe, 0, rootQ);
        this._setFoot(b.rightfoot, fp.rq, heel, turn, rootQ);
    }

    /** Whole body laid out flat, arms and weapon stretched ahead, legs trailing. */
    poseDive(b, rootQ) {
        // Ease in at take-off, and come back upright over the last of the fall.
        let k = Math.min(1, this.kickAge / 0.1);
        if (this.vel.y < 0) k = Math.min(k, Math.max(0.3, this.airY / 0.3));
        this.bladeAim.copy(THRUST_DIR);
        this.bladeFlat.set(0, 0, 0);
        this.bladeAimBlend = k;

        // Lay the body forward about the hips rather than the feet.
        const tilt = 1.36 * k;
        const h = this.hipHeight;
        this.model.rotation.x = tilt;
        // Rotating about the feet swings the hips forward and down; shift the model back so they stay put.
        this.model.position.set(0, h * (1 - 0.14 * k) - h * Math.cos(tilt), -h * Math.sin(tilt));

        const v = _kdir;
        // Legs: straight out behind, the left a little lower and bent for a running-leap line.
        this._aimBone(b.rightupleg, b.rightleg, v.set(-0.06, 0.02, -1), rootQ, k);
        this._aimBone(b.rightleg, b.rightfoot, v.set(-0.06, 0.06, -1), rootQ, k);
        this._aimBone(b.leftupleg, b.leftleg, v.set(0.08, -0.16, -1), rootQ, k);
        this._aimBone(b.leftleg, b.leftfoot, v.set(0.08, 0.22, -1), rootQ, k);
        // Arms: both reaching forward to a two-hand grip, right hand leading.
        this._aimBone(b.rightarm, b.rightforearm, v.set(0.1, 0.02, 1), rootQ, k);
        this._aimBone(b.rightforearm, b.righthand, v.set(0.16, 0.0, 1), rootQ, k);
        this._aimBone(b.leftarm, b.leftforearm, v.set(-0.22, 0.1, 1), rootQ, k);
        this._aimBone(b.leftforearm, b.lefthand, v.set(-0.02, -0.22, 1), rootQ, k);
        // Head up, eyes on the target.
        this._pitchBone(b.head, -0.75 * k, rootQ);
    }

    /** Hand the kick bones back to the animation. */
    clearKickPose() {
        this._kickPosed = false;
        this.bladeAimBlend = 0;
        this.offHandHold = 0;
        this.bowAimBlend = 0;
        this.model.rotation.x = 0;
        this.model.position.set(0, 0, 0);
        for (const [bone, rec] of this._kickMem) {
            if (bone.quaternion.equals(rec.written)) bone.quaternion.copy(rec.base);
            rec.written.set(0, 0, 0, 0);
        }
    }

    triggerAttack(forceMelee = false) {
        if (this.isBlocking) this.setBlocking(false);
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'DASH', 'KICK', 'DIVE'].includes(this.state)) return false;
        const useBow = !forceMelee && this.bowReady;
        if (this.isArcherHero && !CHAIN_STATES.has(this.state) && this.state !== 'SPIN' && this.state !== 'WHIRLWIND') {
            this.setArcherCombatMode(Boolean(forceMelee));
        }
        if (!this.onGround) {
            this.beginChain();
            this.startAttack('ATTACK_1', useBow ? 'BowShoot' : 'JumpAttack', useBow ? 0.34 : 0.42, useBow ? 1.45 : 1.55);
            return true;
        }
        // Natural 4-hit combo chain: Attack1 -> Attack2 -> Attack3 -> 3x 360° Whirlwind Cyclone!
        // (a knee or a backhand cut may be worked in on the way: see continueChain)
        if (CHAIN_STATES.has(this.state)) {
            this.comboQueued = true;
            return false;
        }
        if (this.state === 'SPIN' || this.state === 'WHIRLWIND') return false;
        this.beginChain();
        this.startAttack('ATTACK_1', useBow ? 'BowShoot' : 'Attack1', useBow ? 0.34 : 0.40, useBow ? 1.55 : 1.9);
        return true;
    }

    /**
     * Natural 4th-hit Combo Special: 3 full 360-degree high-speed blade-extended spins
     * (1080 degrees total) that slice and blast down every enemy all around!
     */
    startWhirlwind() {
        if (this.isArcherHero) this.setArcherCombatMode(true);
        this.onAttack?.();
        this.state = 'WHIRLWIND';
        this.whirlwindDuration = 1.14; // 0.38s per full 360° revolution × 3 spins
        this.stateTimer = this.whirlwindDuration;
        this.whirlwindBaseYaw = this.facingRight ? YAW_RIGHT : YAW_LEFT;
        this.whirlwindDir = this.facingRight ? 1 : -1;
        this.whirlwindLastRev = -1;
        this.whirlwindRevPending = -1;
        this.attackHitApplied = false;
        this.slashSpawned = false;
        this.comboQueued = false;
        this.invulnTimer = Math.max(this.invulnTimer, 0.32);
        this.vel.x = this.whirlwindDir * 2.1;
        this.vel.z = 0;
        this.playAnim('Spin', true, 2.25, 0.05);
    }

    triggerSpin(forceMelee = false) {
        if (this.isBlocking) this.setBlocking(false);
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'WHIRLWIND', 'KICK', 'KNEE', 'DIVE'].includes(this.state)) return false;
        if (this.isArcherHero) this.setArcherCombatMode(Boolean(forceMelee));
        this.startAttack('SPIN', 'Spin', 0.62, 1.65);
        return true;
    }

    triggerJump() {
        if (this.isBlocking) this.setBlocking(false);
        if (!this.onGround || ['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'WHIRLWIND', 'KICK', 'KNEE', 'DIVE'].includes(this.state)) return false;
        this.onGround = false;
        const dir = this.facingRight ? 1 : -1;
        this.vaultDir = this.terrain?.vaultAhead(this.pos, dir) ? dir : 0;
        this.vel.y = this.vaultDir ? 9.2 : 11.0;
        this.state = 'JUMP';
        this.playAnim('Jump', false, 1.25, 0.08);
        return true;
    }

    triggerMagic() {
        if (this.isBlocking) this.setBlocking(false);
        if (['DEAD', 'MAGIC', 'KNOCKDOWN', 'GET_UP', 'DIVE'].includes(this.state)) return false;
        this.onAttack?.();
        this.state = 'MAGIC';
        this.stateTimer = 1.15;
        this.invulnTimer = 1.35;
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim('Magic', false, 1.12, 0.08);
        return true;
    }

    startAttack(stateName, clipName, dur, speed) {
        if (this.role !== 'player' && this.attackTempo !== 1) {
            dur /= this.attackTempo;
            speed *= this.attackTempo;
        }
        this.onAttack?.();
        this.state = stateName;
        this.stateTimer = dur;
        this.attackHitApplied = false;
        this.slashSpawned = false;
        this.comboQueued = false;
        if (stateName === 'ATTACK_1') this.comboStep = 1;
        else if (stateName === 'ATTACK_2') this.comboStep = 2;
        else if (stateName === 'ATTACK_3') this.comboStep = 3;
        const dir = this.facingRight ? 1 : -1;
        const lunge = stateName === 'ATTACK_3' ? 4.2 : stateName === 'SPIN' ? 2.0 : 3.0;
        this.vel.x = dir * lunge;
        this.vel.z = 0;
        this.playAnim(clipName, false, speed, 0.06);
        if (this.role !== 'player' && SWING_FROM[stateName]) this.currentAction.time = SWING_FROM[stateName];
    }

    /**
     * Life drawn out of him without a blow (the fire of a summoning circle). Nothing staggers him and being
     * down does not spare him; with none left he dies where he is.
     */
    sapLife(amount) {
        this.hp = Math.max(0, this.hp - amount);
        this.hitFlashTimer = 0.1;
        if (this.hp > 0) return;
        const lying = this.state === 'KNOCKDOWN';
        if (this.isBlocking) this.setBlocking(false);
        this.charging = false;
        this.superArmor = false;
        this.comboQueued = false;
        this.pendingArrowFire = false;
        if (this.bowFlameGroup) this.bowFlameGroup.visible = false;
        this.vel.x = 0;
        this.vel.z = 0;
        this.state = 'DEAD';
        this.stateTimer = lying ? 1.2 : 2.2;
        if (!lying) this.playAnim('Death', false, 1.35, 0.08);
    }

    takeHit(dmg, knockDirX, heavy = false) {
        if (!this.isHittable()) return false;
        if (this.isBlocking) this.setBlocking(false); // a hit from behind drops the guard
        this.charging = false;
        if (this.bowFlameGroup) this.bowFlameGroup.visible = false;
        this.pendingArrowFire = false;

        this.hp = Math.max(0, this.hp - dmg);
        this.hitFlashTimer = 0.16;

        // Super armour: the blow lands but does not interrupt a committed heavy move.
        if (this.superArmor && this.hp > 0) {
            return true;
        }
        this.superArmor = false;
        this.pendingSlam = false;
        this.enemyComboLeft = 0;

        let forceKnockdown = heavy;
        if (this.role !== 'player') {
            const now = performance.now();
            if (heavy) {
                // Heavy blows only floor a tough enemy once its poise is worn down.
                this.consecutiveLightHits += 2;
            } else if (now - this.lastLightHitMs < 2600) {
                this.consecutiveLightHits++;
            } else {
                this.consecutiveLightHits = 1;
            }
            this.lastLightHitMs = now;
            forceKnockdown = this.consecutiveLightHits >= this.poise;
            if (forceKnockdown) this.consecutiveLightHits = 0;
        }
        this.vel.x = knockDirX * (forceKnockdown ? 6.4 : 3.0);
        this.vel.z = 0;
        if (this.terrain && this.pos.y > this.terrain.ground(this.pos.x, this.pos.z) + 0.02) {
            // Struck in the air over broken ground: there may be nothing underneath to be put down on.
            this.onGround = false;
            this.vel.y = Math.min(this.vel.y, 0);
        } else {
            this.pos.y = this.floorY;
            this.vel.y = 0;
            this.onGround = true;
        }

        if (this.hp <= 0 && this.deathWard && this.deathWard(this)) {
            // Struck down but not finished: it lies there, untouchable, until whoever
            // answered for this death lets it rise or lets it go.
            this.hp = 1;
            this.state = 'KNOCKDOWN';
            this.stateTimer = 60;
            this.playAnim('Death', false, 1.45, 0.08);
        } else if (this.hp <= 0) {
            this.state = 'DEAD';
            this.stateTimer = 2.2;
            this.playAnim('Death', false, 1.35, 0.08);
        } else if (forceKnockdown) {
            this.state = 'KNOCKDOWN';
            this.stateTimer = 1.45 / this.riseSpeed;
            this.playAnim('Death', false, 1.45, 0.08);
        } else {
            this.state = 'HIT';
            this.stateTimer = 0.30;
            this.playAnim('Hit', false, 1.6, 0.05);
        }
        return true;
    }

    isInActiveAttackWindow() {
        if (this.state === 'WHIRLWIND') return this.whirlwindRevPending >= 0;
        if (this.attackHitApplied) return false;
        switch (this.state) {
            case 'ATTACK_1': return this.stateTimer < 0.26 && this.stateTimer > 0.07;
            case 'ATTACK_2': return this.stateTimer < 0.28 && this.stateTimer > 0.07;
            case 'ATTACK_3': return this.stateTimer < 0.34 && this.stateTimer > 0.09;
            case 'SPIN':     return this.stateTimer < 0.46 && this.stateTimer > 0.10;
            default: return false;
        }
    }

    /** Height of the feet above the ground under them. */
    get airY() {
        return this.pos.y - this.floorY;
    }

    /** The feet have come back down. */
    land() {
        this.onGround = true;
        if (this.state === 'JUMP' || this.state === 'LEAP') {
            this.state = 'IDLE';
            this.playAnim('Idle', true, 1.0, 0.1);
        } else if (this.state === 'DIVE') {
            // A short stumble on landing is the price of the dive.
            this.state = 'RECOVER';
            this.stateTimer = 0.2;
            this.vel.x *= 0.35;
            this.playAnim('Idle', true, 1.0, 0.12);
        }
    }

    /** Enemy only: spring up and forward, over a pit or onto a rock. */
    beginLeap(vx, vy) {
        this.state = 'LEAP';
        this.stateTimer = 0;
        this.onGround = false;
        this.vel.x = vx;
        this.vel.y = vy;
        this.vel.z *= 0.3;
        this.facingRight = vx >= 0;
        this.playAnim('Jump', false, 1.25, 0.08);
    }

    /**
     * One step of movement along x and y over rocks and pits.
     * The hero has to do the jumping; the Horde's fighters leap by themselves, so that a fight
     * never stalls with enemies stuck on the far side of a gap.
     */
    moveOnTerrain(dt, terrain) {
        const pos = this.pos;
        if (this.state === 'JUMP' && this.vaultDir) this.vel.x = this.vaultDir * 5.6;
        else this.vaultDir = 0;
        const dx = this.vel.x * dt;
        if (dx !== 0) {
            const dir = dx > 0 ? 1 : -1;
            const rise = terrain.ground(pos.x + dx + dir * TERRAIN_LEAD, pos.z) - pos.y;
            const auto = this.role !== 'player' && this.onGround && (!this.isBusy() || this.state === 'FLEE');
            if (rise > (this.onGround ? TERRAIN_STEP : TERRAIN_AIR_STEP)) {
                // A rock face. On foot it is a wall; a jump clears it once the feet are near its top.
                if (auto && rise < 2.6) this.beginLeap(dir * Math.max(2.6, Math.abs(this.vel.x)), Math.sqrt(56 * (rise + 0.45)));
                else if (this.state !== 'LEAP') this.vel.x = 0;
            } else {
                const pit = auto ? terrain.pitAhead(pos.x, dir, 0.55) : null;
                if (pit && !terrain.pitAt(pos.x)) {
                    // Jump the gap, or hold at the lip if it is too wide to make.
                    const far = dir > 0 ? pit.x1 : pit.x0;
                    const need = (Math.abs(far - pos.x) + 0.7) / LEAP_AIRTIME;
                    if (need <= 9.5) this.beginLeap(dir * Math.max(need, Math.abs(this.vel.x)), LEAP_VY);
                    else this.vel.x = 0;
                } else {
                    pos.x += dx;
                }
            }
        }

        const nextZ = pos.z + this.vel.z * dt;
        if (terrain.vaults.length && terrain.ground(pos.x, nextZ) - pos.y > (this.onGround ? TERRAIN_STEP : TERRAIN_AIR_STEP)) {
            this.vel.z = 0;
        } else {
            pos.z = nextZ;
        }
        const g = terrain.ground(pos.x, pos.z);
        this.floorY = g;
        if (this.onGround) {
            if (g < pos.y - TERRAIN_DROP) {
                // Walked, slid or was knocked off an edge.
                this.onGround = false;
                this.vel.y = 0;
                if (this.state === 'IDLE' || this.state === 'WALK' || this.state === 'RUN') {
                    this.state = 'JUMP';
                    this.playAnim('Jump', false, 1.0, 0.15);
                }
            } else if (g > pos.y) {
                pos.y = Math.min(g, pos.y + 7.5 * dt);   // climbing a step in stride
            } else {
                pos.y = Math.max(g, pos.y - 9 * dt);
            }
        }
        if (!this.onGround) {
            this.vel.y -= 28 * dt;
            pos.y += this.vel.y * dt;
            if (pos.y <= g && this.vel.y <= 0) {
                pos.y = g;
                this.vel.y = 0;
                this.land();
            }
        }
    }

    update(dt, minX, maxX) {
        this.mixer.update(dt);
        const held = this.stance ? this.stance.step(dt, this) : false;
        if (POSED_STATES.has(this.state)) {
            this.kickAge += dt;
            this._poseDt = dt;
            this.applyKickPose();
        } else if (held || this.roundKick?.on) {
            this._poseDt = dt;
            this.applyKickPose();
        } else if (this._kickPosed) {
            this.clearKickPose();
        }
        // The posed moves turn the arms after the mixer has run.
        if (this.twistJoints.size) this.twistJoints.update();
        if (this.state === 'RISE') this.updateRise(dt);
        if (this.kickCooldown > 0) this.kickCooldown -= dt;
        if (this.backhandCooldown > 0) this.backhandCooldown -= dt;
        if (this.attackCooldown > 0) this.attackCooldown -= dt;
        if (this.slamCooldown > 0) this.slamCooldown -= dt;
        if (this.guardCooldown > 0) this.guardCooldown -= dt;
        if (this.evadeCooldown > 0) this.evadeCooldown -= dt;
        if (this.dashCooldown > 0) this.dashCooldown -= dt;
        if (this.fireballCooldown > 0) this.fireballCooldown -= dt;
        if (this.axeCooldown > 0) this.axeCooldown -= dt;
        if (this.knifeCooldown > 0) this.knifeCooldown -= dt;
        if (this.bossMagicCooldown > 0) this.bossMagicCooldown -= dt;
        if (this.arrowCooldown > 0) this.arrowCooldown -= dt;
        if (this.invulnTimer > 0) this.invulnTimer -= dt;

        // Flicker blazing bow-hand flame during ARCHER_DRAW telegraph!
        if (this.bowFlameGroup && this.bowFlameGroup.visible) {
            const pulse = 0.85 + 0.3 * Math.sin(performance.now() * 0.03);
            this.bowFlameGroup.scale.setScalar(pulse * this.bowFlameBaseScale);
        }
        // Keep archer bow, taut V-string, & nocked arrow locked dead-on between LeftHand & RightHand!
        if (this.bowRig) {
            this.updateBowAlignment(false);
        }
        // Keep two-handed broadsword locked dead-straight through BOTH hands in battle!
        if (this.swordRig) {
            this.updateSwordAlignment(dt);
        }
        if (this.cloak) this.updateCloak(dt);
        if (this.auraLight) {
            // Held on the camera side whichever way the boss turns; flares with its temper.
            const d = 2.3 * this.gearScale;
            this.auraLight.position.set(-Math.sin(this.currentYaw) * d, 1.9 * this.gearScale, Math.cos(this.currentYaw) * d);
            const target = this.state === 'DEAD' ? 0 : this.enraged ? 40 : 26;
            this.auraLight.intensity += (target - this.auraLight.intensity) * Math.min(1, dt * 4);
        }

        // Emissive read-outs: hit flash, attack tells, enrage. Only touched when the tint changes.
        let glowR = 0;
        let glowG = 0;
        let glowB = 0;
        let glowKey = 0;
        if (this.hitFlashTimer > 0) {
            this.hitFlashTimer -= dt;
            const s = Math.min(1, this.hitFlashTimer * 6);
            glowR = 0.6 * s; glowG = 0.2 * s; glowB = 0.12 * s;
            glowKey = 1 + Math.round(s * 20);
        } else if (this.state === 'WINDUP') {
            const k = this.pendingHeavy ? 1.0 : 0.62;
            glowR = 0.34 * k; glowG = 0.045 * k; glowB = 0.02 * k;
            glowKey = this.pendingHeavy ? 31 : 30;
        } else if (this.state === 'SLAM_WINDUP') {
            const pulse = 0.6 + 0.4 * Math.sin(performance.now() * 0.03);
            glowR = 0.5 * pulse; glowG = 0.2 * pulse; glowB = 0.02;
            glowKey = 40 + Math.round(pulse * 10);
        } else if (this.state === 'ARCHER_DRAW') {
            glowR = 0.15; glowG = 0.06; glowB = 0.012;
            glowKey = 32;
        } else if (this.state === 'SPECIAL' && this.kickAge < this.special.tell) {
            // The same red as any other wind-up, beating faster as the blow gets near.
            const pulse = 0.55 + 0.45 * Math.sin(this.kickAge * (16 + 22 * (this.kickAge / this.special.tell)));
            glowR = 0.42 * pulse; glowG = 0.1 * pulse; glowB = 0.02;
            glowKey = 60 + Math.round(pulse * 12);
        } else if (this.enraged) {
            glowR = 0.1; glowG = 0.008; glowB = 0.0;
            glowKey = 33;
        }
        if (glowKey !== this._glowKey) {
            this._glowKey = glowKey;
            if (this.edge) {
                // A hit lights more of him than a warning does: it has to be felt at once.
                const struck = this.hitFlashTimer > 0;
                const k = !struck && this.state === 'WINDUP' ? 1.5 : 1;
                this.edge.set(glowR * k, glowG * k, glowB * k, struck ? 0.34 : 0.1);
            } else for (const m of this.materials) {
                if (!m.mat.emissive) continue;
                if (glowKey === 0) m.mat.emissive.copy(m.baseEmissive);
                else m.mat.emissive.setRGB(glowR, glowG, glowB);
            }
        }

        // Keep ground contact shadow locked on y = 0 even while jumping
        if (this.contactShadow) {
            const air = this.airY;
            // Over a pit there is no ground for it to lie on.
            this.contactShadow.position.y = air > 20 ? -60 : 0.018 - air;
            const shadowScale = Math.max(0.45, 1.0 - air * 0.18);
            this.contactShadow.scale.setScalar(shadowScale);
        }

        const targetYaw =
            this.state === 'BLOCK'
                ? this.facingRight
                    ? YAW_BLOCK_RIGHT
                    : YAW_BLOCK_LEFT
                : this.facingRight
                    ? YAW_RIGHT
                    : YAW_LEFT;
        const turned = this.state === 'SPECIAL' && this.special.turn ? this.special.turn(this) : null;
        if (turned !== null) {
            // A move that turns the whole man says which way he faces.
            this.currentYaw = turned;
            this.root.rotation.y = this.currentYaw;
        } else if (this.state === 'WHIRLWIND') {
            // Exact 3 × 360° (1080° = 6π rad) blade-extended whirlwind spin!
            const progress = Math.max(0, Math.min(1, 1 - this.stateTimer / Math.max(0.01, this.whirlwindDuration)));
            this.currentYaw = this.whirlwindBaseYaw + this.whirlwindDir * progress * Math.PI * 6;
            this.root.rotation.y = this.currentYaw;
            const rev = Math.min(2, Math.floor(progress * 3));
            if (rev > this.whirlwindLastRev) {
                this.whirlwindLastRev = rev;
                this.whirlwindRevPending = rev;
                this.attackHitApplied = false;
                this.slashSpawned = false;
            }
        } else {
            this.currentYaw += (targetYaw - this.currentYaw) * Math.min(1, dt * 16);
            this.root.rotation.y = this.currentYaw;
        }

        if (this.terrain) {
            this.moveOnTerrain(dt, this.terrain);
        } else {
            if (!this.onGround) {
                this.vel.y -= 28 * dt;
                this.pos.y += this.vel.y * dt;
                if (this.pos.y <= 0) {
                    this.pos.y = 0;
                    this.vel.y = 0;
                    this.land();
                }
            }
            this.pos.x += this.vel.x * dt;
            this.pos.z += this.vel.z * dt;
        }

        // Return to BlockIdle after a brief braced BlockHit recoil while holding block
        if (this.blockRecoilTimer > 0) {
            this.blockRecoilTimer -= dt;
            if (this.blockRecoilTimer <= 0 && this.isBlocking && this.state === 'BLOCK') {
                this.playAnim('BlockIdle', true, 1.0, 0.08);
            }
        }

        // Sync shield visual (oval shield strapped to back normally; raised squarely in front while blocking!)
        if (this.armShield) {
            const raised = this.isBlocking && this.state === 'BLOCK';
            if (this.backShield) this.backShield.visible = !raised;   // Jael carries none on her back
            this.armShield.visible = raised;
            if (this.isArcherHero && this.heroBow) {
                this.heroBow.visible = !raised && !this.archerMeleeMode;
            }
            if (raised) {
                // Crisp physical recoil kick-back when an enemy strike slams into the oval shield!
                const kick = this.blockRecoilTimer > 0 ? Math.sin((this.blockRecoilTimer / 0.24) * Math.PI) * 10 : 0;
                this.armShield.position.z = this.armShieldBaseZ - kick;
            }
        }

        if (FRICTION_STATES.has(this.state)) {
            const k = Math.pow(0.015, dt);
            this.vel.x *= k;
            this.vel.z *= k;
        } else if (this.state === 'DASH' || this.state === 'EVADE') {
            const k = Math.pow(0.12, dt);
            this.vel.x *= k;
            this.vel.z *= k;
        }

        this.pos.x = Math.max(minX, Math.min(maxX, this.pos.x));
        this.pos.z = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, this.pos.z));
        this.root.position.copy(this.pos);

        if (this.stateTimer > 0) {
            this.stateTimer -= dt;
            if (this.stateTimer <= 0) {
                // The shot that emptied the quiver is over (or the bow was put away during it): from here on it is the sword.
                if (this.isArcherHero && !this.bowReady && !this.archerMeleeMode) this.setArcherCombatMode(true);
                if (this.state === 'WINDUP') {
                    this.startAttack('ATTACK_1', 'Attack1', 0.44, 1.65);
                    this.comboQueued = --this.enemyComboLeft > 0;
                } else if (this.state === 'SLAM_WINDUP') {
                    this.superArmor = false;
                    this.pendingSlam = true;
                    this.state = 'RECOVER';
                    this.stateTimer = 0.75;
                } else if (this.state === 'ARCHER_DRAW') {
                    // Release blazing flaming arrow & play real BowShoot recoil!
                    this.state = 'ARCHER_SHOOT';
                    this.stateTimer = 0.46;
                    this.pendingArrowFire = true;
                    if (this.bowFlameGroup) this.bowFlameGroup.visible = false;
                    this.playAnim('BowShoot', false, 1.15, 0.05);
                } else if (CHAIN_STATES.has(this.state) && this.comboQueued && this.continueChain()) {
                    // the chain has gone on to its next slash, skill or the whirlwind
                } else if (this.state === 'WHIRLWIND') {
                    if (this.isArcherHero) this.setArcherCombatMode(false);
                    this.currentYaw = this.facingRight ? YAW_RIGHT : YAW_LEFT;
                    this.root.rotation.y = this.currentYaw;
                    this.state = 'IDLE';
                    this.playAnim('Idle', true, 1.0, 0.12);
                } else if (this.state === 'KNOCKDOWN') {
                    this.state = 'GET_UP';
                    this.stateTimer = 0.90 / this.riseSpeed;
                    this.invulnTimer = 1.05 / this.riseSpeed;
                    this.vel.x = 0;
                    this.playAnim('GetUp', false, 1.9 * this.riseSpeed, 0.12);
                } else if (this.state === 'DEAD') {
                    if (this.role !== 'player') this.removed = true;
                } else if (this.state === 'RISE') {
                    this.endRise();
                    this.state = 'IDLE';
                    this.playAnim('Idle', true, 1.0, 0.18);
                } else if (this.state !== 'CHEER') {
                    this.state = 'IDLE';
                    this.playAnim('Idle', true, 1.0, 0.12);
                }
            }
        }
        this.tickGear(dt);
    }
}
