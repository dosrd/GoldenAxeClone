import * as THREE from 'three';

/**
 * 3D Combat VFX Engine:
 * - Curved glowing HDR weapon slash crescents
 * - Metallic impact sparks, dust puffs, and 3 distinct Hero Magic storms
 *   (Volcano lava pillars, Dragon Firestorm, Thunder Lightning bolts)
 * - Dynamic temporary point lights + glowing 3D pickups
 */
export class VfxManager {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.scene.add(this.group);
        this.active = [];
        this.pickups = [];
        this.projectiles = [];
        this.heroProjectiles = [];
        this.bossMagicZones = [];
    }

    clear() {
        for (const fx of this.active) {
            if (fx.obj) this.group.remove(fx.obj);
            if (fx.light) this.group.remove(fx.light);
        }
        this.active = [];
        for (const p of this.pickups) {
            this.group.remove(p.mesh);
        }
        this.pickups = [];
        for (const pr of this.projectiles) {
            if (pr.obj) this.group.remove(pr.obj);
            if (pr.warnRing) this.group.remove(pr.warnRing);
            if (pr.light) this.group.remove(pr.light);
        }
        this.projectiles = [];
        for (const hp of this.heroProjectiles) {
            if (hp.obj) this.group.remove(hp.obj);
            if (hp.light) this.group.remove(hp.light);
        }
        this.heroProjectiles = [];
        for (const z of this.bossMagicZones) {
            if (z.group) this.group.remove(z.group);
            if (z.light) this.group.remove(z.light);
        }
        this.bossMagicZones = [];
    }

    spawnSlashArc(pos, facingRight, type = 'attack1', colorHex = 0x70d6ff) {
        const arcGroup = new THREE.Group();
        const dir = facingRight ? 1 : -1;
        arcGroup.position.set(pos.x + dir * 1.1, pos.y + 1.45, pos.z + 0.15);

        const isSpin = type === 'spin';
        const innerR = isSpin ? 1.45 : 1.05;
        const outerR = isSpin ? 2.55 : 1.95;
        const thetaLen = isSpin ? Math.PI * 1.92 : Math.PI * 0.85;
        const geo = new THREE.RingGeometry(innerR, outerR, 20, 1, -thetaLen * 0.45, thetaLen);
        const mat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        if (isSpin) {
            mesh.rotation.x = -Math.PI / 2;
        } else if (type === 'attack3') {
            mesh.rotation.y = facingRight ? 0.2 : Math.PI - 0.2;
        } else if (type === 'attack2') {
            mesh.rotation.x = -Math.PI / 2.6;
            mesh.rotation.z = dir * 0.5;
        } else {
            mesh.rotation.x = -Math.PI / 2.15;
            mesh.rotation.z = facingRight ? -0.2 : Math.PI + 0.2;
        }
        arcGroup.add(mesh);
        this.group.add(arcGroup);

        this.active.push({
            obj: arcGroup,
            mat,
            life: isSpin ? 0.34 : 0.18,
            maxLife: isSpin ? 0.34 : 0.18,
            spinSpeed: isSpin ? dir * 14 : dir * 4.5,
        });
    }

    /**
     * Crisp glowing ground ring shown where the player clicks to move with the mouse.
     */
    spawnMoveRing(x, z, sprint = false) {
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.28, 0.48, 24),
            new THREE.MeshBasicMaterial({
                color: sprint ? 0xff9a2e : 0xffe066,
                transparent: true,
                opacity: 0.9,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(x, 0.04, z);
        this.group.add(ring);

        this.active.push({
            obj: ring,
            mat: ring.material,
            expandSpeed: sprint ? 1.8 : 1.2,
            life: 0.38,
            maxLife: 0.38,
        });
    }

    spawnHitBurst(pos, colorHex = 0xffbb44, heavy = false) {
        const count = heavy ? 22 : 12;
        const particles = new THREE.Group();
        particles.position.copy(pos);

        const geo = new THREE.OctahedronGeometry(heavy ? 0.13 : 0.08, 0);
        const mat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 1,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });

        const vels = [];
        for (let i = 0; i < count; i++) {
            const m = new THREE.Mesh(geo, mat);
            particles.add(m);
            const ang = Math.random() * Math.PI * 2;
            const spd = (heavy ? 4.5 : 2.8) + Math.random() * (heavy ? 5.0 : 3.2);
            vels.push(new THREE.Vector3(Math.cos(ang) * spd, 2.2 + Math.random() * 4.5, Math.sin(ang) * spd));
        }

        const light = new THREE.PointLight(colorHex, heavy ? 28 : 14, heavy ? 9 : 6, 1.8);
        light.position.copy(pos).add(new THREE.Vector3(0, 0.3, 0.8));
        this.group.add(particles);
        this.group.add(light);

        this.active.push({
            obj: particles,
            mat,
            light,
            baseLight: heavy ? 28 : 14,
            vels,
            gravity: 15,
            life: heavy ? 0.45 : 0.30,
            maxLife: heavy ? 0.45 : 0.30,
        });
    }

    /**
     * Metallic golden spark cone bursting off the hero's shield on a successful front block!
     */
    spawnBlockSparks(pos, facingRight) {
        const dir = facingRight ? 1 : -1;
        const shieldPt = pos.clone().add(new THREE.Vector3(dir * 0.72, 1.38, 0.22));
        this.spawnHitBurst(shieldPt, 0xffe880, true);

        const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.18, 0.42, 20),
            new THREE.MeshBasicMaterial({
                color: 0xfff0a8,
                transparent: true,
                opacity: 0.95,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        ring.position.copy(shieldPt);
        ring.rotation.y = facingRight ? Math.PI / 2.2 : -Math.PI / 2.2;
        this.group.add(ring);
        this.active.push({
            obj: ring,
            mat: ring.material,
            expandSpeed: 4.5,
            life: 0.24,
            maxLife: 0.24,
        });
    }

    spawnMagicStorm(centerPos, element, targets, tierPower = 1.0) {
        const col = element === 'lightning' ? 0x55d8ff : element === 'starfall' ? 0x38f298 : element === 'fire' ? 0xff3b14 : 0xff7a14;
        const coreCol = element === 'lightning' ? 0xd8f8ff : element === 'starfall' ? 0xeeffbe : 0xfff2a0;

        // Double expanding cataclysm shockwave rings
        for (let w = 0; w < 2; w++) {
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.45, 1.65 + tierPower * 0.55, 36),
                new THREE.MeshBasicMaterial({
                    color: w === 0 ? coreCol : col,
                    transparent: true,
                    opacity: 0.96,
                    blending: THREE.AdditiveBlending,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(centerPos.x, 0.08 + w * 0.14, centerPos.z);
            this.group.add(ring);
            this.active.push({
                obj: ring,
                mat: ring.material,
                expandSpeed: (w === 0 ? 14.5 : 10.0) + tierPower * 5.0,
                life: 1.05 + w * 0.2,
                maxLife: 1.05 + w * 0.2,
            });
        }

        const flashLight = new THREE.PointLight(col, 95 + tierPower * 55, 34, 1.3);
        flashLight.position.set(centerPos.x, 4.2, centerPos.z + 2.5);
        this.group.add(flashLight);
        this.active.push({
            light: flashLight,
            baseLight: 95 + tierPower * 55,
            life: 1.15,
            maxLife: 1.15,
        });

        // Towering double-layered incandescent elemental pillars / thunderbolts at every target!
        const strikePoints =
            targets.length > 0
                ? targets.map((t) => t.pos)
                : [
                      centerPos.clone().add(new THREE.Vector3(3.2, 0, 0)),
                      centerPos.clone().add(new THREE.Vector3(-3.2, 0, 0)),
                  ];
        for (const pt of strikePoints) {
            const outerGeo =
                element === 'lightning'
                    ? new THREE.CylinderGeometry(0.24 * tierPower, 0.52 * tierPower, 15, 6)
                    : new THREE.CylinderGeometry(1.15 * tierPower, 0.45 * tierPower, 9.2, 12, 1, true);
            const innerGeo =
                element === 'lightning'
                    ? new THREE.CylinderGeometry(0.10 * tierPower, 0.22 * tierPower, 15, 6)
                    : new THREE.CylinderGeometry(0.52 * tierPower, 0.20 * tierPower, 8.8, 10, 1, true);

            const outerMat = new THREE.MeshBasicMaterial({
                color: col,
                transparent: true,
                opacity: 0.92,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            });
            const innerMat = new THREE.MeshBasicMaterial({
                color: coreCol,
                transparent: true,
                opacity: 0.96,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            });

            const grp = new THREE.Group();
            grp.add(new THREE.Mesh(outerGeo, outerMat), new THREE.Mesh(innerGeo, innerMat));
            grp.position.set(pt.x, element === 'lightning' ? 7.2 : 4.4, pt.z);
            this.group.add(grp);
            this.active.push({
                obj: grp,
                mat: outerMat,
                spinSpeed: 10,
                life: 0.95,
                maxLife: 0.95,
            });
            this.spawnHitBurst(new THREE.Vector3(pt.x, 1.5, pt.z), col, true);
            this.spawnHitBurst(new THREE.Vector3(pt.x, 2.2, pt.z), coreCol, true);
        }
    }

    /**
     * Death Adder's signature rolling fire wave (death_adder_fire.char).
     */
    spawnFireball(originPos, dirX, damage = 8) {
        const group = new THREE.Group();
        const core = new THREE.Mesh(
            new THREE.SphereGeometry(0.42, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xffe066 })
        );
        const halo = new THREE.Mesh(
            new THREE.SphereGeometry(0.68, 10, 10),
            new THREE.MeshBasicMaterial({
                color: 0xff3d14,
                transparent: true,
                opacity: 0.72,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        group.add(core);
        group.add(halo);
        group.position.set(originPos.x + dirX * 1.35, 1.15, originPos.z);
        this.group.add(group);

        const light = new THREE.PointLight(0xff4e18, 26, 9, 1.6);
        light.position.copy(group.position);
        this.group.add(light);

        this.projectiles.push({
            kind: 'fireball',
            obj: group,
            light,
            pos: group.position.clone(),
            vx: dirX * 8.4,
            damage,
            heavy: true,
            life: 2.2,
            trailTimer: 0,
        });
    }

    /**
     * Detailed 3D Flaming Arrow fired by Flame Archers:
     * wooden shaft, feathered fletching, blazing molten tip, glowing fire ribbon & ember trail!
     */
    spawnFlamingArrow(originPos, dirX, damage = 8, heavy = false) {
        const group = new THREE.Group();

        // Wooden arrow shaft oriented along X
        const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(0.025, 0.025, 1.15, 8),
            new THREE.MeshStandardMaterial({ color: 0x5c3c22, roughness: 0.85 })
        );
        shaft.rotation.z = Math.PI / 2;
        group.add(shaft);

        // Feathered fletching at back end
        const fletchMat = new THREE.MeshBasicMaterial({ color: heavy ? 0xff4438 : 0xf4e8d2, side: THREE.DoubleSide });
        for (let r = 0; r < 2; r++) {
            const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.14), fletchMat);
            fin.position.set(-dirX * 0.48, 0, 0);
            fin.rotation.x = r * (Math.PI / 2);
            group.add(fin);
        }

        // Blazing arrowhead + bright fire cone + additive trail ribbon
        const tipCore = new THREE.Mesh(
            new THREE.ConeGeometry(0.095, 0.34, 8),
            new THREE.MeshBasicMaterial({ color: 0xfff29a })
        );
        tipCore.rotation.z = dirX > 0 ? -Math.PI / 2 : Math.PI / 2;
        tipCore.position.set(dirX * 0.62, 0, 0);
        group.add(tipCore);

        const flameAura = new THREE.Mesh(
            new THREE.ConeGeometry(0.18, 0.68, 8),
            new THREE.MeshBasicMaterial({
                color: heavy ? 0xff2814 : 0xff6218,
                transparent: true,
                opacity: 0.85,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        flameAura.rotation.z = dirX > 0 ? Math.PI / 2 : -Math.PI / 2;
        flameAura.position.set(dirX * 0.34, 0, 0);
        group.add(flameAura);

        const trail = new THREE.Mesh(
            new THREE.PlaneGeometry(1.1, 0.22),
            new THREE.MeshBasicMaterial({
                color: 0xff7b24,
                transparent: true,
                opacity: 0.55,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        trail.position.set(-dirX * 0.42, 0, 0);
        group.add(trail);

        const launchX = originPos.y > 0.25 ? originPos.x : originPos.x + dirX * 1.15;
        const launchY = originPos.y > 0.25 ? originPos.y : 1.48;
        group.position.set(launchX, launchY, originPos.z);
        this.group.add(group);

        const light = new THREE.PointLight(0xff6618, 22, 8, 1.7);
        light.position.copy(group.position);
        this.group.add(light);

        this.projectiles.push({
            kind: 'flaming_arrow',
            obj: group,
            light,
            pos: group.position.clone(),
            vx: dirX * (heavy ? 14.2 : 11.8),
            vy: 0,
            damage,
            heavy,
            life: 2.0,
            trailTimer: 0,
        });
    }

    /**
     * Spinning 3D Double-Headed War Axe hurled across the lane by Axe Marauders & Bone Reavers!
     * Can be JUMPED OVER, dodged in Z, or BLOCKED with your front shield!
     */
    spawnThrownAxe(originPos, dirX, damage = 8, heavy = false) {
        const group = new THREE.Group();
        const steelMat = new THREE.MeshStandardMaterial({
            color: 0xd6e2f0,
            emissive: 0x202a38,
            emissiveIntensity: 0.4,
            roughness: 0.22,
            metalness: 0.94,
        });
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x4b2e18, roughness: 0.82, metalness: 0.1 });
        const edgeMat = new THREE.MeshBasicMaterial({ color: heavy ? 0xff7038 : 0xeef8ff });

        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.045, 1.05, 8), woodMat);
        const bladeL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.055), steelMat);
        bladeL.position.set(-0.22, 0.34, 0);
        const bladeR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.055), steelMat);
        bladeR.position.set(0.22, 0.34, 0);
        const edgeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.065), edgeMat);
        edgeL.position.set(-0.42, 0.34, 0);
        const edgeR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.065), edgeMat);
        edgeR.position.set(0.42, 0.34, 0);

        // Spinning motion blur ring around the whirling axe!
        const spinRing = new THREE.Mesh(
            new THREE.RingGeometry(0.38, 0.56, 20),
            new THREE.MeshBasicMaterial({
                color: heavy ? 0xff6b2c : 0x9cd8ff,
                transparent: true,
                opacity: 0.52,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        spinRing.position.y = 0.20;
        group.add(haft, bladeL, bladeR, edgeL, edgeR, spinRing);

        group.position.set(originPos.x + dirX * 1.15, 1.38, originPos.z);
        this.group.add(group);

        const light = new THREE.PointLight(heavy ? 0xff5a22 : 0x8cc8ff, 16, 7.5, 1.7);
        light.position.copy(group.position);
        this.group.add(light);

        this.projectiles.push({
            kind: 'thrown_axe',
            obj: group,
            light,
            pos: group.position.clone(),
            vx: dirX * (heavy ? 12.6 : 10.8),
            vy: 0,
            damage,
            heavy,
            life: 2.1,
            trailTimer: 0,
        });
    }

    /**
     * Fast gleaming 3D Throwing Knife / Dagger hurled by Amazons, Lt. Bitter, & elite raiders!
     * Can be JUMPED OVER, sidestepped in Z, or BLOCKED with your front shield!
     */
    spawnThrownKnife(originPos, dirX, damage = 6, colorHex = 0xa8e8ff) {
        const group = new THREE.Group();
        const bladeMat = new THREE.MeshStandardMaterial({
            color: 0xe6f2ff,
            emissive: colorHex,
            emissiveIntensity: 0.45,
            roughness: 0.16,
            metalness: 0.96,
        });
        const hiltMat = new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.8 });
        const guardMat = new THREE.MeshStandardMaterial({ color: 0xe8bc46, roughness: 0.28, metalness: 0.9 });

        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.62, 4), bladeMat);
        blade.rotation.z = dirX > 0 ? -Math.PI / 2 : Math.PI / 2;
        blade.position.x = dirX * 0.24;

        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.06), guardMat);
        guard.position.x = -dirX * 0.05;

        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.22, 6), hiltMat);
        hilt.rotation.z = Math.PI / 2;
        hilt.position.x = -dirX * 0.18;

        const streak = new THREE.Mesh(
            new THREE.PlaneGeometry(0.95, 0.14),
            new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.62,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        streak.position.x = -dirX * 0.36;

        group.add(blade, guard, hilt, streak);
        group.position.set(originPos.x + dirX * 1.05, 1.38, originPos.z);
        this.group.add(group);

        const light = new THREE.PointLight(colorHex, 12, 6, 1.8);
        light.position.copy(group.position);
        this.group.add(light);

        this.projectiles.push({
            kind: 'thrown_knife',
            obj: group,
            light,
            pos: group.position.clone(),
            vx: dirX * 14.6,
            vy: 0,
            damage,
            heavy: false,
            life: 1.8,
            trailTimer: 0,
        });
    }

    /**
     * BOSS AOE MAGIC DANGER ZONE + FIREBALL RAIN BARRAGE:
     * 1) Marks a large glowing circular danger zone on the ground around `centerPos` for `telegraphSec` (1.45s)
     *    so the player sees it clearly and MUST RUN OUT OF THE ZONE to stay safe!
     * 2) Once charged, rains `meteorCount` blazing magic fireballs rapidly down across that danger zone!
     */
    spawnBossMagicZone(centerPos, opts = {}) {
        const radius = opts.radius ?? 2.85;
        const colorHex = opts.colorHex ?? 0xff3b14;
        const coreHex = opts.coreHex ?? 0xfff08a;
        const telegraphSec = opts.telegraphSec ?? 1.45;
        const meteorCount = opts.meteorCount ?? 7;
        const damage = opts.damage ?? 10;

        const group = new THREE.Group();
        group.position.set(centerPos.x, 0.04, centerPos.z);

        // Outer solid pulsing warning ring (clearly shows exact safe boundary to run outside of!)
        const outerMat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.92,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const outerRing = new THREE.Mesh(new THREE.RingGeometry(radius - 0.16, radius, 40), outerMat);
        outerRing.rotation.x = -Math.PI / 2;

        // Inner pulsing danger fill disc (expands from center to outer edge as countdown timer!)
        const fillMat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.24,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const fillDisc = new THREE.Mesh(new THREE.CircleGeometry(radius - 0.12, 36), fillMat);
        fillDisc.rotation.x = -Math.PI / 2;
        fillDisc.position.y = 0.005;

        // Expanding inner charge ring showing exact time remaining before meteors drop!
        const chargeMat = new THREE.MeshBasicMaterial({
            color: coreHex,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const chargeRing = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.30, 32), chargeMat);
        chargeRing.rotation.x = -Math.PI / 2;
        chargeRing.position.y = 0.012;

        // Rotating arcane rune star inside the danger zone
        const runeMat = new THREE.MeshBasicMaterial({
            color: coreHex,
            transparent: true,
            opacity: 0.52,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const runeA = new THREE.Mesh(new THREE.RingGeometry(radius * 0.56, radius * 0.62, 6), runeMat);
        runeA.rotation.x = -Math.PI / 2;
        runeA.position.y = 0.01;
        const runeB = new THREE.Mesh(new THREE.RingGeometry(radius * 0.56, radius * 0.62, 6), runeMat);
        runeB.rotation.x = -Math.PI / 2;
        runeB.rotation.z = Math.PI / 6;
        runeB.position.y = 0.01;

        group.add(outerRing, fillDisc, chargeRing, runeA, runeB);
        this.group.add(group);

        const light = new THREE.PointLight(colorHex, 34, radius * 3.8, 1.5);
        light.position.set(centerPos.x, 1.8, centerPos.z);
        this.group.add(light);

        this.bossMagicZones.push({
            group,
            light,
            center: new THREE.Vector3(centerPos.x, 0, centerPos.z),
            radius,
            colorHex,
            coreHex,
            damage,
            outerMat,
            fillMat,
            chargeRing,
            runeA,
            runeB,
            age: 0,
            telegraphSec,
            meteorsLeft: meteorCount,
            meteorInterval: 0.21,
            meteorTimer: 0,
            lingering: 0.55,
        });
    }

    /**
     * Individual blazing magic fireball/meteor raining down into a Boss AoE Magic Zone!
     */
    spawnZoneMeteor(targetPos, colorHex, coreHex, damage, zoneCenter, zoneRadius) {
        const group = new THREE.Group();
        const core = new THREE.Mesh(
            new THREE.SphereGeometry(0.36, 10, 10),
            new THREE.MeshBasicMaterial({ color: coreHex })
        );
        const aura = new THREE.Mesh(
            new THREE.SphereGeometry(0.66, 10, 10),
            new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.82,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        const tail = new THREE.Mesh(
            new THREE.ConeGeometry(0.42, 2.2, 8),
            new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.65,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        tail.position.y = 1.15;
        group.add(core, aura, tail);
        group.position.set(targetPos.x + 1.2, 9.6, targetPos.z);
        this.group.add(group);

        const light = new THREE.PointLight(colorHex, 26, 9, 1.6);
        light.position.copy(group.position);
        this.group.add(light);

        this.projectiles.push({
            kind: 'boss_meteor',
            obj: group,
            light,
            pos: group.position.clone(),
            vx: -2.4,
            vy: -17.5,
            colorHex,
            damage,
            heavy: true,
            zoneCenter: zoneCenter.clone(),
            zoneRadius,
            life: 1.5,
            trailTimer: 0,
        });
    }

    /**
     * Magical Fireball dropped straight downward from a Sky Firebird,
     * paired with a pulsing crimson danger target ring on the ground!
     */
    spawnFallingFireball(originPos, damage = 8) {
        const group = new THREE.Group();
        const core = new THREE.Mesh(
            new THREE.SphereGeometry(0.38, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xfff08a })
        );
        const aura = new THREE.Mesh(
            new THREE.SphereGeometry(0.64, 10, 10),
            new THREE.MeshBasicMaterial({
                color: 0xff3b14,
                transparent: true,
                opacity: 0.80,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        group.add(core, aura);
        group.position.set(originPos.x, Math.max(2.0, originPos.y - 0.3), originPos.z);
        this.group.add(group);

        // Glowing crimson target warning ring directly on the road below
        const warnRing = new THREE.Mesh(
            new THREE.RingGeometry(0.45, 1.05, 24),
            new THREE.MeshBasicMaterial({
                color: 0xff3818,
                transparent: true,
                opacity: 0.82,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        warnRing.rotation.x = -Math.PI / 2;
        warnRing.position.set(originPos.x, 0.035, originPos.z);
        this.group.add(warnRing);

        const light = new THREE.PointLight(0xff4c18, 28, 10, 1.6);
        light.position.copy(group.position);
        this.group.add(light);

        this.projectiles.push({
            kind: 'falling_fireball',
            obj: group,
            warnRing,
            light,
            pos: group.position.clone(),
            vx: 0,
            vy: -3.2,
            damage,
            heavy: true,
            life: 2.5,
            trailTimer: 0,
        });
    }

    /**
     * Gleaming high-velocity Hero Arrow fired by Lyra Flamebow (playable Archer Hero)!
     * Pierces across the lane hitting enemies, Wild Dogs/Hellhounds, and airborne Sky Firehawks!
     */
    spawnHeroArrow(originPos, dirX, dirZ = 0, opts = {}) {
        const heavy = Boolean(opts.heavy);
        const damage = opts.damage ?? (heavy ? 12 : 8);
        const vy = opts.vy ?? 0;
        const speed = heavy ? 20.5 : 18.0;
        const len = Math.hypot(dirX, dirZ) || 1;
        const vx = (dirX / len) * speed;
        const vz = (dirZ / len) * speed;

        const group = new THREE.Group();
        const shaftMat = new THREE.MeshStandardMaterial({ color: 0xe8d0a0, roughness: 0.55, metalness: 0.2 });
        const tipMat = new THREE.MeshBasicMaterial({ color: heavy ? 0xfff49a : 0x86ffca });
        const fletchMat = new THREE.MeshBasicMaterial({ color: heavy ? 0xffb838 : 0x34e88a, side: THREE.DoubleSide });

        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.12, 6), shaftMat);
        shaft.rotation.z = Math.PI / 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.28, 5), tipMat);
        tip.rotation.z = -Math.PI / 2;
        tip.position.x = 0.62;
        const fletchA = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.13), fletchMat);
        fletchA.position.x = -0.48;
        const fletchB = fletchA.clone();
        fletchB.rotation.x = Math.PI / 2;
        const trail = new THREE.Mesh(
            new THREE.PlaneGeometry(heavy ? 1.55 : 1.10, heavy ? 0.26 : 0.16),
            new THREE.MeshBasicMaterial({
                color: heavy ? 0xffe46b : 0x42ffa8,
                transparent: true,
                opacity: 0.68,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        trail.position.x = -0.52;
        group.add(shaft, tip, fletchA, fletchB, trail);

        const useExactOrigin = Boolean(opts.exactOrigin);
        if (useExactOrigin) {
            group.position.copy(originPos);
        } else {
            group.position.set(originPos.x + Math.sign(vx || 1) * 0.9, originPos.y + 1.44, originPos.z);
        }
        group.rotation.y = Math.atan2(-vz, vx);
        this.group.add(group);

        const light = new THREE.PointLight(heavy ? 0xffd248 : 0x38ff9c, heavy ? 22 : 14, 7.5, 1.7);
        light.position.copy(group.position);
        this.group.add(light);

        this.heroProjectiles.push({
            obj: group,
            light,
            pos: group.position.clone(),
            vx,
            vy,
            vz,
            damage,
            heavy,
            pierceLeft: heavy ? 2 : 1,
            hitSet: new Set(),
            life: 1.25,
        });
    }

    updateHeroProjectiles(dt, enemies, wildDogs, skyBirds, onHitTarget) {
        for (let i = this.heroProjectiles.length - 1; i >= 0; i--) {
            const pr = this.heroProjectiles[i];
            pr.life -= dt;
            pr.pos.x += pr.vx * dt;
            pr.pos.y += pr.vy * dt;
            pr.pos.z += pr.vz * dt;
            pr.obj.position.copy(pr.pos);
            pr.light.position.copy(pr.pos);

            const knockDir = pr.vx >= 0 ? 1 : -1;

            // 1. Check airborne Sky Firehawks (arrows can shoot them cleanly out of the sky!)
            for (const b of skyBirds) {
                if (!b.alive || pr.hitSet.has(b)) continue;
                if (Math.abs(b.pos.x - pr.pos.x) < 1.35 && Math.abs(b.pos.z - pr.pos.z) < 1.15 && Math.abs(b.pos.y - pr.pos.y) < 1.35) {
                    pr.hitSet.add(b);
                    pr.pierceLeft--;
                    this.spawnHitBurst(pr.pos, 0x62ffaa, true);
                    if (onHitTarget) onHitTarget('bird', b, pr.damage, knockDir, pr.heavy);
                    if (pr.pierceLeft <= 0) break;
                }
            }

            // 2. Check Wild War Dogs & Hellhounds
            if (pr.pierceLeft > 0) {
                for (const dog of wildDogs) {
                    if (!dog.isHittable() || pr.hitSet.has(dog)) continue;
                    if (Math.abs(dog.pos.x - pr.pos.x) < 1.05 && Math.abs(dog.pos.z - pr.pos.z) < 0.92 && pr.pos.y < 1.95) {
                        pr.hitSet.add(dog);
                        pr.pierceLeft--;
                        this.spawnHitBurst(pr.pos, 0x62ffaa, pr.heavy);
                        if (onHitTarget) onHitTarget('dog', dog, pr.damage, knockDir, pr.heavy);
                        if (pr.pierceLeft <= 0) break;
                    }
                }
            }

            // 3. Check Ground Enemies & Bosses
            if (pr.pierceLeft > 0) {
                for (const e of enemies) {
                    if (!e.isHittable() || pr.hitSet.has(e)) continue;
                    if (Math.abs(e.pos.x - pr.pos.x) < 0.98 && Math.abs(e.pos.z - pr.pos.z) < 0.92 && pr.pos.y < 2.45) {
                        pr.hitSet.add(e);
                        pr.pierceLeft--;
                        this.spawnHitBurst(pr.pos, pr.heavy ? 0xffe46b : 0x62ffaa, pr.heavy);
                        if (onHitTarget) onHitTarget('enemy', e, pr.damage, knockDir, pr.heavy);
                        if (pr.pierceLeft <= 0) break;
                    }
                }
            }

            if (pr.pierceLeft <= 0 || pr.life <= 0 || pr.pos.y < 0.08) {
                this.group.remove(pr.obj);
                this.group.remove(pr.light);
                this.heroProjectiles.splice(i, 1);
            }
        }
    }

    spawnPickup(type, pos) {
        const isPotion = type === 'potion';
        const grp = new THREE.Group();
        const goldMat = new THREE.MeshStandardMaterial({
            color: 0xffd252,
            emissive: 0x704208,
            emissiveIntensity: 0.45,
            roughness: 0.22,
            metalness: 0.94,
        });

        if (isPotion) {
            // Ornate Forged-Gold & Sapphire Arcane Magic Pendant Medallion!
            const rim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.055, 10, 24), goldMat);
            const bail = new THREE.Mesh(new THREE.TorusGeometry(0.10, 0.028, 8, 14), goldMat);
            bail.position.y = 0.38;
            const gem = new THREE.Mesh(
                new THREE.OctahedronGeometry(0.26, 1),
                new THREE.MeshStandardMaterial({
                    color: 0x3ec8ff,
                    emissive: 0x1698ff,
                    emissiveIntensity: 1.65,
                    roughness: 0.12,
                    metalness: 0.25,
                })
            );
            gem.scale.set(0.85, 1.18, 0.55);
            // 4 golden filigree claws cradling the sapphire crystal
            for (let i = 0; i < 4; i++) {
                const a = (i / 4) * Math.PI * 2;
                const claw = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.18, 5), goldMat);
                claw.position.set(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0);
                claw.rotation.z = a - Math.PI / 2;
                grp.add(claw);
            }
            const auraRing = new THREE.Mesh(
                new THREE.RingGeometry(0.36, 0.48, 24),
                new THREE.MeshBasicMaterial({
                    color: 0x62d8ff,
                    transparent: true,
                    opacity: 0.62,
                    blending: THREE.AdditiveBlending,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            const light = new THREE.PointLight(0x38baff, 16, 6.5, 1.7);
            grp.add(rim, bail, gem, auraRing, light);
        } else if (type === 'health_pill') {
            // Gleaming Two-Tone 3D Health Pill Capsule (restores 1 full Health Bar!)
            const pillPivot = new THREE.Group();
            pillPivot.rotation.z = -0.52; // Heroic 30° tilt so capsule silhouette pops clearly!

            const redMat = new THREE.MeshStandardMaterial({
                color: 0xff2636,
                emissive: 0xd41224,
                emissiveIntensity: 1.15,
                roughness: 0.14,
                metalness: 0.22,
            });
            const ivoryMat = new THREE.MeshStandardMaterial({
                color: 0xf7fff9,
                emissive: 0x52ff9a,
                emissiveIntensity: 0.55,
                roughness: 0.16,
                metalness: 0.18,
            });

            // Upper crimson half (cylinder + dome cap)
            const topBody = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.20, 18), redMat);
            topBody.position.y = 0.10;
            const topCap = new THREE.Mesh(new THREE.SphereGeometry(0.165, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), redMat);
            topCap.position.y = 0.20;

            // Lower pearlescent emerald-white half (cylinder + dome cap)
            const botBody = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.20, 18), ivoryMat);
            botBody.position.y = -0.10;
            const botCap = new THREE.Mesh(new THREE.SphereGeometry(0.165, 18, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), ivoryMat);
            botCap.position.y = -0.20;

            // Forged gold equator collar band
            const band = new THREE.Mesh(new THREE.TorusGeometry(0.168, 0.022, 8, 22), goldMat);
            band.rotation.x = Math.PI / 2;

            // Glowing medical + cross emblem on front & back of capsule
            const crossMat = new THREE.MeshBasicMaterial({ color: 0x62ff9e });
            for (const cz of [0.172, -0.172]) {
                const cv = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.14, 0.015), crossMat);
                cv.position.set(0, 0.08, cz);
                const ch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.042, 0.015), crossMat);
                ch.position.set(0, 0.08, cz);
                pillPivot.add(cv, ch);
            }

            pillPivot.add(topBody, topCap, botBody, botCap, band);
            grp.add(pillPivot);

            const healRing = new THREE.Mesh(
                new THREE.RingGeometry(0.32, 0.46, 24),
                new THREE.MeshBasicMaterial({
                    color: 0x4cff8e,
                    transparent: true,
                    opacity: 0.65,
                    blending: THREE.AdditiveBlending,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            healRing.rotation.x = -Math.PI / 2;
            healRing.position.y = -0.44;

            const light = new THREE.PointLight(0x4eff8a, 16, 6.5, 1.7);
            light.position.y = 0.1;
            grp.add(healRing, light);
        } else {
            // Ornate Arched-Lid Gilded Health Provision Chest with Glowing Emerald Vitality Emblem!
            const oakMat = new THREE.MeshStandardMaterial({ color: 0x6e361c, roughness: 0.72, metalness: 0.15 });
            const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.30, 0.42), oakMat);
            base.castShadow = true;
            const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.62, 12, 1, false, 0, Math.PI), oakMat);
            lid.rotation.z = Math.PI / 2;
            lid.position.y = 0.15;
            lid.castShadow = true;
            // Forged gold reinforcement straps & front clasp
            for (const bx of [-0.24, 0, 0.24]) {
                const strap = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.33, 0.45), goldMat);
                strap.position.x = bx;
                const arcStrap = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.025, 6, 14, Math.PI), goldMat);
                arcStrap.rotation.y = Math.PI / 2;
                arcStrap.position.set(bx, 0.15, 0);
                grp.add(strap, arcStrap);
            }
            const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.06), goldMat);
            clasp.position.set(0, 0.08, 0.22);
            // Glowing emerald-green vitality heart gem on chest clasp
            const heart = new THREE.Mesh(
                new THREE.OctahedronGeometry(0.085, 0),
                new THREE.MeshStandardMaterial({
                    color: 0x4cff88,
                    emissive: 0x18e060,
                    emissiveIntensity: 1.5,
                    roughness: 0.15,
                    metalness: 0.2,
                })
            );
            heart.position.set(0, 0.08, 0.26);
            const healRing = new THREE.Mesh(
                new THREE.RingGeometry(0.38, 0.54, 24),
                new THREE.MeshBasicMaterial({
                    color: 0x5eff96,
                    transparent: true,
                    opacity: 0.52,
                    blending: THREE.AdditiveBlending,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            healRing.rotation.x = -Math.PI / 2;
            healRing.position.y = -0.34;
            const light = new THREE.PointLight(0x4eff88, 14, 6.0, 1.7);
            light.position.y = 0.2;
            grp.add(base, lid, clasp, heart, healRing, light);
        }

        grp.position.set(pos.x, 0.68, pos.z);
        this.group.add(grp);
        this.pickups.push({ type, mesh: grp, pos: pos.clone(), age: 0 });
    }

    update(dt, player, onPickup, onProjectileHitPlayer, onMeteorImpact) {
        for (let i = this.active.length - 1; i >= 0; i--) {
            const fx = this.active[i];
            fx.life -= dt;
            if (fx.life <= 0) {
                if (fx.obj) this.group.remove(fx.obj);
                if (fx.light) this.group.remove(fx.light);
                this.active.splice(i, 1);
                continue;
            }
            const t = fx.life / fx.maxLife;
            if (fx.mat) fx.mat.opacity = t;
            if (fx.light) fx.light.intensity = fx.baseLight * t * t;
            if (fx.spinSpeed && fx.obj) fx.obj.rotation.y += fx.spinSpeed * dt;
            if (fx.expandSpeed && fx.obj) {
                const s = 1 + (1 - t) * fx.expandSpeed;
                fx.obj.scale.set(s, s, 1);
            }
            if (fx.vels && fx.obj) {
                fx.obj.children.forEach((c, idx) => {
                    const v = fx.vels[idx];
                    v.y -= fx.gravity * dt;
                    c.position.addScaledVector(v, dt);
                    c.scale.setScalar(Math.max(0.05, t));
                });
            }
        }

        for (let i = this.pickups.length - 1; i >= 0; i--) {
            const p = this.pickups[i];
            p.age += dt;
            p.mesh.rotation.y += dt * 2.6;
            p.mesh.position.y = 0.58 + Math.sin(p.age * 4.5) * 0.14;
            if (player && player.state !== 'DEAD') {
                const dx = player.pos.x - p.pos.x;
                const dz = player.pos.z - p.pos.z;
                if (dx * dx + dz * dz < 1.8 * 1.8) {
                    this.group.remove(p.mesh);
                    this.pickups.splice(i, 1);
                    if (onPickup) onPickup(p.type, p.pos);
                }
            }
        }

        // Update Boss AoE Magic Danger Zones (telegraph -> rain down fireballs!)
        for (let i = this.bossMagicZones.length - 1; i >= 0; i--) {
            const z = this.bossMagicZones[i];
            z.age += dt;
            z.runeA.rotation.z += dt * 1.4;
            z.runeB.rotation.z -= dt * 1.1;

            if (z.age < z.telegraphSec) {
                // Clear expanding charge indicator so player knows exactly when to be OUT of the zone!
                const p = z.age / z.telegraphSec;
                const s = 0.4 + p * (z.radius / 0.30);
                z.chargeRing.scale.set(s, s, 1);
                z.fillMat.opacity = 0.16 + p * 0.24 + 0.08 * Math.sin(z.age * 24);
                z.outerMat.opacity = 0.72 + 0.28 * Math.sin(z.age * 22);
                z.light.intensity = 24 + p * 36;
            } else if (z.meteorsLeft > 0) {
                z.chargeRing.visible = false;
                z.fillMat.opacity = 0.38 + 0.14 * Math.sin(z.age * 30);
                z.meteorTimer -= dt;
                if (z.meteorTimer <= 0) {
                    z.meteorTimer = z.meteorInterval;
                    z.meteorsLeft--;
                    const ang = Math.random() * Math.PI * 2;
                    const dist = Math.sqrt(Math.random()) * (z.radius * 0.82);
                    const dropPt = new THREE.Vector3(
                        z.center.x + Math.cos(ang) * dist,
                        0,
                        z.center.z + Math.sin(ang) * dist
                    );
                    this.spawnZoneMeteor(dropPt, z.colorHex, z.coreHex, z.damage, z.center, z.radius);
                }
            } else {
                z.lingering -= dt;
                const fade = Math.max(0, z.lingering / 0.55);
                z.outerMat.opacity = fade * 0.9;
                z.fillMat.opacity = fade * 0.35;
                z.light.intensity = fade * 30;
                if (z.lingering <= 0) {
                    this.group.remove(z.group);
                    this.group.remove(z.light);
                    this.bossMagicZones.splice(i, 1);
                }
            }
        }

        // Update Death Adder fireballs, Flame Archer arrows, Thrown Axes/Knives & Boss Meteors
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const pr = this.projectiles[i];
            pr.life -= dt;

            if (pr.kind === 'boss_meteor') {
                pr.pos.x += pr.vx * dt;
                pr.pos.y += pr.vy * dt;
                pr.obj.position.copy(pr.pos);
                pr.light.position.copy(pr.pos);
                if (pr.pos.y <= 0.35) {
                    this.spawnHitBurst(new THREE.Vector3(pr.pos.x, 0.45, pr.pos.z), pr.colorHex, true);
                    if (onMeteorImpact) onMeteorImpact(pr.pos);
                    if (player && player.isHittable()) {
                        // Safe if you ran OUTSIDE the marked danger zone! Hurt if still inside!
                        const inZone = Math.hypot(player.pos.x - pr.zoneCenter.x, player.pos.z - pr.zoneCenter.z) <= pr.zoneRadius;
                        const nearImpact = Math.hypot(player.pos.x - pr.pos.x, player.pos.z - pr.pos.z) <= 1.85;
                        if (inZone && nearImpact) {
                            const knockDir = player.pos.x >= pr.zoneCenter.x ? 1 : -1;
                            if (onProjectileHitPlayer) onProjectileHitPlayer(pr.damage, knockDir, true, true);
                        }
                    }
                    this.group.remove(pr.obj);
                    this.group.remove(pr.light);
                    this.projectiles.splice(i, 1);
                }
                continue;
            }

            if (pr.kind === 'falling_fireball') {
                pr.vy -= 5.8 * dt;
                pr.pos.y += pr.vy * dt;
                pr.obj.position.copy(pr.pos);
                pr.obj.rotation.y += dt * 7;
                pr.light.position.copy(pr.pos);
                if (pr.warnRing) {
                    const pulse = 0.85 + 0.25 * Math.sin(performance.now() * 0.025);
                    pr.warnRing.scale.setScalar(pulse);
                }

                // Impact on ground (y <= 0.35) -> fiery splash explosion!
                if (pr.pos.y <= 0.35) {
                    this.spawnHitBurst(new THREE.Vector3(pr.pos.x, 0.45, pr.pos.z), 0xff5a18, true);
                    if (player && player.isHittable()) {
                        const dx = player.pos.x - pr.pos.x;
                        const dz = player.pos.z - pr.pos.z;
                        if (Math.hypot(dx, dz) < 1.35 && player.pos.y < 1.45) {
                            const knockDir = dx >= 0 ? 1 : -1;
                            if (onProjectileHitPlayer) onProjectileHitPlayer(pr.damage, knockDir, true);
                        }
                    }
                    this.group.remove(pr.obj);
                    if (pr.warnRing) this.group.remove(pr.warnRing);
                    this.group.remove(pr.light);
                    this.projectiles.splice(i, 1);
                }
                continue;
            }

            pr.pos.x += pr.vx * dt;
            pr.obj.position.copy(pr.pos);
            if (pr.kind === 'flaming_arrow') {
                // Spawn subtle drifting flame embers along the arrow's flight path
                pr.trailTimer += dt;
                if (pr.trailTimer >= 0.045) {
                    pr.trailTimer = 0;
                    const sparkMat = new THREE.MeshBasicMaterial({
                        color: 0xff922b,
                        transparent: true,
                        opacity: 0.9,
                        blending: THREE.AdditiveBlending,
                        depthWrite: false,
                    });
                    const spark = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), sparkMat);
                    spark.position.copy(pr.pos);
                    this.group.add(spark);
                    this.active.push({
                        obj: spark,
                        mat: sparkMat,
                        life: 0.22,
                        maxLife: 0.22,
                        spinSpeed: 8,
                    });
                }
            } else if (pr.kind === 'thrown_axe') {
                pr.obj.rotation.z -= Math.sign(pr.vx) * dt * 21;
            } else if (pr.kind === 'thrown_knife') {
                // Sleek horizontal dagger spins slightly around its flight axis for steel glint
                pr.obj.rotation.x += dt * 18;
            } else {
                pr.obj.rotation.z -= Math.sign(pr.vx) * dt * 10;
            }
            pr.light.position.copy(pr.pos);

            let hit = false;
            const dodgeHeight = pr.kind === 'flaming_arrow' || pr.kind === 'thrown_axe' || pr.kind === 'thrown_knife' ? 1.28 : 1.35;
            if (player && player.isHittable() && player.pos.y < dodgeHeight) {
                const dx = Math.abs(player.pos.x - pr.pos.x);
                const dz = Math.abs(player.pos.z - pr.pos.z);
                if (dx < 0.92 && dz < 0.85) {
                    hit = true;
                    const burstCol = pr.kind === 'thrown_knife' ? 0xb8f0ff : pr.kind === 'thrown_axe' ? 0xd8f0ff : pr.kind === 'flaming_arrow' ? 0xff7b1c : 0xff5522;
                    this.spawnHitBurst(pr.pos, burstCol, true);
                    if (onProjectileHitPlayer) onProjectileHitPlayer(pr.damage, Math.sign(pr.vx), Boolean(pr.heavy), false);
                }
            }
            if (hit || pr.life <= 0) {
                this.group.remove(pr.obj);
                this.group.remove(pr.light);
                this.projectiles.splice(i, 1);
            }
        }
    }
}
