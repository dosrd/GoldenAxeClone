import * as THREE from 'three';
import { VirtualLight } from './render/lights.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { withRetry } from './loadRetry.js';

const birdLoader = new GLTFLoader();
let cachedBirdGltf = null;
let birdLoadPromise = null;

export function preloadSkyBirdModel() {
    if (cachedBirdGltf) return Promise.resolve(cachedBirdGltf);
    if (!birdLoadPromise) {
        birdLoadPromise = withRetry(() => birdLoader.loadAsync('assets/models/Stork.glb')).then((gltf) => {
            cachedBirdGltf = gltf;
            return gltf;
        });
        birdLoadPromise.catch(() => { birdLoadPromise = null; });
    }
    return birdLoadPromise;
}

let birdShadowTex = null;
function getBirdShadowTexture() {
    if (birdShadowTex) return birdShadowTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
    g.addColorStop(0.58, 'rgba(0, 0, 0, 0.24)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    birdShadowTex = new THREE.CanvasTexture(c);
    return birdShadowTex;
}

let featherFireTex = null;
function getFeatherFireTexture() {
    if (featherFireTex) return featherFireTex;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
    g.addColorStop(0.0, 'rgba(255, 250, 195, 1.0)');
    g.addColorStop(0.35, 'rgba(255, 145, 32, 0.85)');
    g.addColorStop(0.72, 'rgba(220, 42, 12, 0.35)');
    g.addColorStop(1.0, 'rgba(120, 10, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    featherFireTex = new THREE.CanvasTexture(c);
    return featherFireTex;
}

/**
 * Realistic Rigged 3D Sky Firehawk / Phoenix (Stages 6, 8 & 10):
 * - Uses Three.js's real organic morph-animated 3D flying bird GLB (`Stork.glb`)
 *   with smooth feathered wing-flapping (`AnimationMixer`), crimson-gold phoenix PBR plumage,
 *   and trailing volumetric fire embers off its wingtips!
 * - Drops magical fireballs straight down onto glowing danger rings
 * - Ground attacks cannot reach it: JUMP + ATTACK (or Hero Magic) to slay it!
 */
export class SkyFirebird {
    constructor(startX, startZ) {
        this.name = 'Sky Firehawk';
        this.maxHp = 16; // 2 jump-slashes or 1 magic storm to slay!
        this.hp = this.maxHp;
        this.alive = true;
        this.removed = false;

        this.pos = new THREE.Vector3(startX, 2.58, startZ);
        this.baseY = 2.58;
        this.facingRight = false;
        this.flapPhase = Math.random() * Math.PI * 2;
        this.dropCooldown = 2.2 + Math.random() * 1.5;
        this.telegraphTimer = 0;
        this.hitFlashTimer = 0;
        this.pendingDrop = false;
        this.retargetTimer = 0.5;
        this.targetX = startX;
        this.targetZ = startZ;

        this.root = new THREE.Group();
        this.birdGroup = new THREE.Group();
        this.root.add(this.birdGroup);

        this.mixer = null;
        this.birdMeshes = [];
        this.embers = [];
        this.emberSpawnTimer = 0;
        this.modelReady = false;

        // Warm airborne fire-phoenix aura light
        this.light = new VirtualLight(0xff5e18, 18, 10, 1.65);
        this.light.position.set(0, -0.25, 0);
        this.birdGroup.add(this.light);

        // Crisp ground shadow locked on y = 0.02 so the player can easily line up jump-slashes!
        this.shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(2.1, 1.35),
            new THREE.MeshBasicMaterial({
                map: getBirdShadowTexture(),
                transparent: true,
                depthWrite: false,
            })
        );
        this.shadow.rotation.x = -Math.PI / 2;
        this.shadow.position.y = 0.02;
        this.root.add(this.shadow);

        this.root.position.set(startX, 0, startZ);
        this.birdGroup.position.y = this.pos.y;

        // Attach real organic animated 3D flying bird GLB immediately if preloaded, else on resolve
        if (cachedBirdGltf) {
            this.attachRealBirdMesh(cachedBirdGltf);
        } else {
            preloadSkyBirdModel().then((gltf) => {
                if (!this.removed && !this.modelReady) {
                    this.attachRealBirdMesh(gltf);
                }
            }).catch((err) => console.warn('SkyFirebird GLB load failed:', err));
        }
    }

    attachRealBirdMesh(gltf) {
        this.modelReady = true;
        const srcMesh = gltf.scene.children[0];
        const birdMesh = srcMesh.clone(true);

        // Stork.glb wingspan is ~197 units along X, length ~174 along Z (nose points +Z).
        // Scale to 2.55m dramatic phoenix wingspan and orient nose cleanly along +X!
        birdMesh.scale.setScalar(0.0132);
        birdMesh.rotation.y = Math.PI / 2;

        // Upgrade into a glowing dark-fantasy Crimson & Gold Firehawk / Phoenix PBR plumage
        birdMesh.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = true;
            obj.receiveShadow = false;
            const hasVertexColors = Boolean(obj.geometry && obj.geometry.attributes && obj.geometry.attributes.color);
            const mat = new THREE.MeshStandardMaterial({
                color: 0xff7e30,
                emissive: 0x6e1404,
                emissiveIntensity: 0.65,
                roughness: 0.42,
                metalness: 0.24,
                vertexColors: hasVertexColors,
            });
            obj.material = mat;
            this.birdMeshes.push(mat);
        });

        this.birdGroup.add(birdMesh);

        // Drive authentic organic feathered wing-flap morph animation!
        if (gltf.animations && gltf.animations.length > 0) {
            this.mixer = new THREE.AnimationMixer(birdMesh);
            const action = this.mixer.clipAction(gltf.animations[0]);
            action.setEffectiveTimeScale(1.15);
            action.play();
            // Randomize wing-flap start phase so pairs of birds don't flap identically
            this.mixer.update(Math.random() * 1.2);
        }
    }

    spawnWingEmber() {
        const mat = new THREE.SpriteMaterial({
            map: getFeatherFireTexture(),
            color: this.telegraphTimer > 0 ? 0xffe878 : 0xff7420,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending, fog: false,
            depthWrite: false,
        });
        const sp = new THREE.Sprite(mat);
        const dir = this.facingRight ? -1 : 1;
        sp.position.set(
            this.pos.x + dir * (0.55 + Math.random() * 0.45),
            this.pos.y + (Math.random() - 0.5) * 0.35,
            this.pos.z + (Math.random() - 0.5) * 1.25
        );
        const sc = 0.24 + Math.random() * 0.26;
        sp.scale.set(sc, sc, 1);
        this.root.parent?.add(sp);
        this.embers.push({ sprite: sp, mat, life: 0.38, maxLife: 0.38, vy: 0.6 + Math.random() * 0.7 });
    }

    takeHit(dmg) {
        if (!this.alive) return false;
        this.hp = Math.max(0, this.hp - dmg);
        this.hitFlashTimer = 0.22;
        if (this.hp <= 0) {
            this.alive = false;
            this.fallVelY = 3.2;
            this.deathTimer = 1.1;
            return true;
        }
        return true;
    }

    /** `reach` is how far from the middle of the view it may go after him: as far as he can, or he is safe there. */
    update(dt, player, camX, reach = 5.6) {
        // Update trailing phoenix wing-fire embers
        for (let i = this.embers.length - 1; i >= 0; i--) {
            const e = this.embers[i];
            e.life -= dt;
            if (e.life <= 0) {
                e.sprite.parent?.remove(e.sprite);
                e.mat.dispose();
                this.embers.splice(i, 1);
            } else {
                const k = e.life / e.maxLife;
                e.sprite.position.y += e.vy * dt;
                e.mat.opacity = k * 0.82;
                e.sprite.scale.multiplyScalar(1 + dt * 0.5);
            }
        }

        if (this.removed) return;

        if (!this.alive) {
            this.deathTimer -= dt;
            this.fallVelY -= 16 * dt;
            this.pos.y = Math.max(0.28, this.pos.y + this.fallVelY * dt);
            this.birdGroup.position.y = this.pos.y;
            this.birdGroup.rotation.z += dt * 7.5;
            this.birdGroup.rotation.x += dt * 4.2;
            this.light.intensity = Math.max(0, this.deathTimer * 18);
            if (this.deathTimer <= 0) {
                this.removed = true;
            }
            return;
        }

        // Advance real organic wing-flap animation (faster while telegraphing fireball drop!)
        if (this.mixer) {
            this.mixer.update(dt * (this.telegraphTimer > 0 ? 1.75 : 1.0));
        }

        // Emit soft volumetric flame embers from wings as it soars!
        this.emberSpawnTimer -= dt;
        if (this.emberSpawnTimer <= 0) {
            this.emberSpawnTimer = this.telegraphTimer > 0 ? 0.035 : 0.075;
            this.spawnWingEmber();
        }

        // Graceful soaring bob
        this.flapPhase += dt * (this.telegraphTimer > 0 ? 7.5 : 4.2);
        this.pos.y = this.baseY + Math.sin(this.flapPhase) * 0.24;

        // Track player smoothly within visible camera airspace
        this.retargetTimer -= dt;
        if (this.retargetTimer <= 0 && player) {
            this.retargetTimer = 0.65 + Math.random() * 0.55;
            const offsetX = (Math.random() - 0.5) * 4.4;
            this.targetX = Math.max(camX - reach, Math.min(camX + reach, player.pos.x + offsetX));
            this.targetZ = Math.max(ROAD_MIN_Z + 0.35, Math.min(ROAD_MAX_Z - 0.35, player.pos.z + (Math.random() - 0.5) * 1.1));
        }

        const dx = this.targetX - this.pos.x;
        const dz = this.targetZ - this.pos.z;
        const dist = Math.hypot(dx, dz);
        const prevX = this.pos.x;
        if (dist > 0.25) {
            const spd = this.telegraphTimer > 0 ? 2.4 : 4.5;
            this.pos.x += (dx / dist) * spd * dt;
            this.pos.z += (dz / dist) * spd * dt;
            if (Math.abs(dx) > 0.2) this.facingRight = dx > 0;
        }

        // Bank realistically into turns!
        const velX = (this.pos.x - prevX) / Math.max(0.001, dt);
        const targetBank = Math.max(-0.32, Math.min(0.32, -dz * 0.14));
        this.birdGroup.rotation.x += (targetBank - this.birdGroup.rotation.x) * Math.min(1, dt * 6);
        this.birdGroup.rotation.z = Math.max(-0.18, Math.min(0.18, -velX * 0.025));

        const targetYaw = this.facingRight ? 0 : Math.PI;
        let yawDiff = targetYaw - this.birdGroup.rotation.y;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        this.birdGroup.rotation.y += yawDiff * Math.min(1, dt * 8);

        // Telegraph & drop magical fireball straight onto player!
        if (this.telegraphTimer > 0) {
            this.telegraphTimer -= dt;
            this.light.intensity = 38 + Math.sin(performance.now() * 0.04) * 14;
            if (this.telegraphTimer <= 0) {
                this.pendingDrop = true;
                this.dropCooldown = 3.0 + Math.random() * 1.8;
            }
        } else {
            this.light.intensity = 18;
            this.dropCooldown -= dt;
            if (player && player.isHittable() && this.dropCooldown <= 0) {
                const px = Math.abs(player.pos.x - this.pos.x);
                const pz = Math.abs(player.pos.z - this.pos.z);
                if (px < 2.2 && pz < 1.35) {
                    this.telegraphTimer = 0.55;
                }
            }
        }

        // Hit flash & telegraph glow across bird plumage
        if (this.hitFlashTimer > 0) this.hitFlashTimer -= dt;
        const flash = this.hitFlashTimer > 0;
        const telegraph = this.telegraphTimer > 0;
        for (const mat of this.birdMeshes) {
            if (flash) {
                mat.emissive.setHex(0xffffff);
                mat.emissiveIntensity = 1.4;
            } else if (telegraph) {
                mat.emissive.setHex(0xff9218);
                mat.emissiveIntensity = 1.35;
            } else {
                mat.emissive.setHex(0x6e1404);
                mat.emissiveIntensity = 0.65;
            }
        }

        this.root.position.set(this.pos.x, 0, this.pos.z);
        this.birdGroup.position.y = this.pos.y;
    }
}
