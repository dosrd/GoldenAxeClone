import * as THREE from 'three';
import { VirtualLight, lightAsFighter } from './render/lights.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { withRetry } from './loadRetry.js';

// Built by tools/dog-bake from the generated sculpts: nose to +Z, paws on y = 0, the wolf's clips on board.
const DOG_MODELS = {
    dire: 'assets/models/WarHound_Meshy.glb',
    hellhound: 'assets/models/Hellhound_Meshy.glb',
};
// Coats within a pack, multiplied over the skin so no two hounds look cut from one mould.
const WAR_COATS = [0xffffff, 0xc9bdb2, 0xffe2c4, 0x9c9390];
const DEATH_TIME = 2.3;   // fall, lie a moment, then sink away
const SINK_TIME = 0.6;
const EMBER_GLOW = 2.1;
const AURA_LIGHT = 2.6;

const dogLoader = new GLTFLoader();
let coatTurn = 0;
const cachedDogGltfs = new Map();
const dogLoadPromises = new Map();

export function preloadWildDogModels() {
    const urls = Object.values(DOG_MODELS);
    return Promise.all(
        urls.map((url) => {
            if (cachedDogGltfs.has(url)) return Promise.resolve(cachedDogGltfs.get(url));
            if (!dogLoadPromises.has(url)) {
                const pending = withRetry(() => dogLoader.loadAsync(url)).then((gltf) => {
                    cachedDogGltfs.set(url, gltf);
                    return gltf;
                });
                dogLoadPromises.set(url, pending);
                pending.catch(() => { if (dogLoadPromises.get(url) === pending) dogLoadPromises.delete(url); });
            }
            return dogLoadPromises.get(url);
        })
    );
}

let dogShadowTex = null;
function getDogShadowTexture() {
    if (dogShadowTex) return dogShadowTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
    g.addColorStop(0.58, 'rgba(0, 0, 0, 0.24)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    dogShadowTex = new THREE.CanvasTexture(c);
    return dogShadowTex;
}

/**
 * The horde's hounds: a scarred mastiff in spiked collar and harness (War Dog) and a gaunt,
 * ember-cracked thing from the burning tombs (Shadow Hellhound).
 * They run the hero down, coil, pounce, and fall to arrows, blades, whirlwind or magic.
 */
export class WildDog3D {
    constructor(startX, startZ, variant = 'dire') {
        this.variant = variant; // 'dire' | 'hellhound'
        this.isHellhound = variant === 'hellhound';
        this.modelUrl = this.isHellhound ? DOG_MODELS.hellhound : DOG_MODELS.dire;
        this.name = this.isHellhound ? 'Shadow Hellhound' : 'Wild War Dog';
        this.maxHp = this.isHellhound ? 28 : 22;
        this.hp = this.maxHp;
        this.damage = this.isHellhound ? 9 : 7;
        this.alive = true;
        this.removed = false;

        this.pos = new THREE.Vector3(startX, 0, startZ);
        this.vel = new THREE.Vector3(0, 0, 0);
        this.facingRight = false;
        this.state = 'CHASE'; // 'CHASE' | 'TELEGRAPH' | 'POUNCE' | 'COOLDOWN' | 'HURT' | 'DEAD'
        this.stateTimer = 0;
        this.pounceHitApplied = false;
        this.pendingBark = false;
        this.hitFlashTimer = 0;
        this.speed = this.isHellhound ? 6.1 : 5.5;
        this.bodyRadius = 0.62;

        this.root = new THREE.Group();
        this.bodyGroup = new THREE.Group();
        this.root.add(this.bodyGroup);

        this.mixer = null;
        this.actions = new Map();
        this.currentAction = null;
        this.currentAnimName = '';
        this.dogMaterials = [];
        this.modelReady = false;
        this.emberTime = Math.random() * 10;
        this.currentYaw = -Math.PI / 2;
        this.bodyGroup.rotation.y = this.currentYaw;

        if (this.isHellhound) {
            // Held under the belly: it warms the legs and the road without burning a spot on the back.
            const aura = new VirtualLight(0xff5a1c, AURA_LIGHT, 5.5, 1.75);
            aura.position.set(0, 0.3, 0.1);
            this.bodyGroup.add(aura);
            this.auraLight = aura;
        }

        // Crisp ground contact shadow locked on y = 0.02
        this.shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(1.75, 1.15),
            new THREE.MeshBasicMaterial({
                map: getDogShadowTexture(),
                transparent: true,
                depthWrite: false,
            })
        );
        this.shadow.rotation.x = -Math.PI / 2;
        this.shadow.position.y = 0.02;
        this.root.add(this.shadow);

        this.root.position.copy(this.pos);

        const cached = cachedDogGltfs.get(this.modelUrl);
        if (cached) {
            this.attachDogModel(cached);
        } else {
            preloadWildDogModels().then(() => {
                const gltf = cachedDogGltfs.get(this.modelUrl);
                if (gltf && !this.removed && !this.modelReady) {
                    this.attachDogModel(gltf);
                }
            }).catch((err) => console.warn('WildDog GLB load failed:', err));
        }
    }

    attachDogModel(gltf) {
        this.modelReady = true;
        const clone = SkeletonUtils.clone(gltf.scene);
        const wrapper = new THREE.Group();
        wrapper.add(clone);

        // Height to the ear tips, a little different from hound to hound
        clone.updateMatrixWorld(true);
        const size = new THREE.Box3().setFromObject(clone).getSize(new THREE.Vector3());
        const height = (this.isHellhound ? 1.38 : 1.16) * (0.96 + Math.random() * 0.08);
        clone.scale.setScalar(height / size.y);

        const coat = new THREE.Color(this.isHellhound ? 0xffffff : WAR_COATS[coatTurn++ % WAR_COATS.length]);
        clone.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.frustumCulled = false;

            const m = obj.material.clone();
            m.color.copy(coat);
            m.roughness = this.isHellhound ? 0.66 : 0.8;
            m.envMapIntensity = 1.05;
            if (m.map) m.map.anisotropy = 4;
            // Only the hellhound has a glow map; the war dog's skin gives off nothing.
            m.emissive.setHex(m.emissiveMap ? 0xffffff : 0x000000);
            m.emissiveIntensity = m.emissiveMap ? EMBER_GLOW : 0;
            obj.material = m;
            this.dogMaterials.push({ mat: m, baseColor: coat.clone(), hasEmbers: !!m.emissiveMap });
        });
        lightAsFighter(clone);

        this.bodyGroup.add(wrapper);

        this.mixer = new THREE.AnimationMixer(clone);
        for (const clip of gltf.animations) this.actions.set(clip.name, this.mixer.clipAction(clip));

        this.playAnim(this.alive ? 'Gallop' : 'Death', this.alive, 1.35, 0.0);
        this.mixer.update(Math.random() * 0.4);
    }

    playAnim(name, loop = true, speed = 1.0, fade = 0.09) {
        if (!this.mixer) return;
        const next = this.actions.get(name) || this.actions.get('Gallop') || this.actions.get('Idle');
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

    /** Embers breathe while the hound lives, flare when it is struck or about to spring, and die with it. */
    updateSkin(dt) {
        this.emberTime += dt;
        if (this.hitFlashTimer > 0) this.hitFlashTimer -= dt;
        const lit = this.hitFlashTimer > 0;
        const t = this.emberTime;
        let glow = 1 + Math.sin(t * 2.6) * 0.16 + Math.sin(t * 11.3) * 0.07;
        if (this.state === 'TELEGRAPH' || this.state === 'POUNCE') glow *= 1.6;
        if (lit) glow *= 1.8;
        if (!this.alive) glow *= Math.max(0, Math.min(1, (this.stateTimer - SINK_TIME) / (DEATH_TIME - SINK_TIME)));
        for (const { mat, baseColor, hasEmbers } of this.dogMaterials) {
            mat.color.copy(baseColor);
            if (hasEmbers) {
                if (lit) mat.color.setRGB(6, 2.2, 1.6);   // near-black hide: brighten the skin itself
                mat.emissiveIntensity = EMBER_GLOW * glow;
            } else {
                mat.emissive.setHex(lit ? 0xcc3018 : 0x000000);
                mat.emissiveIntensity = lit ? 0.7 : 0;
            }
        }
        if (this.auraLight) this.auraLight.intensity = AURA_LIGHT * glow;
    }

    isHittable() {
        return this.alive && this.state !== 'DEAD';
    }

    /** Its master is dead: it makes off toward `dir` (1 or -1) and does not turn again. */
    flee(dir) {
        if (!this.alive) return;
        this.state = 'FLEE';
        this.facingRight = dir > 0;
        this.vel.set(0, 0, 0);
        this.playAnim('Gallop', true, 1.7, 0.1);
    }

    takeDamage(amount, knockDirX, heavy = false) {
        if (!this.alive) return false;
        this.hp = Math.max(0, this.hp - amount);
        this.hitFlashTimer = 0.20;
        this.vel.x = knockDirX * (heavy ? 7.2 : 4.2);
        this.vel.y = heavy ? 4.4 : 2.3;
        this.vel.z = 0;

        if (this.hp <= 0) {
            this.alive = false;
            this.state = 'DEAD';
            this.stateTimer = DEATH_TIME;
            this.playAnim('Death', false, 1.25, 0.06);
            return true;
        }
        this.state = 'HURT';
        this.stateTimer = heavy ? 0.44 : 0.28;
        this.playAnim(knockDirX >= 0 ? 'Idle_HitReact_Left' : 'Idle_HitReact_Right', false, 1.5, 0.05);
        return false;
    }

    deflectByShield(pushDirX) {
        if (!this.alive) return;
        this.state = 'HURT';
        this.stateTimer = 0.46;
        this.vel.x = pushDirX * 6.6;
        this.vel.y = 2.6;
        this.pounceHitApplied = true;
        this.playAnim('Idle_HitReact_Left', false, 1.4, 0.05);
    }

    update(dt, player, minX, maxX, onBitePlayer) {
        if (this.removed) return;
        if (this.mixer) this.mixer.update(dt);

        this.updateSkin(dt);

        // Fall, lie there, then sink into the ground
        if (this.state === 'DEAD') {
            this.stateTimer -= dt;
            this.vel.y -= 18 * dt;
            this.pos.x += this.vel.x * dt;
            this.pos.y = Math.max(0, this.pos.y + this.vel.y * dt);
            this.vel.x *= Math.pow(0.06, dt);
            const sunk = Math.max(0, Math.min(1, 1 - this.stateTimer / SINK_TIME));
            this.bodyGroup.position.y = this.pos.y - sunk * sunk * 0.6;
            this.shadow.material.opacity = 1 - sunk;
            this.root.position.set(this.pos.x, 0, this.pos.z);
            if (this.stateTimer <= 0) this.removed = true;
            return;
        }

        const p = player;
        const dx = p ? p.pos.x - this.pos.x : 0;
        const dz = p ? p.pos.z - this.pos.z : 0;

        if (this.state === 'HURT') {
            this.stateTimer -= dt;
            this.vel.y -= 18 * dt;
            this.pos.x += this.vel.x * dt;
            this.pos.y = Math.max(0, this.pos.y + this.vel.y * dt);
            this.vel.x *= Math.pow(0.08, dt);
            if (this.stateTimer <= 0 && this.pos.y <= 0.02) {
                this.pos.y = 0;
                this.state = 'CHASE';
                this.playAnim('Gallop', true, 1.35, 0.08);
            }
        } else if (this.state === 'TELEGRAPH') {
            this.stateTimer -= dt;
            this.facingRight = dx >= 0;
            this.vel.set(0, 0, 0);
            if (this.stateTimer <= 0) {
                this.state = 'POUNCE';
                this.stateTimer = 0.44;
                this.pounceHitApplied = false;
                const dir = this.facingRight ? 1 : -1;
                this.vel.set(dir * 9.8, 4.3, Math.max(-2.2, Math.min(2.2, dz * 2.0)));
                // the coil has already begun the bite; let it go at full speed
                if (this.currentAnimName === 'Attack') this.currentAction.setEffectiveTimeScale(1.65);
                else this.playAnim('Attack', false, 1.65, 0.05);
            }
        } else if (this.state === 'POUNCE') {
            this.stateTimer -= dt;
            this.vel.y -= 18.5 * dt;
            this.pos.x += this.vel.x * dt;
            this.pos.z += this.vel.z * dt;
            this.pos.y = Math.max(0, this.pos.y + this.vel.y * dt);

            if (!this.pounceHitApplied && p && p.isHittable() && p.pos.y < 1.35) {
                const bx = Math.abs(p.pos.x - this.pos.x);
                const bz = Math.abs(p.pos.z - this.pos.z);
                if (bx < 1.20 && bz < 0.88) {
                    this.pounceHitApplied = true;
                    if (onBitePlayer) onBitePlayer(this, this.damage, this.facingRight ? 1 : -1);
                }
            }

            if (this.stateTimer <= 0 && this.pos.y <= 0.02) {
                this.pos.y = 0;
                this.vel.set(0, 0, 0);
                this.state = 'COOLDOWN';
                this.stateTimer = 0.55 + Math.random() * 0.35;
                this.playAnim('Idle_2_HeadLow', true, 1.2, 0.14);
                if (this.currentAction) this.currentAction.time = 1.3;   // straight into the lowered, snarling head
            }
        } else if (this.state === 'FLEE') {
            this.pos.x += (this.facingRight ? 1 : -1) * this.speed * 1.6 * dt;
            this.pos.y = Math.max(0, this.pos.y - 6 * dt);
        } else if (this.state === 'COOLDOWN') {
            this.stateTimer -= dt;
            this.facingRight = dx >= 0;
            if (this.stateTimer <= 0) {
                this.state = 'CHASE';
                this.playAnim('Gallop', true, 1.35, 0.08);
            }
        } else {
            // CHASE: gallop straight at the player
            this.facingRight = dx >= 0;
            const absDx = Math.abs(dx);
            const absDz = Math.abs(dz);
            if (p && p.isHittable() && absDx < 3.2 && absDx > 0.75 && absDz < 0.88) {
                this.state = 'TELEGRAPH';
                this.stateTimer = 0.34;
                this.pendingBark = true;
                this.playAnim('Attack', false, 1.25, 0.08);   // rears back and coils before the spring
            } else {
                const tx = dx - Math.sign(dx || 1) * 1.65;
                const dist = Math.hypot(tx, dz) || 1;
                this.vel.x = (tx / dist) * this.speed;
                this.vel.z = (dz / dist) * this.speed * 0.86;
                this.pos.x += this.vel.x * dt;
                this.pos.z += this.vel.z * dt;
                this.playAnim('Gallop', true, 1.35, 0.10);
            }
        }

        // Clamp within combat road bounds (one that is running away leaves them)
        if (this.state !== 'FLEE') this.pos.x = Math.max(minX - 1.5, Math.min(maxX + 1.5, this.pos.x));
        this.pos.z = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, this.pos.z));
        this.bodyGroup.position.y = this.pos.y;

        // Smooth nose-first yaw facing (+90 deg right, -90 deg left since model nose is +Z)
        const targetYaw = this.facingRight ? Math.PI / 2 - 0.14 : -Math.PI / 2 + 0.14;
        let diff = targetYaw - this.currentYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.currentYaw += diff * Math.min(1, dt * 14);
        this.bodyGroup.rotation.y = this.currentYaw;

        this.root.position.set(this.pos.x, 0, this.pos.z);
    }
}
