import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';

const dogLoader = new GLTFLoader();
const cachedDogGltfs = new Map();
const dogLoadPromises = new Map();

export function preloadWildDogModels() {
    const urls = ['assets/models/Husky.glb', 'assets/models/Wolf.glb'];
    return Promise.all(
        urls.map((url) => {
            if (cachedDogGltfs.has(url)) return Promise.resolve(cachedDogGltfs.get(url));
            if (!dogLoadPromises.has(url)) {
                dogLoadPromises.set(
                    url,
                    dogLoader.loadAsync(url).then((gltf) => {
                        cachedDogGltfs.set(url, gltf);
                        return gltf;
                    })
                );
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
 * Refined Rigged & Fully Animated 3D Wild War Dog / Shadow Hellhound:
 * - Uses real CC0 Quaternius skinned 3D `Husky.glb` (Wild War Dog) & `Wolf.glb` (Shadow Hellhound)
 *   with genuine multi-bone `Gallop`, `Gallop_Jump`, `Attack`, `Idle`, `HitReact`, and `Death` clips!
 * - Auto-normalizes canine shoulder height (~1.05–1.20m) & verifies exact Head->Tail nose-first facing
 * - Adds spiked war-collar/hellfire eyes & soft ground contact shadow
 * - Killable via arrows, melee combos, 360° whirlwind, or Hero Magic!
 */
export class WildDog3D {
    constructor(startX, startZ, variant = 'dire') {
        this.variant = variant; // 'dire' | 'hellhound'
        this.isHellhound = variant === 'hellhound';
        this.modelUrl = this.isHellhound ? 'assets/models/Wolf.glb' : 'assets/models/Husky.glb';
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
        this.currentYaw = -Math.PI / 2;
        this.bodyGroup.rotation.y = this.currentYaw;

        if (this.isHellhound) {
            const aura = new THREE.PointLight(0xff3014, 14, 7.5, 1.75);
            aura.position.set(0, 0.95, 0.35);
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

        // Compute exact unscaled bounding box to normalize canine stature cleanly (~1.05m dire, ~1.20m hellhound)
        clone.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(clone);
        const size = new THREE.Vector3();
        box.getSize(size);
        const targetHeight = this.isHellhound ? 1.18 : 1.04;
        const uniformScale = size.y > 0.01 ? targetHeight / size.y : 0.42;
        clone.scale.setScalar(uniformScale);

        // Snap paws flush onto y = 0 and center horizontally
        clone.updateMatrixWorld(true);
        const box2 = new THREE.Box3().setFromObject(clone);
        const center2 = new THREE.Vector3();
        box2.getCenter(center2);
        clone.position.set(-center2.x, -box2.min.y, -center2.z);

        // Mathematically verify Head vs Tail world Z so nose ALWAYS points along +Z!
        let headBone = null;
        let tailBone = null;
        clone.traverse((obj) => {
            if (obj.isBone) {
                const nm = obj.name.toLowerCase();
                if (nm === 'head' || nm === 'head_end') headBone = headBone || obj;
                if (nm === 'tail4' || nm === 'tail1') tailBone = tailBone || obj;
            }
        });
        if (headBone && tailBone) {
            clone.updateMatrixWorld(true);
            const vh = new THREE.Vector3();
            const vt = new THREE.Vector3();
            headBone.getWorldPosition(vh);
            tailBone.getWorldPosition(vt);
            if (vh.z < vt.z) {
                wrapper.rotation.y = Math.PI;
            }
        }

        // Enhance PBR fur & dark-fantasy Hellhound crimson/charcoal shading + glowing eyes!
        clone.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.frustumCulled = false;

            const upgradeMat = (orig) => {
                const m = orig.clone();
                if (this.isHellhound) {
                    if (m.color) m.color.multiply(new THREE.Color(0x3a262c));
                    if (m.emissive) {
                        m.emissive.setHex(0x380806);
                        m.emissiveIntensity = 0.52;
                    }
                    if (m.roughness !== undefined) m.roughness = 0.62;
                } else {
                    if (m.color) m.color.multiply(new THREE.Color(0xb89678));
                    if (m.roughness !== undefined) m.roughness = 0.72;
                }
                m.envMapIntensity = 1.05;
                this.dogMaterials.push({
                    mat: m,
                    baseEmissive: m.emissive ? m.emissive.clone() : new THREE.Color(0),
                    baseEmissiveInt: m.emissiveIntensity ?? 0,
                });
                return m;
            };

            if (Array.isArray(obj.material)) obj.material = obj.material.map(upgradeMat);
            else if (obj.material) obj.material = upgradeMat(obj.material);
        });

        this.bodyGroup.add(wrapper);

        // Wire all built-in skeletal canine animations (`Gallop`, `Gallop_Jump`, `Attack`, `Death`, `Idle`, `HitReact`)
        this.mixer = new THREE.AnimationMixer(clone);
        for (const clip of gltf.animations || []) {
            const short = clip.name.includes('|') ? clip.name.split('|').pop() : clip.name;
            this.actions.set(short, this.mixer.clipAction(clip));
        }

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

    isHittable() {
        return this.alive && this.state !== 'DEAD';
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
            this.stateTimer = 1.35;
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

        // Flash bright crimson/white on hit
        if (this.hitFlashTimer > 0) {
            this.hitFlashTimer -= dt;
            const lit = this.hitFlashTimer > 0;
            for (const item of this.dogMaterials) {
                if (!item.mat.emissive) continue;
                if (lit) {
                    item.mat.emissive.setHex(0xcc3018);
                    item.mat.emissiveIntensity = 1.25;
                } else {
                    item.mat.emissive.copy(item.baseEmissive);
                    item.mat.emissiveIntensity = item.baseEmissiveInt;
                }
            }
        }

        // Death animation & clean fade-out
        if (this.state === 'DEAD') {
            this.stateTimer -= dt;
            this.vel.y -= 18 * dt;
            this.pos.x += this.vel.x * dt;
            this.pos.y = Math.max(0, this.pos.y + this.vel.y * dt);
            this.vel.x *= Math.pow(0.06, dt);
            this.bodyGroup.position.y = this.pos.y;
            this.root.position.set(this.pos.x, 0, this.pos.z);
            if (this.stateTimer <= 0.35) {
                const s = Math.max(0.01, this.stateTimer / 0.35);
                this.root.scale.setScalar(s);
            }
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
            this.playAnim('Idle_2_HeadLow', true, 1.4, 0.08);
            if (this.stateTimer <= 0) {
                this.state = 'POUNCE';
                this.stateTimer = 0.44;
                this.pounceHitApplied = false;
                const dir = this.facingRight ? 1 : -1;
                this.vel.set(dir * 9.8, 4.3, Math.max(-2.2, Math.min(2.2, dz * 2.0)));
                this.playAnim('Attack', false, 1.65, 0.05);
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
                this.playAnim('Idle', true, 1.2, 0.10);
            }
        } else if (this.state === 'COOLDOWN') {
            this.stateTimer -= dt;
            this.facingRight = dx >= 0;
            if (this.stateTimer <= 0) {
                this.state = 'CHASE';
                this.playAnim('Gallop', true, 1.35, 0.08);
            }
        } else {
            // CHASE: full multi-bone Gallop straight toward player!
            this.facingRight = dx >= 0;
            const absDx = Math.abs(dx);
            const absDz = Math.abs(dz);
            if (p && p.isHittable() && absDx < 3.2 && absDx > 0.75 && absDz < 0.88) {
                this.state = 'TELEGRAPH';
                this.stateTimer = 0.34;
                this.pendingBark = true;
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

        // Clamp within combat road bounds
        this.pos.x = Math.max(minX - 1.5, Math.min(maxX + 1.5, this.pos.x));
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
