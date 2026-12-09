import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { MAX_ENERGY, MELEE_DAMAGE } from './stages.js';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { refineModelMaterials, attachCharacterGear } from './characterForge.js';

const gltfLoader = new GLTFLoader();
const modelCache = new Map();

export async function loadCachedModel(url) {
    if (!modelCache.has(url)) {
        const gltf = await gltfLoader.loadAsync(url);
        modelCache.set(url, gltf.scene);
    }
    return SkeletonUtils.clone(modelCache.get(url));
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
 * Hardware-skinned Mixamo 3D fighter with:
 * - Automatic skeleton height normalization (handles 100cm and 967cm rigs seamlessly!)
 * - Max anisotropic PBR material refinement + sculpted bone-attached gear
 * - Soft ground contact shadow disc
 * - Flame Archer bow-draw telegraph & release states (`ARCHER_DRAW` -> `ARCHER_SHOOT`)
 * - Authentic JavaGoldenAxe Boss Guard floor, anti-stunlock knockdown, & Thief item-bag logic
 */
export class Fighter3D {
    constructor(sceneRoot, retargeter, opts) {
        this.name = opts.name;
        this.role = opts.role; // 'player' | 'knight' | 'archer' | 'mini_boss' | 'boss' | 'thief'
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
        this.damage = opts.damage ?? MELEE_DAMAGE;
        this.speed = opts.speed || 4.8;
        this.runSpeed = opts.runSpeed || this.speed * 1.5;
        this.attackFreq = opts.attackFreq ?? 4;
        this.drop = opts.drop || null;
        this.itemCount = opts.itemCount ?? (this.role === 'thief' ? 2 : 0);
        this.thiefLifeTimer = this.role === 'thief' ? 20.0 : 0;
        this.bodyRadius = this.role === 'boss' || this.role === 'mini_boss' ? 0.90 : this.role === 'thief' ? 0.56 : 0.70;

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

        // Refine PBR textures (anisotropy + mipmaps + normal calibration)
        this.materials = refineModelMaterials(this.model, opts.renderer, opts.tint);

        // Attach bespoke sculpted 3D weapons, helms, horns, capes, hero shields, or live two-hand bow rig!
        const forged = attachCharacterGear(this.model, opts.gearPreset, opts.gearAccent || opts.tint || 0xd8b050);
        this.bowFlameGroup = forged.bowFlameGroup;
        this.bowFlameBaseScale = 1.0;
        this.bowRig = forged.bowRig;
        this.swordRig = forged.swordRig;
        this.leftHandBone = forged.leftHandBone;
        this.rightHandBone = forged.rightHandBone;
        this.spine2Bone = forged.spine2Bone;
        this.backShield = forged.backShield;
        this.armShield = forged.armShield;
        this.armShieldBaseZ = this.armShield ? this.armShield.position.z : 0;
        this.heroBow = forged.heroBow;
        this.heroSword = forged.heroSword;
        this.hipScabbardSword = forged.hipScabbardSword;
        this.archerMeleeMode = false;
        this._bowTmp = {
            lWorld: new THREE.Vector3(),
            rWorld: new THREE.Vector3(),
            lLoc: new THREE.Vector3(),
            rLoc: new THREE.Vector3(),
            aimDir: new THREE.Vector3(),
            side: new THREE.Vector3(),
            up: new THREE.Vector3(),
            topTip: new THREE.Vector3(),
            botTip: new THREE.Vector3(),
            nock: new THREE.Vector3(),
            segDir: new THREE.Vector3(),
            mat4: new THREE.Matrix4(),
            upY: new THREE.Vector3(0, 1, 0),
        };
        this._swordTmp = {
            lWorld: new THREE.Vector3(),
            rWorld: new THREE.Vector3(),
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
            rHandQ: new THREE.Quaternion(),
            rLocalQ: new THREE.Quaternion(),
            invRLocalQ: new THREE.Quaternion(),
            mat4: new THREE.Matrix4(),
            upY: new THREE.Vector3(0, 1, 0),
        };
        this._swordHandLocalDir = new THREE.Vector3(0, 0.35, 0.94).normalize();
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

        // Retarget all 16 Mixamo mocap clips (14 melee + 2 archery) onto this cloned skeleton
        this.mixer = new THREE.AnimationMixer(this.model);
        this.actions = new Map();
        const clips = retargeter.retargetAllFor(this.model);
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

        this.maxHp = opts.hp || MAX_ENERGY;
        this.hp = this.maxHp;
        this.lives = 3;
        this.potions = opts.potions ?? 1;
        this.maxPotions = opts.maxPotions || 6;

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
        this.onGround = true;
        this.flankSide = opts.flankSide || 1;
        this.charging = false;
        this.chargeTimer = 0;

        this.consecutiveLightHits = 0;
        this.lastLightHitMs = 0;

        this.aiTimer = 0.4 + Math.random() * 0.9;
        this.wanderTargetX = null;
        this.wanderTargetZ = 0;
        this.fleeDir = 1;
        this.removed = false;

        this.playAnim('Idle', true, 1.0, 0);
        if (this.swordRig) {
            this.mixer.update(0);
            this.updateSwordAlignment();
        }
    }

    playAnim(name, loop = true, speed = 1.0, fade = 0.10) {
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
        return this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP' && this.state !== 'RUN_AWAY';
    }

    isActiveCombatant() {
        return this.role !== 'thief' && this.role !== 'archer' && this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP';
    }

    isHittable() {
        if (this.invulnTimer > 0) return false;
        if (this.role === 'thief') {
            return this.state !== 'HIT' && this.state !== 'DEAD' && this.itemCount > 0;
        }
        return this.state !== 'DEAD' && this.state !== 'KNOCKDOWN' && this.state !== 'GET_UP' && this.state !== 'MAGIC';
    }

    triggerEnemyWindup() {
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'WINDUP'].includes(this.state)) return;
        this.charging = false;
        this.state = 'WINDUP';
        this.stateTimer = Math.max(0.18, 0.34 - this.attackFreq * 0.012);
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim('Attack1', false, 0.48, 0.07);
    }

    /**
     * Flame Archer telegraph: nocks and draws a blazing flaming arrow (`BowDraw` mocap)!
     */
    triggerArcherDraw() {
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'ARCHER_DRAW', 'ARCHER_SHOOT'].includes(this.state)) return false;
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
            !['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND'].includes(this.state);

        if (canBlock) {
            if (!this.isBlocking) {
                this.isBlocking = true;
                this.state = 'BLOCK';
                this.vel.x = 0;
                this.vel.z = 0;
                this.playAnim('BlockIdle', true, 1.0, 0.07);
            }
            if (this.backShield) this.backShield.visible = false;
            if (this.armShield) this.armShield.visible = true;
        } else if (this.isBlocking) {
            this.isBlocking = false;
            this.blockRecoilTimer = 0;
            if (this.backShield) this.backShield.visible = true;
            if (this.armShield) this.armShield.visible = false;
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
     * Exact live Two-Hand Bow, Dynamic V-String, & Nocked Arrow Alignment!
     * Runs every frame (both in combat AND in the Ancient Hall of Champions):
     * - Locks the bow grip onto LeftHand's exact 3D position
     * - Aims the bow stave cleanly along the exact RightHand -> LeftHand draw line
     * - Pulls the 2-segment taut bowstring V straight into RightHand's fingers
     * - Places the nocked arrow shaft dead-straight from RightHand right across LeftHand's arrow rest!
     */
    updateBowAlignment(forceAiming = false) {
        if (!this.bowRig || !this.leftHandBone || !this.rightHandBone) return;
        const rig = this.bowRig;
        if (!rig.group.visible) return;

        // Ensure animated skeleton matrices are current this frame
        this.root.updateMatrixWorld(true);
        const t = this._bowTmp;
        this.leftHandBone.getWorldPosition(t.lWorld);
        this.rightHandBone.getWorldPosition(t.rWorld);

        // Convert world hand positions into this.root local space (immune to root rotation/position!)
        t.lLoc.copy(t.lWorld);
        t.rLoc.copy(t.rWorld);
        this.root.worldToLocal(t.lLoc);
        this.root.worldToLocal(t.rLoc);

        // Check whether the archer is actively drawing/aiming a shot
        const isAimPose =
            forceAiming ||
            this.currentAnimName === 'PoseLyra' ||
            this.currentAnimName === 'BowDraw' ||
            this.currentAnimName === 'BowShoot' ||
            this.state === 'ARCHER_DRAW' ||
            this.state === 'ARCHER_SHOOT' ||
            (this.isArcherHero && !this.archerMeleeMode && ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN'].includes(this.state));

        // 1. Place bow grip directly in LeftHand palm
        rig.bowStave.position.copy(t.lLoc);

        // 2. Compute crisp upright aim basis (+X = aim forward, +Y = vertical bow limbs, +Z = side)
        if (isAimPose) {
            t.aimDir.subVectors(t.lLoc, t.rLoc);
            if (t.aimDir.lengthSq() < 0.015) t.aimDir.set(0, 0, 1);
            else t.aimDir.normalize();
        } else {
            // Relaxed carry: bow points naturally forward (+Z in root space) & slightly tilted
            t.aimDir.set(0.18, -0.15, 0.97).normalize();
        }
        t.side.crossVectors(t.aimDir, t.upY);
        if (t.side.lengthSq() < 0.001) t.side.set(1, 0, 0);
        else t.side.normalize();
        t.up.crossVectors(t.side, t.aimDir).normalize();
        t.mat4.makeBasis(t.aimDir, t.up, t.side);
        rig.bowStave.quaternion.setFromRotationMatrix(t.mat4);

        // 3. Compute exact top & bottom bow tip positions in root local space
        t.topTip.copy(rig.topTipLocal).applyQuaternion(rig.bowStave.quaternion).add(t.lLoc);
        t.botTip.copy(rig.botTipLocal).applyQuaternion(rig.bowStave.quaternion).add(t.lLoc);

        // 4. Nock point: pulled directly into RightHand while aiming/drawing, else resting straight between bow tips!
        const justReleased = this.state === 'ARCHER_SHOOT' || (this.isArcherHero && !this.archerMeleeMode && this.attackHitApplied && ['ATTACK_1', 'ATTACK_2', 'ATTACK_3'].includes(this.state));
        if (isAimPose && !justReleased) {
            const handDist = t.lLoc.distanceTo(t.rLoc);
            const drawDist = Math.max(0.32, Math.min(0.78, handDist));
            t.nock.copy(t.lLoc).addScaledVector(t.aimDir, -drawDist);
        } else {
            t.nock.addVectors(t.topTip, t.botTip).multiplyScalar(0.5);
        }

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

        // 5. Align Nocked Arrow dead-straight from RightHand nock point through LeftHand arrow rest!
        const showArrow = isAimPose && !justReleased;
        rig.nockedArrow.visible = showArrow;
        if (showArrow) {
            rig.nockedArrow.position.copy(t.nock);
            rig.nockedArrow.quaternion.copy(rig.bowStave.quaternion);
        }
    }

    /**
     * Exact Live Two-Hand Broadsword Grip & Swing-Plane Alignment!
     * Runs every frame so Tyris Flare & Lyra Flamebow grip their drawn broadswords cleanly
     * with BOTH hands during Idle, Walk, Run, Slashes, & Spins — and smoothly transition to
     * RightHand-locked carry whenever LeftHand separates (one-hand follow-through, Block, Hit)!
     */
    updateSwordAlignment() {
        if (!this.swordRig || !this.leftHandBone || !this.rightHandBone) return;
        const rig = this.swordRig;
        if (!rig.group.visible) return;

        this.root.updateMatrixWorld(true);
        const t = this._swordTmp;
        this.leftHandBone.getWorldPosition(t.lWorld);
        this.rightHandBone.getWorldPosition(t.rWorld);
        if (this.spine2Bone) {
            this.spine2Bone.getWorldPosition(t.sWorld);
        } else {
            t.sWorld.set(this.pos.x, this.pos.y + 1.35, this.pos.z);
        }

        // Convert world hand & chest positions into this.root local space
        t.lLoc.copy(t.lWorld);
        t.rLoc.copy(t.rWorld);
        t.sLoc.copy(t.sWorld);
        this.root.worldToLocal(t.lLoc);
        this.root.worldToLocal(t.rLoc);
        this.root.worldToLocal(t.sLoc);

        // Compute RightHand bone orientation in this.root local space
        this.root.getWorldQuaternion(t.rootQ);
        this.rightHandBone.getWorldQuaternion(t.rHandQ);
        t.rLocalQ.copy(t.rootQ).invert().multiply(t.rHandQ);

        // Measure exact hand-to-hand hilt axis (LeftHand lower grip -> RightHand upper grip)
        t.twoDir.subVectors(t.rLoc, t.lLoc);
        const handDist = t.twoDir.length();
        if (handDist > 0.04) {
            t.twoDir.divideScalar(handDist);
        } else {
            t.twoDir.set(0, 0.7, 0.7).normalize();
        }

        // Self-calibrate RightHand-local blade vector whenever hands are in locked 2-hand grip!
        if (handDist >= 0.10 && handDist <= 0.34) {
            t.invRLocalQ.copy(t.rLocalQ).invert();
            t.oneDir.copy(t.twoDir).applyQuaternion(t.invRLocalQ).normalize();
            if (!this._swordCalibrated) {
                this._swordHandLocalDir.copy(t.oneDir);
                this._swordCalibrated = true;
            } else {
                this._swordHandLocalDir.lerp(t.oneDir, 0.25).normalize();
            }
        }

        // One-hand fallback direction rigidly following RightHand orientation
        t.oneDir.copy(this._swordHandLocalDir).applyQuaternion(t.rLocalQ).normalize();

        // Smoothly stay 100% locked through BOTH hands during 2-hand stances & swings,
        // and seamlessly hand off to RightHand when LeftHand separates (Block, follow-through, Death)
        if (handDist >= 0.06 && handDist <= 0.36) {
            t.bladeY.copy(t.twoDir);
        } else if (handDist > 0.36 && handDist < 0.50) {
            const u = (handDist - 0.36) / 0.14;
            const s = u * u * (3 - 2 * u);
            t.bladeY.copy(t.twoDir).lerp(t.oneDir, s).normalize();
        } else {
            t.bladeY.copy(t.oneDir);
        }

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
        t.edgeX.crossVectors(t.bladeY, t.flatZ).normalize();

        t.mat4.makeBasis(t.edgeX, t.bladeY, t.flatZ);
        rig.group.quaternion.setFromRotationMatrix(t.mat4);
        // Lock upper grip snug inside RightHand palm (just below winged gold crossguard)
        rig.group.position.copy(t.rLoc).addScaledVector(t.bladeY, 0.025);
    }

    /**
     * Returns the exact world position of the bow's arrow launch rest (LeftHand palm!)
     * so fired arrows emerge cleanly from the bow with ZERO hand offset!
     */
    getArrowLaunchPoint() {
        if (this.bowRig && this.leftHandBone) {
            this.root.updateMatrixWorld(true);
            const wp = new THREE.Vector3();
            this.leftHandBone.getWorldPosition(wp);
            return wp;
        }
        return this.pos.clone().add(new THREE.Vector3(this.facingRight ? 0.9 : -0.9, 1.44, 0));
    }

    /**
     * Sheathes or draws a melee hero's sword cleanly into/out of their hip scabbard
     * (e.g., Tyris Flare poses in the Hall of Champions with her sword sheathed at her hip!).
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
        this.archerMeleeMode = Boolean(isMelee);
        if (this.heroSword) this.heroSword.visible = this.archerMeleeMode;
        if (this.hipScabbardSword) this.hipScabbardSword.visible = !this.archerMeleeMode;
        if (this.heroBow) this.heroBow.visible = !this.archerMeleeMode;
    }

    triggerAttack(forceMelee = false) {
        if (this.isBlocking) this.setBlocking(false);
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC'].includes(this.state)) return false;
        const useBow = this.isArcherHero && !forceMelee;
        if (this.isArcherHero && !['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND'].includes(this.state)) {
            this.setArcherCombatMode(Boolean(forceMelee));
        }
        if (!this.onGround) {
            this.startAttack('ATTACK_1', useBow ? 'BowShoot' : 'JumpAttack', useBow ? 0.34 : 0.42, useBow ? 1.45 : 1.55);
            return true;
        }
        // Natural 4-hit combo chain: Attack1 -> Attack2 -> Attack3 -> 3x 360° Whirlwind Cyclone!
        if (this.state === 'ATTACK_1' || this.state === 'ATTACK_2' || this.state === 'ATTACK_3') {
            this.comboQueued = true;
            return false;
        }
        if (this.state === 'SPIN' || this.state === 'WHIRLWIND') return false;
        this.startAttack('ATTACK_1', useBow ? 'BowShoot' : 'Attack1', useBow ? 0.34 : 0.40, useBow ? 1.55 : 1.9);
        return true;
    }

    /**
     * Natural 4th-hit Combo Special: 3 full 360-degree high-speed blade-extended spins
     * (1080 degrees total) that slice and blast down every enemy all around!
     */
    startWhirlwind() {
        if (this.isArcherHero) this.setArcherCombatMode(true);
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
        if (['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'WHIRLWIND'].includes(this.state)) return false;
        if (this.isArcherHero) this.setArcherCombatMode(Boolean(forceMelee));
        this.startAttack('SPIN', 'Spin', 0.62, 1.65);
        return true;
    }

    triggerJump() {
        if (this.isBlocking) this.setBlocking(false);
        if (!this.onGround || ['DEAD', 'HIT', 'KNOCKDOWN', 'GET_UP', 'MAGIC', 'WHIRLWIND'].includes(this.state)) return false;
        this.onGround = false;
        this.vel.y = 11.0;
        this.state = 'JUMP';
        this.playAnim('Jump', false, 1.25, 0.08);
        return true;
    }

    triggerMagic(consumeCount) {
        if (this.isBlocking) this.setBlocking(false);
        if (this.potions <= 0 || this.state === 'DEAD' || this.state === 'MAGIC') return false;
        const spent = Math.min(this.potions, consumeCount || 1);
        this.potions -= spent;
        this.state = 'MAGIC';
        this.stateTimer = 1.15;
        this.invulnTimer = 1.35;
        this.vel.x = 0;
        this.vel.z = 0;
        this.playAnim('Magic', false, 1.12, 0.08);
        return true;
    }

    startAttack(stateName, clipName, dur, speed) {
        this.state = stateName;
        this.stateTimer = dur;
        this.attackHitApplied = false;
        this.slashSpawned = false;
        this.comboQueued = false;
        const dir = this.facingRight ? 1 : -1;
        const lunge = stateName === 'ATTACK_3' ? 4.2 : stateName === 'SPIN' ? 2.0 : 3.0;
        this.vel.x = dir * lunge;
        this.vel.z = 0;
        this.playAnim(clipName, false, speed, 0.06);
    }

    takeHit(dmg, knockDirX, heavy = false, minHpFloor = 0) {
        if (!this.isHittable()) return false;
        if (this.isBlocking) this.setBlocking(false); // Backstab drops guard!
        this.charging = false;
        // Interrupt Flame Archer draw cleanly!
        if (this.bowFlameGroup) this.bowFlameGroup.visible = false;
        this.pendingArrowFire = false;

        if (this.role === 'thief') {
            if (this.itemCount <= 0) return false;
            this.itemCount--;
            this.hitFlashTimer = 0.22;
            this.state = 'HIT';
            this.stateTimer = 0.52;
            this.vel.x = knockDirX * 6.5;
            this.vel.z = 0;
            this.facingRight = knockDirX > 0;
            this.playAnim('Hit', false, 1.45, 0.06);
            return true;
        }

        let forceKnockdown = heavy;
        if (this.role !== 'player') {
            const now = performance.now();
            if (!heavy && now - this.lastLightHitMs < 3000) {
                this.consecutiveLightHits++;
            } else {
                this.consecutiveLightHits = heavy ? 0 : 1;
            }
            this.lastLightHitMs = now;
            if (this.consecutiveLightHits >= 3) {
                forceKnockdown = true;
                this.consecutiveLightHits = 0;
            }
        }

        const nextHp = this.hp - dmg;
        if (minHpFloor > 0 && nextHp < minHpFloor) {
            this.hp = Math.min(this.hp, minHpFloor);
        } else {
            this.hp = Math.max(0, nextHp);
        }

        this.hitFlashTimer = 0.16;
        this.vel.x = knockDirX * (forceKnockdown ? 6.4 : 3.0);
        this.vel.z = 0;
        this.pos.y = 0;
        this.vel.y = 0;
        this.onGround = true;

        if (this.hp <= 0) {
            this.state = 'DEAD';
            this.stateTimer = 2.2;
            this.playAnim('Death', false, 1.35, 0.08);
        } else if (forceKnockdown) {
            this.state = 'KNOCKDOWN';
            this.stateTimer = 1.45;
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

    update(dt, minX, maxX) {
        this.mixer.update(dt);
        if (this.attackCooldown > 0) this.attackCooldown -= dt;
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
            this.updateSwordAlignment();
        }

        if (this.role === 'thief' && this.state !== 'RUN_AWAY' && this.state !== 'HIT') {
            this.thiefLifeTimer -= dt;
            if (this.thiefLifeTimer <= 0 || this.itemCount <= 0) {
                this.state = 'RUN_AWAY';
                this.fleeDir = Math.random() < 0.5 ? 1 : -1;
                this.facingRight = this.fleeDir > 0;
                this.playAnim('Run', true, 1.45, 0.10);
            }
        }

        // Emissive hit-flash, red melee windup, or warm fiery archer draw telegraph
        if (this.hitFlashTimer > 0) {
            this.hitFlashTimer -= dt;
            const s = Math.min(1, this.hitFlashTimer * 6);
            for (const m of this.materials) {
                if (m.mat.emissive) m.mat.emissive.setRGB(1.0 * s, 0.35 * s, 0.2 * s);
            }
        } else if (this.state === 'WINDUP') {
            for (const m of this.materials) {
                if (m.mat.emissive) m.mat.emissive.setRGB(0.68, 0.10, 0.08);
            }
        } else if (this.state === 'ARCHER_DRAW') {
            for (const m of this.materials) {
                if (m.mat.emissive) m.mat.emissive.setRGB(0.42, 0.18, 0.04);
            }
        } else {
            for (const m of this.materials) {
                if (m.mat.emissive) m.mat.emissive.copy(m.baseEmissive);
            }
        }

        // Keep ground contact shadow locked on y = 0 even while jumping
        if (this.contactShadow) {
            this.contactShadow.position.y = 0.018 - this.pos.y;
            const shadowScale = Math.max(0.45, 1.0 - this.pos.y * 0.18);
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
        if (this.state === 'WHIRLWIND') {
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

        if (!this.onGround) {
            this.vel.y -= 28 * dt;
            this.pos.y += this.vel.y * dt;
            if (this.pos.y <= 0) {
                this.pos.y = 0;
                this.vel.y = 0;
                this.onGround = true;
                if (this.state === 'JUMP') {
                    this.state = 'IDLE';
                    this.playAnim('Idle', true, 1.0, 0.1);
                }
            }
        }

        this.pos.x += this.vel.x * dt;
        this.pos.z += this.vel.z * dt;

        // Return to BlockIdle after a brief braced BlockHit recoil while holding block
        if (this.blockRecoilTimer > 0) {
            this.blockRecoilTimer -= dt;
            if (this.blockRecoilTimer <= 0 && this.isBlocking && this.state === 'BLOCK') {
                this.playAnim('BlockIdle', true, 1.0, 0.08);
            }
        }

        // Sync shield visual (oval shield strapped to back normally; raised squarely in front while blocking!)
        if (this.backShield && this.armShield) {
            const raised = this.isBlocking && this.state === 'BLOCK';
            this.backShield.visible = !raised;
            this.armShield.visible = raised;
            if (raised) {
                // Crisp physical recoil kick-back when an enemy strike slams into the oval shield!
                const kick = this.blockRecoilTimer > 0 ? Math.sin((this.blockRecoilTimer / 0.24) * Math.PI) * 10 : 0;
                this.armShield.position.z = this.armShieldBaseZ - kick;
            }
        }

        if (['HIT', 'KNOCKDOWN', 'DEAD', 'BLOCK', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN'].includes(this.state)) {
            this.vel.x *= Math.pow(0.015, dt);
        }

        if (this.state === 'RUN_AWAY') {
            this.pos.z = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, this.pos.z));
            this.root.position.copy(this.pos);
            if (this.pos.x < minX - 11 || this.pos.x > maxX + 11) {
                this.removed = true;
            }
            return;
        }

        this.pos.x = Math.max(minX, Math.min(maxX, this.pos.x));
        this.pos.z = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, this.pos.z));
        this.root.position.copy(this.pos);

        if (this.stateTimer > 0) {
            this.stateTimer -= dt;
            if (this.stateTimer <= 0) {
                if (this.state === 'WINDUP') {
                    this.startAttack('ATTACK_1', 'Attack1', 0.44, 1.65);
                } else if (this.state === 'ARCHER_DRAW') {
                    // Release blazing flaming arrow & play real BowShoot recoil!
                    this.state = 'ARCHER_SHOOT';
                    this.stateTimer = 0.46;
                    this.pendingArrowFire = true;
                    if (this.bowFlameGroup) this.bowFlameGroup.visible = false;
                    this.playAnim('BowShoot', false, 1.15, 0.05);
                } else if (this.state === 'ATTACK_1' && this.comboQueued) {
                    const useBow = this.isArcherHero && !this.archerMeleeMode;
                    this.startAttack('ATTACK_2', useBow ? 'BowShoot' : 'Attack2', useBow ? 0.34 : 0.42, useBow ? 1.65 : 1.9);
                } else if (this.state === 'ATTACK_2' && this.comboQueued) {
                    const useBow = this.isArcherHero && !this.archerMeleeMode;
                    this.startAttack('ATTACK_3', useBow ? 'BowShoot' : 'Attack3', useBow ? 0.40 : 0.48, useBow ? 1.40 : 1.78);
                } else if (this.state === 'ATTACK_3' && this.comboQueued && this.role === 'player') {
                    // 4th press naturally unleashes the 3× 360° Whirlwind Blade Cyclone!
                    this.startWhirlwind();
                } else if (this.state === 'WHIRLWIND') {
                    if (this.isArcherHero) this.setArcherCombatMode(false);
                    this.currentYaw = this.facingRight ? YAW_RIGHT : YAW_LEFT;
                    this.root.rotation.y = this.currentYaw;
                    this.state = 'IDLE';
                    this.playAnim('Idle', true, 1.0, 0.12);
                } else if (this.state === 'KNOCKDOWN') {
                    this.state = 'GET_UP';
                    this.stateTimer = 0.90;
                    this.invulnTimer = 1.05;
                    this.vel.x = 0;
                    this.playAnim('GetUp', false, 1.9, 0.12);
                } else if (this.state === 'HIT' && this.role === 'thief') {
                    if (this.itemCount <= 0) {
                        this.state = 'RUN_AWAY';
                        this.fleeDir = this.facingRight ? 1 : -1;
                        this.playAnim('Run', true, 1.45, 0.08);
                    } else {
                        this.state = 'IDLE';
                        this.playAnim('Idle', true, 1.0, 0.10);
                    }
                } else if (this.state === 'DEAD') {
                    if (this.role !== 'player') this.removed = true;
                } else if (this.state !== 'CHEER') {
                    this.state = 'IDLE';
                    this.playAnim('Idle', true, 1.0, 0.12);
                }
            }
        }
    }
}
