import * as THREE from 'three';
import { VirtualLight } from './render/lights.js';
import { tickFire, makeFlame, firePalette, getRuneCircleTexture, getGlowTexture, getScorchTexture, getStripTexture } from './fireFx.js';

/**
 * Combat effects: weapon trails, impact sparks, shockwaves, warning rings,
 * the heroes' arts, enemy projectiles, boss danger zones and pickups.
 *
 * Lights here are VirtualLights (see render/lights.js): they never change the
 * number of real lights in the scene, so spawning an effect cannot trigger a
 * shader rebuild.
 */
function disposeTree(obj) {
    obj.traverse((o) => {
        // Geometry shared between effects (flame quads) outlives any one of them.
        if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
        const m = o.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else if (m) m.dispose();
    });
}

// How bright an enemy's cut is, from the inner edge of its arc to the outer: soft on both sides, hottest near the rim.
const CUT = [0, 0.05, 0.18, 0.45, 1, 0];

/** The arc of an enemy's cut. It thins out towards both ends, where a plain ring would be chopped off. */
function softArc(inner, outer, start, length, n = 24) {
    const geo = new THREE.RingGeometry(inner, outer, n, CUT.length - 1, start, length);
    const shade = [];
    for (const across of CUT) for (let i = 0; i <= n; i++) {
        const v = across * Math.sin((Math.PI * i) / n) ** 1.4;
        shade.push(v, v, v);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
    return geo;
}

/** A capsule standing up, its two halves in different colours with a gold band between them. */
function capsule(topMat, botMat, bandMat) {
    const body = new THREE.Group();
    const r = 0.165;
    for (const [mat, up] of [[topMat, 1], [botMat, -1]]) {
        const half = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.20, 18), mat);
        half.position.y = up * 0.10;
        const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12, 0, Math.PI * 2, up > 0 ? 0 : Math.PI / 2, Math.PI / 2), mat);
        cap.position.y = up * 0.20;
        body.add(half, cap);
    }
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.168, 0.022, 8, 22), bandMat);
    band.rotation.x = Math.PI / 2;
    body.add(band);
    return body;
}

/** A flat heart, as wide as it is high. */
function heartShape(size) {
    const s = size / 2;
    const h = new THREE.Shape();
    h.moveTo(0, -s);
    h.bezierCurveTo(-s * 0.5, -s * 0.45, -s, -s * 0.1, -s, s * 0.4);
    h.bezierCurveTo(-s, s * 1.05, -s * 0.15, s * 1.1, 0, s * 0.5);
    h.bezierCurveTo(s * 0.15, s * 1.1, s, s * 1.05, s, s * 0.4);
    h.bezierCurveTo(s, -s * 0.1, s * 0.5, -s * 0.45, 0, -s);
    return new THREE.ShapeGeometry(h, 8);
}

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

        // One flame and one glow sprite live for the whole session, out of sight below the
        // ground, so their shaders are built during a chapter's warm-up, not on the first cast.
        const pilot = makeFlame({ width: 0.01, height: 0.01 });
        pilot.position.set(0, -40, 0);
        const pilotGlow = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getGlowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0.01,
        }));
        pilotGlow.position.set(0, -40, 0);
        pilotGlow.scale.setScalar(0.01);
        this.scene.add(pilot, pilotGlow);
        // The same for every kind of unlit surface the effects use: a shader is thrown away with the last
        // material that uses it, and building it again in the middle of a fight costs a tenth of a second.
        const speck = new THREE.PlaneGeometry(0.01, 0.01);
        const kinds = ['map', 'alphaMap'].map((slot) => new THREE.SpriteMaterial({ [slot]: getGlowTexture(), transparent: true, depthWrite: false }));
        for (const side of [THREE.FrontSide, THREE.DoubleSide]) for (const fog of [false, true]) {
            for (const map of [null, getGlowTexture()]) kinds.push(new THREE.MeshBasicMaterial({ map, side, fog, transparent: true, depthWrite: false }));
            kinds.push(new THREE.MeshBasicMaterial({ side, fog }));
        }
        kinds.push(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, transparent: true, depthWrite: false }));
        for (const mat of kinds) {
            const o = mat.isSpriteMaterial ? new THREE.Sprite(mat) : new THREE.Mesh(speck, mat);
            o.position.set(0, -40, 0);
            o.scale.setScalar(0.01);
            this.scene.add(o);
        }
    }

    clear() {
        for (const fx of this.active) {
            if (fx.obj) { this.group.remove(fx.obj); disposeTree(fx.obj); }
            if (fx.light) this.group.remove(fx.light);
        }
        this.active = [];
        for (const p of this.pickups) {
            this.group.remove(p.mesh);
        }
        this.pickups = [];
        for (const pr of this.projectiles) {
            if (pr.obj) { this.group.remove(pr.obj); disposeTree(pr.obj); }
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
            if (z.group) { this.group.remove(z.group); disposeTree(z.group); }
            if (z.light) this.group.remove(z.light);
        }
        this.bossMagicZones = [];
    }

    spawnSlashArc(pos, facingRight, type = 'attack1', colorHex = 0x70d6ff) {
        const arcGroup = new THREE.Group();
        const dir = facingRight ? 1 : -1;
        arcGroup.position.set(pos.x + dir * 1.1, pos.y + 1.45, pos.z + 0.15);

        const isSpin = type === 'spin';
        // The backhand cut is a flat sweep about the fighter: from the off side, across the front, round behind.
        const isBackhand = type === 'backhand';
        // (a thin trail of the blade's tip: part of it passes between the fighter and the camera)
        const innerR = isSpin ? 1.45 : isBackhand ? 1.95 : 1.05;
        const outerR = isSpin ? 2.55 : isBackhand ? 2.5 : 1.95;
        const thetaLen = isSpin ? Math.PI * 1.92 : isBackhand ? Math.PI * 1.2 : Math.PI * 0.85;
        if (isBackhand) arcGroup.position.set(pos.x + dir * 0.25, pos.y + 1.68, pos.z);
        const isFoe = type === 'foe';
        const geo = isFoe
            ? softArc(innerR, outerR, -thetaLen * 0.45, thetaLen)
            : new THREE.RingGeometry(innerR, outerR, 20, 1, isBackhand ? -Math.PI * 0.82 : -thetaLen * 0.45, thetaLen);
        const mat = new THREE.MeshBasicMaterial({
            color: colorHex,
            vertexColors: isFoe,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending, fog: false,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        if (isSpin) {
            mesh.rotation.x = -Math.PI / 2;
        } else if (isBackhand) {
            mesh.rotation.x = -Math.PI / 2;
            if (!facingRight) arcGroup.rotation.y = Math.PI;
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
            life: isSpin ? 0.34 : isBackhand ? 0.22 : 0.18,
            maxLife: isSpin ? 0.34 : isBackhand ? 0.22 : 0.18,
            spinSpeed: isSpin ? dir * 14 : isBackhand ? -7 : dir * 4.5,
            maxOpacity: isBackhand ? 0.6 : 1,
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
                blending: THREE.AdditiveBlending, fog: false,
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
            blending: THREE.AdditiveBlending, fog: false,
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

        const light = new VirtualLight(colorHex, heavy ? 28 : 14, heavy ? 9 : 6, 1.8);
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

    /** Expanding ground ring for slams, landings and parries. */
    spawnShockwave(pos, radius = 3.2, colorHex = 0xffb060, life = 0.42) {
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.72, 1.0, 48),
            new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 1,
                blending: THREE.AdditiveBlending, fog: false,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.06, pos.z);
        this.group.add(ring);
        const light = new VirtualLight(colorHex, 30, radius * 2.6, 1.7);
        light.position.set(pos.x, 0.9, pos.z + 0.6);
        this.group.add(light);
        this.active.push({ obj: ring, mat: ring.material, growTo: radius, light, baseLight: 30, life, maxLife: life });
    }

    /** Pulsing disc on the ground that warns of an incoming area attack. */
    spawnGroundTell(pos, radius = 3.2, dur = 0.8, colorHex = 0xff4a20) {
        const g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending, fog: false,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 48), mat);
        const rim = new THREE.Mesh(new THREE.RingGeometry(radius * 0.94, radius, 64), mat);
        rim.position.z = 0.01;
        disc.scale.setScalar(0.55);
        g.add(disc, rim);
        g.rotation.x = -Math.PI / 2;
        g.position.set(pos.x, 0.05, pos.z);
        this.group.add(g);
        this.active.push({ obj: g, mat, fadeIn: 0.25, maxOpacity: 0.5, life: dur, maxLife: dur });
        return g;
    }

    /**
     * The same warning for a blow along a line: a strip `length` by `width` metres that starts at `from` and runs
     * off at world angle `angle` (0 along +X, growing toward the camera). It fills from `from` outward, and is full
     * when the blow comes.
     */
    spawnStripTell(from, angle, length, width, dur = 0.8, colorHex = 0xff4a20) {
        const g = new THREE.Group();
        const strip = (opacity) => {
            const m = new THREE.Mesh(
                new THREE.PlaneGeometry(1, width).translate(0.5, 0, 0),
                new THREE.MeshBasicMaterial({
                    map: getStripTexture(), color: colorHex, transparent: true, opacity, depthWrite: false,
                    blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
                })
            );
            m.rotation.x = -Math.PI / 2;
            m.scale.x = length;
            g.add(m);
            return m;
        };
        const outline = strip(0);
        const fill = strip(0);
        fill.position.y = 0.008;
        g.rotation.y = -angle;
        g.position.set(from.x, (from.y || 0) + 0.05, from.z);
        this.group.add(g);
        this.active.push({
            obj: g, keepOpacity: true, life: dur, maxLife: dur,
            tick: (dt, age) => {
                outline.material.opacity = Math.min(1, age / 0.2) * (0.5 + 0.12 * Math.sin(age * dur * 26));
                fill.material.opacity = 0.75 * Math.min(1, age / 0.1);
                fill.scale.x = Math.max(0.01, length * Math.min(1, age * 1.04));
            },
        });
        return g;
    }

    /** Take a warning off the ground early: the blow it stood for is not coming. */
    dropTell(tell) {
        const fx = this.active.find((a) => a.obj === tell);
        if (fx) fx.life = Math.min(fx.life, 1e-3);
    }

    /** Spark cone off a shield on a successful block. */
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
                blending: THREE.AdditiveBlending, fog: false,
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

    // =====================================================================
    // Hero magic: four forms, three strengths
    // =====================================================================

    /** Hold back the last `n` effects that were spawned until `delay` seconds from now. */
    delayLast(n, delay) {
        if (delay <= 0) return;
        for (let i = this.active.length - n; i < this.active.length; i++) {
            const fx = this.active[i];
            if (!fx) continue;
            fx.delay = delay;
            if (fx.obj) fx.obj.visible = false;
            if (fx.light) fx.light.intensity = 0;
        }
    }

    /** Loose particles thrown outward: sparks when additive, dust and rubble when not. */
    burst(pos, { color = 0xffffff, count = 10, speed = 3, up = 3, gravity = 12, size = 0.1, life = 0.5, additive = true, opacity = 1 } = {}) {
        const g = new THREE.Group();
        g.position.copy(pos);
        const geo = additive ? new THREE.OctahedronGeometry(size, 0) : new THREE.DodecahedronGeometry(size, 0);
        const mat = new THREE.MeshBasicMaterial({
            color, transparent: true, opacity, depthWrite: false, fog: !additive,
            blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        });
        const vels = [];
        for (let i = 0; i < count; i++) {
            const m = new THREE.Mesh(geo, mat);
            m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
            g.add(m);
            const a = Math.random() * Math.PI * 2;
            const sp = speed * (0.5 + Math.random());
            vels.push(new THREE.Vector3(Math.cos(a) * sp, up * (0.4 + Math.random()), Math.sin(a) * sp * 0.6));
        }
        this.group.add(g);
        this.active.push({ obj: g, mat, vels, gravity, life, maxLife: life, maxOpacity: opacity });
    }

    /**
     * @param {'lightning'|'fire'|'stones'|'whirlwind'|'arrows'} form
     * @param {THREE.Vector3} center the caster
     * @param {{pos: THREE.Vector3, delay: number}[]} strikes where and when each blow lands
     * @param {number} level 1-3: how much of the field the spell fills
     * @param {number} reach how far the spell extends from the caster
     */
    spawnArt(form, center, strikes, level, reach) {
        const tint = { lightning: 0x8fdcff, fire: 0xff8a30, stones: 0xd8b888, whirlwind: 0xc8f0ff, arrows: 0xb4dc5a }[form] || 0xffffff;
        this.spawnShockwave(center, 2.2 + level * 0.9, tint, 0.45);

        // Extra blows that land on empty ground, so a stronger cast fills more of the field.
        const all = strikes.map((st) => ({ pos: st.pos, delay: st.delay }));
        const extras = form === 'whirlwind' ? 0 : 1 + level * 2;
        for (let i = 0; i < extras; i++) {
            all.push({
                pos: new THREE.Vector3(center.x + (Math.random() * 2 - 1) * reach, 0, (Math.random() * 2 - 1) * 2.8),
                delay: 0.25 + Math.random() * 0.6,
            });
        }

        if (form === 'lightning') {
            for (const st of all) this.artBolt(st.pos, st.delay, 0.8 + level * 0.2);
        } else if (form === 'fire') {
            for (const st of all) this.artFireball(st.pos, st.delay, 0.8 + level * 0.15);
        } else if (form === 'stones') {
            for (const st of all) this.artBoulder(st.pos, st.delay, 0.8 + level * 0.15);
        } else if (form === 'whirlwind') {
            this.artTwister(center, 1, reach, level);
            this.artTwister(center, -1, reach, level);
        } else if (form === 'arrows') {
            for (const st of all) this.artArrowRain(st.pos, st.delay, 0.8 + level * 0.15);
        }
    }

    /**
     * A flight of dark arrows dropping steeply on one spot. The last of them lands dead on it at `delay`,
     * with the blow; the rest fall round it a moment earlier and all stand in the ground for a while.
     */
    artArrowRain(pos, delay, scale) {
        const flight = 0.30;
        const stand = 0.95;                       // how long a spent arrow stays planted
        const life = flight + stand;
        const count = 4 + Math.round(scale * 2);
        const down = new THREE.Vector3(0, -1, 0);
        for (let i = 0; i < count; i++) {
            const last = i === count - 1;
            const arrow = new THREE.Group();
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.2, 6),
                new THREE.MeshStandardMaterial({ color: 0x2c2118, roughness: 0.85, metalness: 0.05 }));
            const head = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 6),
                new THREE.MeshStandardMaterial({ color: 0xaab4ae, roughness: 0.35, metalness: 0.9 }));
            head.rotation.x = Math.PI;
            head.position.y = -0.68;
            const vanes = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.26, 4),
                new THREE.MeshStandardMaterial({ color: 0x9ad85a, emissive: 0x3c7a1c, emissiveIntensity: 0.9, roughness: 0.7 }));
            vanes.position.y = 0.48;
            arrow.add(shaft, head, vanes);
            arrow.traverse((c) => { if (c.isMesh) c.castShadow = true; });

            const spread = last ? 0 : 1;
            const to = new THREE.Vector3(pos.x + (Math.random() - 0.5) * 1.7 * scale * spread, 0.42, pos.z + (Math.random() - 0.5) * 1.2 * scale * spread);
            const from = new THREE.Vector3(to.x - 2.4 - Math.random() * 0.8, 12.5, to.z - 0.5);
            arrow.quaternion.setFromUnitVectors(down, to.clone().sub(from).normalize());
            arrow.position.copy(from);
            this.group.add(arrow);

            let landed = false;
            this.active.push({
                obj: arrow, keepOpacity: true, life, maxLife: life,
                tick: (dt, age) => {
                    const k = Math.min(1, (age * life) / flight);
                    if (k < 1) { arrow.position.lerpVectors(from, to, k); return; }
                    if (!landed) {
                        landed = true;
                        arrow.position.copy(to);
                        const at = new THREE.Vector3(to.x, 0.1, to.z);
                        this.burst(at, { color: 0x8a7a5c, count: 4, speed: 2.0, up: 2.4, gravity: 12, size: 0.13, life: 0.5, additive: false, opacity: 0.45 });
                        if (last) {
                            this.spawnShockwave(pos, 1.9 * scale, 0xb4dc5a, 0.34);
                            this.burst(new THREE.Vector3(pos.x, 0.9, pos.z), { color: 0xd6ff9a, count: 9, speed: 3.6, up: 3.2, gravity: 9, size: 0.09, life: 0.45 });
                        }
                    }
                    // near the end the shaft sinks out of sight
                    const left = (1 - age) * life;
                    if (left < 0.25) arrow.position.y = to.y - (1 - left / 0.25) * 1.3;
                },
            });
            // the others come down a little ahead of the one that carries the blow
            const early = last ? 0 : 0.04 + Math.random() * 0.18;
            this.delayLast(1, Math.max(0, delay - flight - early));
        }
    }

    artBolt(pos, delay, scale) {
        // A jagged path from the clouds to the ground, drawn as camera-facing ribbons.
        const path = (from, to, n, jitter) => {
            const pts = [];
            for (let i = 0; i <= n; i++) {
                const k = i / n;
                const j = i === 0 || i === n ? 0 : (Math.random() - 0.5) * jitter;
                pts.push(new THREE.Vector3(from.x + (to.x - from.x) * k + j, from.y + (to.y - from.y) * k, to.z));
            }
            return pts;
        };
        const main = path(new THREE.Vector3(pos.x + (Math.random() - 0.5) * 5, 15, pos.z), new THREE.Vector3(pos.x, 0, pos.z), 12, 1.5);
        // One or two forks that split off part-way down and die out in the air.
        const forks = [];
        for (let f = 0; f < 2; f++) {
            const at = main[3 + Math.floor(Math.random() * 5)];
            forks.push(path(at, new THREE.Vector3(at.x + (Math.random() - 0.5) * 6, at.y - 2.5 - Math.random() * 3, pos.z), 5, 0.9));
        }
        const ribbon = (w) => {
            const verts = [];
            const add = (pts, width) => {
                for (let i = 0; i < pts.length - 1; i++) {
                    const a = pts[i];
                    const b = pts[i + 1];
                    verts.push(a.x - width, a.y, a.z, a.x + width, a.y, a.z, b.x + width, b.y, b.z, a.x - width, a.y, a.z, b.x + width, b.y, b.z, b.x - width, b.y, b.z);
                }
            };
            add(main, w);
            for (const fk of forks) add(fk, w * 0.5);
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
            return geo;
        };
        const mk = (r, g, b) => {
            const m = new THREE.MeshBasicMaterial({ transparent: true, opacity: 1, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, depthWrite: false });
            m.color.setRGB(r, g, b); // brighter than white so the bloom catches it
            return m;
        };
        const glowMat = mk(0.25, 0.7, 1.5);
        const coreMat = mk(2.4, 2.7, 3.2);
        const grp = new THREE.Group();
        grp.add(new THREE.Mesh(ribbon(0.13 * scale), glowMat), new THREE.Mesh(ribbon(0.04 * scale), coreMat));
        this.group.add(grp);
        const light = new VirtualLight(0x9fdcff, 120, 16, 1.5);
        light.position.set(pos.x, 2.2, pos.z + 1.2);
        this.group.add(light);
        this.active.push({
            obj: grp, mat: glowMat, keepOpacity: true, light, baseLight: 120, life: 0.34, maxLife: 0.34,
            tick: (dt, age) => {
                const flick = age > 0.7 ? (1 - age) / 0.3 : 0.55 + Math.random() * 0.45;
                glowMat.opacity = flick;
                coreMat.opacity = flick;
            },
        });
        this.spawnShockwave(pos, 1.5 * scale, 0x9fe4ff, 0.3);
        this.burst(new THREE.Vector3(pos.x, 0.3, pos.z), { color: 0xbfeaff, count: 9, speed: 4.5, up: 5, size: 0.07, life: 0.4 });
        this.delayLast(3, delay);
    }

    artFireball(pos, delay, scale) {
        const flight = 0.42;
        const from = new THREE.Vector3(pos.x - 5.5 + (Math.random() - 0.5) * 3, 12, pos.z - 0.6);
        const to = new THREE.Vector3(pos.x, 0.35, pos.z);
        const grp = new THREE.Group();
        const coreMat = new THREE.MeshBasicMaterial({ fog: false });
        coreMat.color.setRGB(3.2, 1.9, 0.6);
        const haloMat = new THREE.MeshBasicMaterial({ color: 0xff6a1c, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, fog: false, depthWrite: false });
        grp.add(new THREE.Mesh(new THREE.SphereGeometry(0.3 * scale, 12, 10), coreMat));
        grp.add(new THREE.Mesh(new THREE.SphereGeometry(0.62 * scale, 12, 10), haloMat));
        // Tail: fading puffs strung out behind the head.
        const back = from.clone().sub(to).normalize();
        for (let i = 1; i <= 5; i++) {
            const puff = new THREE.Mesh(new THREE.SphereGeometry((0.5 - i * 0.07) * scale, 8, 6), haloMat);
            puff.position.copy(back).multiplyScalar(i * 0.5 * scale);
            grp.add(puff);
        }
        grp.position.copy(from);
        this.group.add(grp);
        const light = new VirtualLight(0xff7a28, 70, 13, 1.6);
        grp.add(light);
        this.active.push({
            obj: grp, keepOpacity: true, life: flight, maxLife: flight,
            tick: (dt, age) => grp.position.lerpVectors(from, to, age),
            onEnd: () => {
                const at = new THREE.Vector3(pos.x, 0.5, pos.z);
                this.spawnShockwave(pos, 2.5 * scale, 0xff7a28, 0.4);
                this.burst(at, { color: 0xffb040, count: 16, speed: 5.5, up: 6, size: 0.12, life: 0.55 });
                this.burst(at, { color: 0x3a2c28, count: 8, speed: 2.2, up: 3.5, gravity: 2, size: 0.3, life: 0.8, additive: false, opacity: 0.45 });
                const blast = new THREE.Mesh(new THREE.SphereGeometry(0.6, 14, 10), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, fog: false, depthWrite: false }));
                blast.material.color.setRGB(2.4, 1.2, 0.35);
                blast.position.copy(at);
                this.group.add(blast);
                this.active.push({ obj: blast, mat: blast.material, life: 0.28, maxLife: 0.28, tick: (d, a) => blast.scale.setScalar(1 + a * 2.0 * scale) });
            },
        });
        this.delayLast(1, Math.max(0, delay - flight));
    }

    artBoulder(pos, delay, scale) {
        const flight = 0.5;
        const r = (0.5 + Math.random() * 0.3) * scale;
        const rock = new THREE.Mesh(
            new THREE.DodecahedronGeometry(r, 0),
            new THREE.MeshStandardMaterial({ color: 0x6f665c, roughness: 1, metalness: 0, flatShading: true })
        );
        rock.castShadow = true;
        const drift = (Math.random() - 0.5) * 2.4;
        const from = new THREE.Vector3(pos.x + drift, 13, pos.z);
        const to = new THREE.Vector3(pos.x, r * 0.5, pos.z);
        rock.position.copy(from);
        const spin = new THREE.Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4);
        this.group.add(rock);
        this.active.push({
            obj: rock, keepOpacity: true, life: flight, maxLife: flight,
            tick: (dt, age) => {
                rock.position.lerpVectors(from, to, age * age); // accelerating fall
                rock.rotation.x += spin.x * dt;
                rock.rotation.y += spin.y * dt;
                rock.rotation.z += spin.z * dt;
            },
            onEnd: () => {
                const at = new THREE.Vector3(pos.x, 0.25, pos.z);
                this.spawnShockwave(pos, 2.2 * scale, 0xd8b888, 0.38);
                this.burst(at, { color: 0x6f665c, count: 9, speed: 4.5, up: 5.5, gravity: 17, size: 0.2 * scale, life: 0.85, additive: false });
                this.burst(at, { color: 0xb8a48a, count: 10, speed: 3.2, up: 2.4, gravity: 1.5, size: 0.42, life: 0.9, additive: false, opacity: 0.4 });
            },
        });
        this.delayLast(1, Math.max(0, delay - flight));
    }

    getWindTexture() {
        if (this.windTex) return this.windTex;
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const ctx = c.getContext('2d');
        ctx.lineCap = 'round';
        for (let i = 0; i < 26; i++) {
            const y = Math.random() * 256;
            const x = Math.random() * 256;
            const len = 60 + Math.random() * 120;
            ctx.strokeStyle = `rgba(255,255,255,${0.12 + Math.random() * 0.35})`;
            ctx.lineWidth = 2 + Math.random() * 7;
            // Draw each streak three times so it wraps cleanly around the funnel.
            for (const ox of [-256, 0, 256]) {
                ctx.beginPath();
                ctx.moveTo(x + ox, y);
                ctx.lineTo(x + ox + len, y - len * 0.22);
                ctx.stroke();
            }
        }
        const tex = new THREE.CanvasTexture(c);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        this.windTex = tex;
        return tex;
    }

    artTwister(center, dir, reach, level) {
        const speed = 11;
        const life = reach / speed + 0.25;
        const h = 4.2 + level * 0.7;
        const grp = new THREE.Group();
        const mk = (opacity) => new THREE.MeshBasicMaterial({
            map: this.getWindTexture(), color: 0xd4f2ff, transparent: true, opacity,
            blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, depthWrite: false,
        });
        const outerMat = mk(0.75);
        const outer = new THREE.Mesh(new THREE.CylinderGeometry(1.5 + level * 0.25, 0.28, h, 24, 6, true), outerMat);
        const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.85 + level * 0.15, 0.14, h * 0.94, 18, 6, true), mk(0.9));
        outer.position.y = h / 2;
        inner.position.y = h * 0.47;
        inner.rotation.y = 2.1;
        grp.add(outer, inner);
        // Debris caught in the funnel.
        const bits = [];
        const bitMat = new THREE.MeshBasicMaterial({ color: 0x8a7a64, transparent: true, opacity: 0.9 });
        for (let i = 0; i < 14; i++) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.16), bitMat);
            grp.add(m);
            bits.push({ m, a: Math.random() * 6.28, y: Math.random() * h, w: 7 + Math.random() * 5 });
        }
        grp.position.set(center.x + dir * 0.6, 0, center.z);
        this.group.add(grp);
        this.active.push({
            obj: grp, keepOpacity: true, life, maxLife: life,
            tick: (dt, age) => {
                grp.position.x += dir * speed * dt;
                const grow = Math.min(1, age * life / 0.18);
                const fade = Math.min(1, (1 - age) * life / 0.22);
                grp.scale.set(grow, grow, grow);
                grp.rotation.z = Math.sin(age * life * 9) * 0.07;
                outerMat.opacity = 0.75 * fade;
                inner.material.opacity = 0.9 * fade;
                bitMat.opacity = 0.9 * fade;
                inner.rotation.y += dt * 5;
                for (const b of bits) {
                    b.a += b.w * dt;
                    b.y += dt * 2.4;
                    if (b.y > h) b.y = 0;
                    const r = 0.3 + (b.y / h) * 1.3;
                    b.m.position.set(Math.cos(b.a) * r, b.y, Math.sin(b.a) * r);
                    b.m.rotation.set(b.a, b.a * 1.7, 0);
                }
            },
        });
        this.burst(new THREE.Vector3(center.x, 0.2, center.z), { color: 0xb8a48a, count: 8, speed: 4, up: 2, gravity: 1.5, size: 0.35, life: 0.7, additive: false, opacity: 0.35 });
    }

    // =====================================================================
    // Fire building blocks
    // =====================================================================

    /** Camera-facing soft glow that drifts, grows and fades: halos, heat haze, smoke. */
    glowPuff(pos, { color = 0xff8030, size = 0.6, grow = 1.6, life = 0.4, rise = 0, opacity = 0.8, additive = true, delay = 0 } = {}) {
        const mat = new THREE.SpriteMaterial({
            // The texture is light on black: shone on it needs no edge, painted on it does.
            [additive ? 'map' : 'alphaMap']: getGlowTexture(),
            color, transparent: true, opacity, depthWrite: false, fog: !additive,
            blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        });
        const sp = new THREE.Sprite(mat);
        sp.position.copy(pos);
        sp.scale.setScalar(size);
        sp.renderOrder = additive ? 3 : 1;
        this.group.add(sp);
        this.active.push({
            obj: sp, mat, keepOpacity: true, life, maxLife: life,
            tick: (dt, age) => {
                sp.position.y += rise * dt;
                sp.scale.setScalar(size * (1 + age * grow));
                mat.opacity = opacity * (1 - age) * Math.min(1, age * 8);
            },
        });
        if (delay > 0) this.delayLast(1, delay);
        return sp;
    }

    /** A flame that burns in place for `life` seconds, flaring up and then guttering out. */
    burnFlame(pos, palette, { width = 0.7, height = 1.0, life = 1.0, intensity = 2.2, speed = 1.4, flare = 0.15, delay = 0, round = 0 } = {}) {
        const f = makeFlame({ palette, width, height: 0.01, intensity, speed, round });
        f.position.copy(pos);
        this.group.add(f);
        this.active.push({
            obj: f, keepOpacity: true, life, maxLife: life,
            tick: (dt, age) => {
                const up = Math.min(1, age / Math.max(0.01, flare));
                const down = age > 0.55 ? 1 - (age - 0.55) / 0.45 : 1;
                f.scale.set(width * (0.7 + 0.3 * down), Math.max(0.01, height * up * (0.25 + 0.75 * down)), 1);
                f.material.uniforms.uAlpha.value = Math.min(1, down * 1.6);
            },
        });
        if (delay > 0) this.delayLast(1, delay);
        return f;
    }

    /**
     * Where summoned fire lands: a pillar of flame, a splash at its foot, sparks,
     * smoke, and a scorch mark that goes on glowing after the fire is out.
     */
    spawnFireImpact(pos, palette, colorHex, scale = 1) {
        const at = new THREE.Vector3(pos.x, 0.03, pos.z);

        // White-hot flash
        const flash = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getGlowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        }));
        flash.material.color.copy(palette.core).multiplyScalar(3.0);
        flash.position.set(at.x, 0.55, at.z);
        this.group.add(flash);
        const light = new VirtualLight(colorHex, 70, 11 * scale, 1.6);
        light.position.set(at.x, 1.2, at.z + 0.5);
        this.group.add(light);
        this.active.push({
            obj: flash, mat: flash.material, light, baseLight: 70, life: 0.22, maxLife: 0.22,
            tick: (dt, age) => flash.scale.setScalar((1.2 + age * 3.4) * scale),
        });

        // Pillar and splash
        this.burnFlame(at, palette, { width: 1.25 * scale, height: 3.3 * scale, life: 0.62, intensity: 2.8, speed: 2.6, flare: 0.16 });
        this.burnFlame(at, palette, { width: 2.3 * scale, height: 1.25 * scale, life: 0.5, intensity: 2.2, speed: 2.0, flare: 0.1 });

        // Fire left burning on the ground
        for (let i = 0; i < 3; i++) {
            const a = Math.random() * Math.PI * 2;
            const d = (0.35 + Math.random() * 0.6) * scale;
            this.burnFlame(new THREE.Vector3(at.x + Math.cos(a) * d, 0.03, at.z + Math.sin(a) * d * 0.7), palette, {
                width: 0.45 + Math.random() * 0.3, height: 0.55 + Math.random() * 0.5, life: 1.1 + Math.random() * 0.7, intensity: 2.0, speed: 1.3, flare: 0.08,
                delay: 0.08 + Math.random() * 0.12,
            });
        }

        // Sparks and smoke
        this.burst(new THREE.Vector3(at.x, 0.3, at.z), { color: palette.core.getHex(), count: 12, speed: 4.6 * scale, up: 6.5, gravity: 13, size: 0.06, life: 0.65 });
        this.burst(new THREE.Vector3(at.x, 0.3, at.z), { color: colorHex, count: 7, speed: 2.2, up: 3.2, gravity: -1.5, size: 0.045, life: 0.95 });
        for (let i = 0; i < 2; i++) {
            this.glowPuff(new THREE.Vector3(at.x + (Math.random() - 0.5) * 0.6, 0.9 + i * 0.5, at.z), {
                color: 0x15100e, size: 1.2 * scale, grow: 1.5, life: 1.1 + i * 0.3, rise: 1.5, opacity: 0.42, additive: false, delay: 0.12 + i * 0.1,
            });
        }

        // Shockwave and scorch
        this.spawnShockwave(at, 1.9 * scale, colorHex, 0.34);
        const scorchMat = new THREE.MeshBasicMaterial({
            map: getScorchTexture(), transparent: true, opacity: 0.9, depthWrite: false,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        });
        const scorch = new THREE.Mesh(new THREE.PlaneGeometry(2.5 * scale, 2.5 * scale), scorchMat);
        scorch.rotation.x = -Math.PI / 2;
        scorch.rotation.z = Math.random() * Math.PI * 2;
        scorch.position.set(at.x, 0.022 + Math.random() * 0.006, at.z);
        scorch.renderOrder = 1;
        this.group.add(scorch);
        this.active.push({
            obj: scorch, mat: scorchMat, keepOpacity: true, life: 3.2, maxLife: 3.2,
            tick: (dt, age) => { scorchMat.opacity = 0.9 * Math.min(1, (1 - age) * 2.2); },
        });
    }

    /**
     * Fire wave hurled along the lane by the Warlord: a white-hot head dragging a
     * long tail of flame, shedding embers as it goes.
     */
    spawnFireball(originPos, dirX, damage = 8) {
        const palette = firePalette(0xff4a12, 0xffe890);
        const group = new THREE.Group();
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 12), new THREE.MeshBasicMaterial({ fog: false }));
        core.material.color.setRGB(3.4, 2.3, 0.9);
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getGlowTexture(), color: 0xff5a1c, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        }));
        halo.scale.setScalar(2.3);
        const tail = makeFlame({ palette, width: 1.5, height: 3.4, intensity: 2.7, speed: 3.0, axis: new THREE.Vector3(-dirX, 0.1, 0) });
        tail.position.set(dirX * 0.45, 0, 0);
        const crown = makeFlame({ palette, width: 1.0, height: 1.3, intensity: 2.2, speed: 2.2 });
        crown.position.set(-dirX * 0.1, -0.2, 0);
        group.add(halo, tail, crown, core);
        group.position.set(originPos.x + dirX * 1.35, 1.15, originPos.z);
        this.group.add(group);

        const light = new VirtualLight(0xff4e18, 40, 11, 1.6);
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
            palette,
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
                blending: THREE.AdditiveBlending, fog: false,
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
                blending: THREE.AdditiveBlending, fog: false,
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

        const light = new VirtualLight(0xff6618, 22, 8, 1.7);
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
                blending: THREE.AdditiveBlending, fog: false,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        spinRing.position.y = 0.20;
        group.add(haft, bladeL, bladeR, edgeL, edgeR, spinRing);

        group.position.set(originPos.x + dirX * 1.15, 1.38, originPos.z);
        this.group.add(group);

        const light = new VirtualLight(heavy ? 0xff5a22 : 0x8cc8ff, 16, 7.5, 1.7);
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
     * Fast gleaming 3D Throwing Knife / Dagger hurled by skirmishers and captains.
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
                blending: THREE.AdditiveBlending, fog: false,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        streak.position.x = -dirX * 0.36;

        group.add(blade, guard, hilt, streak);
        group.position.set(originPos.x + dirX * 1.05, 1.38, originPos.z);
        this.group.add(group);

        const light = new VirtualLight(colorHex, 12, 6, 1.8);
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
     * Boss summoning magic.
     * 1) A summoning circle burns itself into the ground around `centerPos` for
     *    `telegraphSec` while a rift opens in the air above it: get out of the ring.
     * 2) The rift then rains `meteorCount` burning stones across the circle.
     */
    spawnBossMagicZone(centerPos, opts = {}) {
        const radius = opts.radius ?? 2.85;
        const colorHex = opts.colorHex ?? 0xff3b14;
        const coreHex = opts.coreHex ?? 0xfff08a;
        const telegraphSec = opts.telegraphSec ?? 1.45;
        const meteorCount = opts.meteorCount ?? 7;
        const damage = opts.damage ?? 10;
        const palette = firePalette(colorHex, coreHex);

        const group = new THREE.Group();
        group.position.set(centerPos.x, 0.04, centerPos.z);

        const glowing = (o) => new THREE.MeshBasicMaterial({
            transparent: true, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, depthWrite: false, ...o,
        });
        const flat = (geo, mat, y, parent = group) => {
            const m = new THREE.Mesh(geo, mat);
            m.rotation.x = -Math.PI / 2;
            m.position.y = y;
            m.renderOrder = 2;
            parent.add(m);
            return m;
        };

        // Heat soaking into the ground
        const glowMat = glowing({ map: getGlowTexture(), color: colorHex, opacity: 0 });
        flat(new THREE.PlaneGeometry(radius * 2.7, radius * 2.7), glowMat, 0);

        // The circle itself: an outer band of glyphs turning one way, an inner seal the other
        const runeMat = glowing({ map: getRuneCircleTexture(), opacity: 0 });
        runeMat.color.set(colorHex).multiplyScalar(1.5);
        const rune = flat(new THREE.PlaneGeometry(radius * 2.1, radius * 2.1), runeMat, 0.008);
        const innerMat = glowing({ map: getRuneCircleTexture(), opacity: 0 });
        innerMat.color.set(coreHex).multiplyScalar(1.3);
        const inner = flat(new THREE.PlaneGeometry(radius * 0.92, radius * 0.92), innerMat, 0.012);

        // Hard edge: the exact line to be outside of
        const rimMat = glowing({ opacity: 0.9 });
        rimMat.color.set(colorHex).multiplyScalar(2.0);
        flat(new THREE.RingGeometry(radius - 0.08, radius, 72), rimMat, 0.016);

        // Countdown: a bright ring that grows from the centre and reaches the edge as the fire falls
        const chargeMat = glowing({ opacity: 0.9 });
        chargeMat.color.set(coreHex).multiplyScalar(1.6);
        const chargeRing = flat(new THREE.RingGeometry(0.955, 1.0, 72), chargeMat, 0.02);
        chargeRing.scale.set(0.1, 0.1, 1);

        // Flames licking up around the rim
        const flames = [];
        const n = Math.max(8, Math.round(radius * 4.6));
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + Math.random() * 0.25;
            const f = makeFlame({ palette, width: 0.5 + Math.random() * 0.3, height: 0.01, intensity: 2.0, speed: 1.1 + Math.random() * 0.7 });
            f.position.set(Math.cos(a) * radius * 0.97, 0, Math.sin(a) * radius * 0.97);
            f.userData.h = 0.6 + Math.random() * 0.55;
            f.userData.w = f.scale.x;
            group.add(f);
            flames.push(f);
        }

        // The rift overhead, tipped toward the camera so its face can be read
        const portal = new THREE.Group();
        portal.position.set(0, 4.35, -0.8);
        portal.rotation.x = 0.5;
        const portalMat = glowing({ map: getRuneCircleTexture(), opacity: 0 });
        portalMat.color.set(colorHex).multiplyScalar(1.7);
        const portalDisc = flat(new THREE.PlaneGeometry(radius * 1.5, radius * 1.5), portalMat, 0, portal);
        const portalGlowMat = glowing({ map: getGlowTexture(), opacity: 0 });
        portalGlowMat.color.set(coreHex).multiplyScalar(1.4);
        flat(new THREE.PlaneGeometry(radius * 2.0, radius * 2.0), portalGlowMat, -0.02, portal);
        portal.scale.setScalar(0.15);
        group.add(portal);

        this.group.add(group);

        const light = new VirtualLight(colorHex, 34, radius * 3.8, 1.5);
        light.position.set(centerPos.x, 1.8, centerPos.z);
        this.group.add(light);

        this.bossMagicZones.push({
            group,
            light,
            center: new THREE.Vector3(centerPos.x, 0, centerPos.z),
            portalPos: new THREE.Vector3(centerPos.x, 4.35, centerPos.z - 0.8),
            radius,
            colorHex,
            coreHex,
            palette,
            damage,
            glowMat, runeMat, innerMat, rimMat, chargeMat, portalMat, portalGlowMat,
            rune, inner, chargeRing, portal, portalDisc, flames,
            age: 0,
            telegraphSec,
            meteorsLeft: meteorCount,
            meteorInterval: 0.21,
            meteorTimer: 0,
            emberTimer: 0,
            lingering: 0.9,
            owner: opts.owner || null,   // the caster: fire that burns the hero feeds it
        });
    }

    /**
     * A mote of stolen life. It leaves `from` and lands wherever `target` (a live position)
     * has got to by then, so it follows a moving fighter.
     */
    lifeMote(from, target, { color = 0xff3348, size = 0.42, dur = 0.5, lift = 0.9, yTo = 1.3, delay = 0 } = {}) {
        const mat = new THREE.SpriteMaterial({
            map: getGlowTexture(), transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false,
            blending: THREE.AdditiveBlending,
        });
        mat.color.set(color).multiplyScalar(2.4);
        const sp = new THREE.Sprite(mat);
        sp.position.copy(from);
        sp.scale.setScalar(size);
        sp.renderOrder = 4;
        this.group.add(sp);
        const start = from.clone();
        const sway = (Math.random() - 0.5) * 1.4;
        const rise = lift * (0.6 + Math.random() * 0.8);
        this.active.push({
            obj: sp, mat, keepOpacity: true, life: dur, maxLife: dur,
            tick: (dt, age) => {
                const k = age * age * (3 - 2 * age);
                const arc = Math.sin(Math.PI * k);
                sp.position.set(
                    start.x + (target.x - start.x) * k,
                    start.y + (yTo - start.y) * k + arc * rise,
                    start.z + (target.z - start.z) * k + arc * sway
                );
                sp.scale.setScalar(size * (1.15 - 0.55 * k));
                mat.opacity = Math.min(1, age * 7) * (age > 0.88 ? (1 - age) / 0.12 : 1);
            },
        });
        if (delay > 0) this.delayLast(1, delay);
    }

    /** One burning stone falling out of a rift into its summoning circle. */
    spawnZoneMeteor(targetPos, zone) {
        const { palette, colorHex } = zone;
        const from = new THREE.Vector3(
            zone.portalPos.x + (Math.random() - 0.5) * zone.radius * 0.7,
            zone.portalPos.y,
            zone.portalPos.z + (Math.random() - 0.5) * 0.5
        );
        const to = new THREE.Vector3(targetPos.x, 0.3, targetPos.z);
        const dir = to.clone().sub(from).normalize();

        const group = new THREE.Group();
        const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 1), new THREE.MeshBasicMaterial({ fog: false }));
        rock.material.color.copy(palette.core).multiplyScalar(2.2);
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getGlowTexture(), color: colorHex, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        }));
        halo.scale.setScalar(1.9);
        const tail = makeFlame({ palette, width: 1.15, height: 3.6, intensity: 2.8, speed: 3.2, axis: dir.clone().negate() });
        tail.position.copy(dir).multiplyScalar(0.35);
        group.add(halo, tail, rock);
        group.position.copy(from);
        this.group.add(group);

        const light = new VirtualLight(colorHex, 30, 9, 1.6);
        light.position.copy(from);
        this.group.add(light);

        // The rift flares as each stone leaves it.
        this.glowPuff(from, { color: palette.core.getHex(), size: 1.4, grow: 1.2, life: 0.22, opacity: 0.9 });

        this.projectiles.push({
            kind: 'boss_meteor',
            obj: group,
            rock,
            light,
            pos: from.clone(),
            from,
            to,
            t: 0,
            flight: 0.5,
            palette,
            colorHex,
            damage: zone.damage,
            owner: zone.owner,
            heavy: true,
            zoneCenter: zone.center.clone(),
            zoneRadius: zone.radius,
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
                blending: THREE.AdditiveBlending, fog: false,
                depthWrite: false,
            })
        );
        const tail = makeFlame({ palette: firePalette(0xff3b14, 0xfff08a), width: 1.0, height: 2.3, intensity: 2.4, speed: 2.8 });
        tail.position.y = -0.25;
        group.add(core, aura, tail);
        group.position.set(originPos.x, Math.max(2.0, originPos.y - 0.3), originPos.z);
        this.group.add(group);

        // Glowing crimson target warning ring directly on the road below
        const warnRing = new THREE.Mesh(
            new THREE.RingGeometry(0.45, 1.05, 24),
            new THREE.MeshBasicMaterial({
                color: 0xff3818,
                transparent: true,
                opacity: 0.82,
                blending: THREE.AdditiveBlending, fog: false,
                side: THREE.DoubleSide,
                depthWrite: false,
            })
        );
        warnRing.rotation.x = -Math.PI / 2;
        warnRing.position.set(originPos.x, 0.035, originPos.z);
        this.group.add(warnRing);

        const light = new VirtualLight(0xff4c18, 28, 10, 1.6);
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
                blending: THREE.AdditiveBlending, fog: false,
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

        const light = new VirtualLight(heavy ? 0xffd248 : 0x38ff9c, heavy ? 22 : 14, 7.5, 1.7);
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
            jumped: Boolean(opts.jumped),      // loosed from a jump: high enough for a man on a horse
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

    /** The caster or the hero has fallen: summoning circles stop raining, burn nobody and go out. */
    dispelBossMagic() {
        for (const z of this.bossMagicZones) {
            z.meteorsLeft = 0;
            z.age = Math.max(z.age, z.telegraphSec);
            z.lingering = Math.min(z.lingering, 0.45);     // past burning anybody (Game.updateBossCircles)
        }
    }

    /**
     * @param {string} type valor | food | health_pill | life_pill
     * @param {THREE.Vector3} pos where it comes to rest
     * @param {THREE.Vector3} [tossFrom] thrown from here in an arc, instead of appearing in place
     */
    spawnPickup(type, pos, tossFrom = null) {
        const isValor = type === 'valor';
        const grp = new THREE.Group();
        const goldMat = new THREE.MeshStandardMaterial({
            color: 0xffd252,
            emissive: 0x704208,
            emissiveIntensity: 0.45,
            roughness: 0.22,
            metalness: 0.94,
        });

        if (isValor) {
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
                    blending: THREE.AdditiveBlending, fog: false,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            const light = new VirtualLight(0x38baff, 16, 6.5, 1.7);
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

            pillPivot.add(capsule(redMat, ivoryMat, goldMat));

            // Glowing medical + cross emblem on front & back of capsule
            const crossMat = new THREE.MeshBasicMaterial({ color: 0x62ff9e });
            for (const cz of [0.172, -0.172]) {
                const cv = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.14, 0.015), crossMat);
                cv.position.set(0, 0.08, cz);
                const ch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.042, 0.015), crossMat);
                ch.position.set(0, 0.08, cz);
                pillPivot.add(cv, ch);
            }

            grp.add(pillPivot);

            const healRing = new THREE.Mesh(
                new THREE.RingGeometry(0.32, 0.46, 24),
                new THREE.MeshBasicMaterial({
                    color: 0x4cff8e,
                    transparent: true,
                    opacity: 0.65,
                    blending: THREE.AdditiveBlending, fog: false,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            healRing.rotation.x = -Math.PI / 2;
            healRing.position.y = -0.44;

            const light = new VirtualLight(0x4eff8a, 16, 6.5, 1.7);
            light.position.y = 0.1;
            grp.add(healRing, light);
        } else if (type === 'life_pill') {
            // The hidden extra life: larger than a health pill, gold over ivory with a red heart, and a shaft of
            // light standing over it, so that nobody takes it for one or runs past it.
            const brightGold = new THREE.MeshStandardMaterial({
                color: 0xffc93c, emissive: 0xffa012, emissiveIntensity: 0.85, roughness: 0.16, metalness: 0.55,
            });
            const ivoryMat = new THREE.MeshStandardMaterial({
                color: 0xfffaf0, emissive: 0xffe6b4, emissiveIntensity: 0.5, roughness: 0.16, metalness: 0.18,
            });
            const pill = capsule(brightGold, ivoryMat, goldMat);
            const heartMat = new THREE.MeshBasicMaterial({ color: 0xff1f3d, side: THREE.DoubleSide, fog: false });
            const heartGeo = heartShape(0.22);
            for (const side of [1, -1]) {
                const heart = new THREE.Mesh(heartGeo, heartMat);
                heart.position.set(0, 0.01, side * 0.195);
                pill.add(heart);
            }
            pill.rotation.z = -0.3;
            pill.scale.setScalar(1.35);

            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.44, 0.60, 28),
                new THREE.MeshBasicMaterial({
                    color: 0xffd86a, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, fog: false,
                    side: THREE.DoubleSide, depthWrite: false,
                })
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = -0.44;

            const shaft = new THREE.Sprite(new THREE.SpriteMaterial({
                map: getGlowTexture(), color: 0xffcf66, transparent: true, opacity: 0.55,
                depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
            }));
            shaft.scale.set(0.9, 4.6, 1);
            shaft.position.y = 1.3;

            const light = new VirtualLight(0xffcf66, 22, 7.5, 1.7);
            light.position.y = 0.2;
            grp.add(pill, ring, shaft, light);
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
                    blending: THREE.AdditiveBlending, fog: false,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                })
            );
            healRing.rotation.x = -Math.PI / 2;
            healRing.position.y = -0.34;
            const light = new VirtualLight(0x4eff88, 14, 6.0, 1.7);
            light.position.y = 0.2;
            grp.add(base, lid, clasp, heart, healRing, light);
        }

        grp.position.set(pos.x, 0.68, pos.z);
        this.group.add(grp);
        const pickup = { type, mesh: grp, pos: pos.clone(), age: 0 };
        if (tossFrom) {
            pickup.toss = { from: tossFrom.clone(), t: 0, dur: 0.55 + Math.random() * 0.15, height: 1.5 + Math.random() * 0.5 };
            grp.position.set(tossFrom.x, 0.68, tossFrom.z);
        }
        this.pickups.push(pickup);
    }

    update(dt, player, onPickup, onProjectileHitPlayer, onMeteorImpact) {
        tickFire(dt);
        if (this.windTex) this.windTex.offset.x -= dt * 2.6;
        for (let i = this.active.length - 1; i >= 0; i--) {
            const fx = this.active[i];
            if (fx.delay > 0) {
                // Scheduled effects wait, hidden, for their moment.
                fx.delay -= dt;
                if (fx.obj) fx.obj.visible = fx.delay <= 0;
                if (fx.light) fx.light.intensity = 0;
                continue;
            }
            fx.life -= dt;
            if (fx.life <= 0) {
                if (fx.obj) { this.group.remove(fx.obj); disposeTree(fx.obj); }
                if (fx.light) this.group.remove(fx.light);
                this.active.splice(i, 1);
                if (fx.onEnd) fx.onEnd();
                continue;
            }
            const t = fx.life / fx.maxLife;
            if (fx.tick) fx.tick(dt, 1 - t);
            if (fx.mat && !fx.keepOpacity) {
                let o = t;
                if (fx.fadeIn) {
                    // Warning rings: build up, pulse, then snap off.
                    const age = 1 - t;
                    o = Math.min(1, age / fx.fadeIn) * (0.7 + 0.3 * Math.sin(age * fx.maxLife * 26));
                }
                fx.mat.opacity = o * (fx.maxOpacity ?? 1);
            }
            if (fx.growTo && fx.obj) {
                const s = 0.2 + (1 - t) * (fx.growTo - 0.2);
                fx.obj.scale.set(s, s, 1);
            }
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
            if (p.toss) {
                // Spoils are thrown clear of whoever dropped them, and cannot be taken mid-air.
                p.toss.t = Math.min(1, p.toss.t + dt / p.toss.dur);
                const k = p.toss.t;
                p.mesh.position.set(
                    p.toss.from.x + (p.pos.x - p.toss.from.x) * k,
                    0.58 + Math.sin(k * Math.PI) * p.toss.height,
                    p.toss.from.z + (p.pos.z - p.toss.from.z) * k
                );
                if (k >= 1) p.toss = null;
                continue;
            }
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

        // Summoning circles: the seal burns in, the rift opens, then the fire falls.
        for (let i = this.bossMagicZones.length - 1; i >= 0; i--) {
            const z = this.bossMagicZones[i];
            z.age += dt;
            z.rune.rotation.z += dt * 0.7;
            z.inner.rotation.z -= dt * 1.5;
            z.portalDisc.rotation.z += dt * 2.4;

            let flameK = 1;   // how tall the rim flames stand
            let fade = 1;
            if (z.age < z.telegraphSec) {
                const p = z.age / z.telegraphSec;
                const ease = Math.min(1, z.age / 0.22);
                const s = (0.08 + 0.92 * p) * z.radius;
                z.chargeRing.scale.set(s, s, 1);
                z.runeMat.opacity = ease * (0.5 + 0.4 * p);
                z.innerMat.opacity = ease * (0.25 + 0.6 * p);
                z.glowMat.opacity = ease * (0.2 + p * 0.3 + 0.06 * Math.sin(z.age * 24));
                z.rimMat.opacity = ease * (0.72 + 0.28 * Math.sin(z.age * 22));
                z.portal.scale.setScalar(0.15 + 0.85 * Math.min(1, p * 1.4));
                z.portalMat.opacity = Math.min(1, p * 1.6) * 0.85;
                z.portalGlowMat.opacity = p * 0.55;
                z.light.intensity = 24 + p * 40;
                flameK = 0.2 + 0.8 * p;

                // Embers drawn up off the ground toward the rift
                z.emberTimer -= dt;
                if (z.emberTimer <= 0) {
                    z.emberTimer = 0.1;
                    const a = Math.random() * Math.PI * 2;
                    const d = Math.sqrt(Math.random()) * z.radius;
                    this.burst(new THREE.Vector3(z.center.x + Math.cos(a) * d, 0.1, z.center.z + Math.sin(a) * d), {
                        color: z.coreHex, count: 2, speed: 0.35, up: 2.2, gravity: -5, size: 0.04, life: 0.8,
                    });
                }
            } else if (z.meteorsLeft > 0) {
                z.chargeRing.visible = false;
                z.runeMat.opacity = 0.95;
                z.innerMat.opacity = 0.9;
                z.rimMat.opacity = 1;
                z.glowMat.opacity = 0.5 + 0.14 * Math.sin(z.age * 30);
                z.portalMat.opacity = 0.95;
                z.portalGlowMat.opacity = 0.7 + 0.2 * Math.sin(z.age * 26);
                z.light.intensity = 60;
                flameK = 1.1 + 0.15 * Math.sin(z.age * 17);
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
                    this.spawnZoneMeteor(dropPt, z);
                }
            } else {
                z.chargeRing.visible = false;
                z.lingering -= dt;
                fade = Math.max(0, z.lingering / 0.9);
                z.runeMat.opacity = fade * 0.9;
                z.innerMat.opacity = fade * 0.8;
                z.rimMat.opacity = fade;
                z.glowMat.opacity = fade * 0.45;
                // The rift snaps shut first.
                const shut = Math.max(0, fade * 2 - 1);
                z.portal.scale.setScalar(Math.max(0.01, shut));
                z.portalMat.opacity = shut * 0.9;
                z.portalGlowMat.opacity = shut * 0.6;
                z.light.intensity = fade * 40;
                flameK = fade;
                if (z.lingering <= 0) {
                    this.group.remove(z.group);
                    disposeTree(z.group);
                    this.group.remove(z.light);
                    this.bossMagicZones.splice(i, 1);
                    continue;
                }
            }
            for (const f of z.flames) {
                f.scale.set(f.userData.w, Math.max(0.01, f.userData.h * flameK), 1);
                f.material.uniforms.uAlpha.value = Math.min(1, flameK * 1.5);
            }
        }

        // Update fire waves, flaming arrows, thrown axes and knives, and summoned meteors
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const pr = this.projectiles[i];
            pr.life -= dt;

            if (pr.kind === 'boss_meteor') {
                pr.t = Math.min(1, pr.t + dt / pr.flight);
                // Falls faster the nearer it gets.
                const k = pr.t * (0.5 + 0.5 * pr.t);
                pr.pos.lerpVectors(pr.from, pr.to, k);
                pr.obj.position.copy(pr.pos);
                pr.rock.rotation.x += dt * 9;
                pr.rock.rotation.z += dt * 6;
                pr.light.position.copy(pr.pos);
                pr.trailTimer -= dt;
                if (pr.trailTimer <= 0) {
                    pr.trailTimer = 0.035;
                    this.glowPuff(pr.pos, { color: pr.colorHex, size: 0.7, grow: 0.8, life: 0.3, opacity: 0.5 });
                }
                if (pr.t >= 1) {
                    this.spawnFireImpact(pr.to, pr.palette, pr.colorHex, 1);
                    if (onMeteorImpact) onMeteorImpact(pr.pos);
                    if (player && player.isHittable()) {
                        // Safe if you ran OUTSIDE the marked danger zone! Hurt if still inside!
                        const inZone = Math.hypot(player.pos.x - pr.zoneCenter.x, player.pos.z - pr.zoneCenter.z) <= pr.zoneRadius;
                        const nearImpact = Math.hypot(player.pos.x - pr.pos.x, player.pos.z - pr.pos.z) <= 1.85;
                        if (inZone && nearImpact) {
                            const knockDir = player.pos.x >= pr.zoneCenter.x ? 1 : -1;
                            if (onProjectileHitPlayer) onProjectileHitPlayer(pr.damage, knockDir, true, true, pr.owner);
                        }
                    }
                    this.group.remove(pr.obj);
                    disposeTree(pr.obj);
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
                    this.spawnFireImpact(pr.pos, firePalette(0xff3b14, 0xfff08a), 0xff5a18, 0.7);
                    if (player && player.isHittable()) {
                        const dx = player.pos.x - pr.pos.x;
                        const dz = player.pos.z - pr.pos.z;
                        if (Math.hypot(dx, dz) < 1.35 && player.pos.y < 1.45) {
                            const knockDir = dx >= 0 ? 1 : -1;
                            if (onProjectileHitPlayer) onProjectileHitPlayer(pr.damage, knockDir, true);
                        }
                    }
                    this.group.remove(pr.obj);
                    disposeTree(pr.obj);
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
                        blending: THREE.AdditiveBlending, fog: false,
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
            } else if (pr.kind === 'fireball') {
                // Embers and a little ground fire shed along the way
                pr.trailTimer += dt;
                if (pr.trailTimer >= 0.07) {
                    pr.trailTimer = 0;
                    this.glowPuff(pr.pos, { color: 0xff5a1c, size: 0.9, grow: 0.9, life: 0.34, opacity: 0.45 });
                    this.burst(pr.pos, { color: 0xffc060, count: 2, speed: 1.2, up: 1.6, gravity: 6, size: 0.05, life: 0.45 });
                    if (Math.random() < 0.45) {
                        this.burnFlame(new THREE.Vector3(pr.pos.x, 0.03, pr.pos.z + (Math.random() - 0.5) * 0.5), pr.palette, {
                            width: 0.4, height: 0.5 + Math.random() * 0.3, life: 0.7, intensity: 1.9, flare: 0.1,
                        });
                    }
                }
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
                    if (pr.kind === 'fireball') this.spawnFireImpact(pr.pos, pr.palette, 0xff5a1c, 0.8);
                    if (onProjectileHitPlayer) onProjectileHitPlayer(pr.damage, Math.sign(pr.vx), Boolean(pr.heavy), false);
                }
            }
            if (hit || pr.life <= 0) {
                this.group.remove(pr.obj);
                disposeTree(pr.obj);
                this.group.remove(pr.light);
                this.projectiles.splice(i, 1);
            }
        }
    }
}
