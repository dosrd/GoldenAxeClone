import * as THREE from 'three';

/**
 * Grave effects for the barrow dead:
 *  - soil thrown up and a patch of broken ground where a skeleton climbs out,
 *  - the skeleton falling apart into loose bones (and its sword and buckler) when it is killed.
 *
 * Every piece is a small rigid body: thrown, bounced, laid to rest on the ground, then sunk
 * away. Pieces are built at the positions of the fighter's real bones, so the skeleton
 * comes apart from whatever pose it died in.
 */

const GRAVITY = 19;
const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();

/** [from, to, shaft radius] in metres at stature 1, using Fighter3D.kickBones names. */
const LONG_BONES = [
    ['rightupleg', 'rightleg', 0.046], ['rightleg', 'rightfoot', 0.038],
    ['leftupleg', 'leftleg', 0.046], ['leftleg', 'leftfoot', 0.038],
    ['rightarm', 'rightforearm', 0.036], ['rightforearm', 'righthand', 0.03],
    ['leftarm', 'leftforearm', 0.036], ['leftforearm', 'lefthand', 0.03],
];

function makeScarTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0.0, 'rgba(6, 4, 3, 0.95)');
    g.addColorStop(0.45, 'rgba(14, 10, 7, 0.8)');
    g.addColorStop(0.8, 'rgba(22, 16, 11, 0.35)');
    g.addColorStop(1.0, 'rgba(22, 16, 11, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    // Cracks running out from the middle.
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * 6.283 + Math.sin(i * 12.9) * 0.3;
        ctx.lineWidth = 1.5 + (i % 3);
        ctx.beginPath();
        ctx.moveTo(64 + Math.cos(a) * 8, 64 + Math.sin(a) * 8);
        const mid = a + Math.sin(i * 7.7) * 0.35;
        ctx.lineTo(64 + Math.cos(mid) * 32, 64 + Math.sin(mid) * 32);
        ctx.lineTo(64 + Math.cos(a) * (46 + (i % 4) * 4), 64 + Math.sin(a) * (46 + (i % 4) * 4));
        ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

export class GraveFx {
    /** @param {THREE.Object3D} parent the group the fighters live in */
    constructor(parent) {
        this.parent = parent;
        this.pieces = [];
        this.scars = [];
        this.boneMaterials = new Map();

        // A long bone: a shaft with a knuckle at each end, one unit long and one unit in radius.
        const profile = [[0, -0.5], [0.95, -0.47], [1.25, -0.41], [0.95, -0.33], [0.6, -0.22], [0.55, 0.22], [0.95, 0.33], [1.25, 0.41], [0.95, 0.47], [0, 0.5]]
            .map(([x, y]) => new THREE.Vector2(x, y));
        this.geo = {
            long: new THREE.LatheGeometry(profile, 6),
            ball: new THREE.SphereGeometry(1, 10, 8),
            box: new THREE.BoxGeometry(1, 1, 1),
            rib: new THREE.TorusGeometry(1, 0.085, 4, 9, Math.PI * 1.25),
            pelvis: new THREE.TorusGeometry(1, 0.3, 5, 9, Math.PI * 1.4),
            disc: new THREE.CylinderGeometry(1, 1, 1, 14),
            chip: new THREE.IcosahedronGeometry(1, 0),
            scar: new THREE.CircleGeometry(1, 20),
        };
        this.geo.rib.rotateX(Math.PI / 2);     // rings lie level: their axis is local Y
        this.geo.pelvis.rotateX(Math.PI / 2);
        this.geo.scar.rotateX(-Math.PI / 2);

        this.steel = new THREE.MeshStandardMaterial({ color: 0xa8968a, roughness: 0.4, metalness: 0.85 });
        this.dullSteel = new THREE.MeshStandardMaterial({ color: 0x5a504c, roughness: 0.55, metalness: 0.7 });
        this.grip = new THREE.MeshStandardMaterial({ color: 0x3a2e26, roughness: 0.85 });
        this.socket = new THREE.MeshBasicMaterial({ color: 0x050505 });
        this.soil = new THREE.MeshStandardMaterial({ color: 0x2c2118, roughness: 1 });
        this.scarTex = makeScarTexture();
    }

    boneMaterial(tint) {
        const key = tint ?? 0xffffff;
        let m = this.boneMaterials.get(key);
        if (!m) {
            m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xb4ac96).multiply(new THREE.Color(key)), roughness: 0.72, metalness: 0 });
            this.boneMaterials.set(key, m);
        }
        return m;
    }

    mesh(geo, mat, sx, sy = sx, sz = sx) {
        const m = new THREE.Mesh(geo, mat);
        m.scale.set(sx, sy, sz);
        m.castShadow = true;
        return m;
    }

    /**
     * Register a rigid piece.
     * @param {THREE.Object3D} obj already placed (in the parent's space)
     * @param {THREE.Vector3} vel
     * @param {object} o rad: resting height of its centre; rest: 'lay' (local Y ends level) |
     *                   'flat' (local Y ends upright) | null; life: seconds before it sinks away
     */
    add(obj, vel, { rad = 0.05, rest = null, life = 4.2, spin = 9 } = {}) {
        this.parent.add(obj);
        this.pieces.push({
            obj, vel, rad, rest, life, age: 0, resting: false,
            spin: new THREE.Vector3((Math.random() - 0.5) * 2 * spin, (Math.random() - 0.5) * 2 * spin, (Math.random() - 0.5) * 2 * spin),
            baseScale: obj.scale.clone(),
        });
    }

    /** Soil thrown up where something breaks the surface. */
    spawnDirtBurst(x, z, strength = 1) {
        const n = Math.round(11 * strength);
        for (let i = 0; i < n; i++) {
            const a = Math.random() * 6.283;
            const r = Math.random() * 0.42;
            const s = 0.035 + Math.random() * 0.075;
            const clod = this.mesh(this.geo.chip, this.soil, s, s * (0.6 + Math.random() * 0.5), s);
            clod.position.set(x + Math.cos(a) * r, 0.05, z + Math.sin(a) * r);
            clod.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
            const out = 0.7 + Math.random() * 1.9;
            this.add(clod, new THREE.Vector3(Math.cos(a) * out, (2.6 + Math.random() * 3.6) * Math.sqrt(strength), Math.sin(a) * out), { rad: s * 0.6, life: 1.5 + Math.random() * 1.2, spin: 12 });
        }
    }

    /** A patch of broken, darkened earth that lingers, then fades. */
    spawnScar(x, z, radius = 0.95, life = 9) {
        const mat = new THREE.MeshBasicMaterial({ map: this.scarTex, transparent: true, opacity: 0, depthWrite: false });
        const m = new THREE.Mesh(this.geo.scar, mat);
        m.position.set(x, 0.022, z);
        m.rotation.y = Math.random() * 6.283;
        m.scale.setScalar(radius);
        m.renderOrder = 1;
        this.parent.add(m);
        this.scars.push({ mesh: m, mat, age: 0, life });
    }

    /**
     * Break a skeleton fighter into loose bones, thrown the way the killing blow went.
     * The caller hides the fighter itself.
     * @param {object} f Fighter3D
     * @param {number} dirX -1 | 0 | 1
     * @param {number} [tint] the fighter's tint, so the bones match the body
     */
    shatter(f, dirX = 0, tint = 0xffffff) {
        f.root.updateMatrixWorld(true);
        this.parent.updateMatrixWorld(true);
        const B = f.kickBones || {};
        const k = (f.gearScale || 1) * 1.24;
        const bone = this.boneMaterial(tint);
        const at = (name, out) => {
            const b = B[name];
            if (!b) return null;
            return this.parent.worldToLocal(b.getWorldPosition(out));
        };
        const centre = new THREE.Vector3(f.pos.x, 1.0 * k, f.pos.z);
        const fling = (p, power = 1) => {
            // Away from the blow, up, and outward from the middle of the body.
            _c.copy(p).sub(centre).multiplyScalar(1.5);
            return new THREE.Vector3(
                dirX * (1.8 + Math.random() * 3.4) * power + _c.x + (Math.random() - 0.5) * 1.6,
                2.0 + Math.random() * 3.4 + Math.max(0, _c.y) * 1.2,
                (Math.random() - 0.5) * 3.2 + _c.z,
            );
        };

        // Long bones, each lying along the limb segment it replaces.
        for (const [from, to, r] of LONG_BONES) {
            const pa = at(from, _a);
            const pb = pa && at(to, _b);
            if (!pb) continue;
            const len = Math.max(0.12, pa.distanceTo(pb));
            const m = this.mesh(this.geo.long, bone, r * k, len, r * k);
            m.position.copy(pa).add(pb).multiplyScalar(0.5);
            m.quaternion.setFromUnitVectors(UP, _c.copy(pb).sub(pa).normalize());
            this.add(m, fling(m.position), { rad: r * k * 1.2, rest: 'lay' });
        }
        // Hands and feet go as small knuckles.
        for (const name of ['righthand', 'lefthand', 'rightfoot', 'leftfoot']) {
            const p = at(name, _a);
            if (!p) continue;
            const s = (name.endsWith('foot') ? 0.06 : 0.045) * k;
            const m = this.mesh(this.geo.chip, bone, s, s * 0.6, s * 1.4);
            m.position.copy(p);
            this.add(m, fling(p, 1.2), { rad: s * 0.6, life: 3.4 });
        }

        const hips = at('hips', new THREE.Vector3()) || new THREE.Vector3(f.pos.x, 1.05 * k, f.pos.z);
        const head = at('head', new THREE.Vector3()) || new THREE.Vector3(f.pos.x, 1.75 * k, f.pos.z);
        // Pelvis.
        {
            const m = this.mesh(this.geo.pelvis, bone, 0.13 * k, 0.13 * k, 0.11 * k);
            m.position.copy(hips);
            this.add(m, fling(hips, 0.7), { rad: 0.05 * k, rest: 'flat', spin: 6 });
        }
        // Spine: a few vertebrae; ribs: open rings stacked up the chest.
        for (let i = 0; i < 4; i++) {
            const t = 0.12 + i * 0.2;
            const m = this.mesh(this.geo.disc, bone, 0.035 * k, 0.05 * k, 0.035 * k);
            m.position.lerpVectors(hips, head, t);
            this.add(m, fling(m.position), { rad: 0.03 * k, rest: 'lay', life: 3.6 });
        }
        for (let i = 0; i < 5; i++) {
            const t = 0.42 + i * 0.085;
            const rr = (0.15 - Math.abs(i - 1.5) * 0.012) * k;
            const m = this.mesh(this.geo.rib, bone, rr, rr, rr * 0.82);
            m.position.lerpVectors(hips, head, t);
            m.rotation.y = f.currentYaw + Math.PI / 2 + (Math.random() - 0.5) * 0.4;
            this.add(m, fling(m.position, 0.9), { rad: 0.02 * k, rest: 'flat' });
        }
        // Skull: cranium, jaw and two dark sockets, kept together as one piece.
        {
            const skull = new THREE.Group();
            const r = 0.108 * k;
            skull.add(this.mesh(this.geo.ball, bone, r * 0.9, r, r * 1.08));
            const jaw = this.mesh(this.geo.box, bone, r * 1.1, r * 0.42, r * 0.9);
            jaw.position.set(0, -r * 0.82, r * 0.42);
            skull.add(jaw);
            for (const sx of [-1, 1]) {
                const eye = this.mesh(this.geo.ball, this.socket, r * 0.24);
                eye.castShadow = false;
                eye.position.set(sx * r * 0.36, r * 0.05, r * 0.92);
                skull.add(eye);
            }
            skull.position.copy(head).add(_a.set(0, 0.09 * k, 0));
            skull.rotation.y = f.currentYaw;
            const v = fling(skull.position, 0.8);
            v.y += 1.6; // the skull goes highest and lands last
            this.add(skull, v, { rad: r * 0.95, life: 5.2, spin: 7 });
        }
        // The sword it carried, and the buckler off its arm.
        {
            const p = at('righthand', _a) || hips;
            const sword = new THREE.Group();
            const blade = this.mesh(this.geo.box, this.steel, 0.07 * k, 0.74 * k, 0.012 * k);
            blade.position.y = 0.45 * k;
            const guard = this.mesh(this.geo.box, this.dullSteel, 0.22 * k, 0.03 * k, 0.04 * k);
            guard.position.y = 0.08 * k;
            const hilt = this.mesh(this.geo.disc, this.grip, 0.018 * k, 0.2 * k, 0.018 * k);
            hilt.position.y = -0.03 * k;
            sword.add(blade, guard, hilt);
            sword.position.copy(p);
            sword.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
            this.add(sword, fling(p, 1.1), { rad: 0.02 * k, rest: 'lay', life: 5.0, spin: 11 });
        }
        {
            const p = at('leftforearm', _a) || hips;
            const shield = this.mesh(this.geo.disc, this.dullSteel, 0.24 * k, 0.034 * k, 0.24 * k);
            shield.position.copy(p);
            shield.rotation.set(Math.random() * 6, 0, Math.random() * 6);
            this.add(shield, fling(p, 1.0), { rad: 0.025 * k, rest: 'flat', life: 5.0, spin: 8 });
        }
    }

    update(dt) {
        if (dt <= 0) return;
        for (let i = this.pieces.length - 1; i >= 0; i--) {
            const p = this.pieces[i];
            const o = p.obj;
            p.age += dt;
            if (!p.resting) {
                p.vel.y -= GRAVITY * dt;
                o.position.addScaledVector(p.vel, dt);
                const w = p.spin.length();
                if (w > 0.01) {
                    _q.setFromAxisAngle(_a.copy(p.spin).divideScalar(w), w * dt);
                    o.quaternion.premultiply(_q);
                }
                if (o.position.y < p.rad) {
                    o.position.y = p.rad;
                    if (p.vel.y < -1.4) {
                        // Bounce, losing most of the fall and some of the travel.
                        p.vel.y *= -0.36;
                        p.vel.x *= 0.62;
                        p.vel.z *= 0.62;
                        p.spin.multiplyScalar(0.55);
                    } else {
                        p.vel.set(0, 0, 0);
                        p.spin.set(0, 0, 0);
                        p.resting = true;
                    }
                }
            } else if (p.rest) {
                // Settle: long pieces lie down, rings and plates drop flat.
                _a.copy(UP).applyQuaternion(o.quaternion);
                if (p.rest === 'lay') {
                    _b.set(_a.x, 0, _a.z);
                    if (_b.lengthSq() < 1e-4) _b.set(1, 0, 0);
                    _b.normalize();
                } else {
                    _b.set(0, _a.y >= 0 ? 1 : -1, 0);
                }
                _q.setFromUnitVectors(_a, _b);
                _qi.identity().slerp(_q, Math.min(1, dt * 12));
                o.quaternion.premultiply(_qi);
            }
            // Sink away at the end of its time.
            const left = p.life - p.age;
            if (left < 0.9) {
                const s = Math.max(0, left / 0.9);
                o.scale.copy(p.baseScale).multiplyScalar(0.25 + 0.75 * s);
                o.position.y = p.rad * s - (1 - s) * 0.12;
            }
            if (left <= 0) {
                this.parent.remove(o);
                this.pieces.splice(i, 1);
            }
        }
        for (let i = this.scars.length - 1; i >= 0; i--) {
            const s = this.scars[i];
            s.age += dt;
            s.mat.opacity = Math.min(1, s.age * 5) * Math.min(1, Math.max(0, (s.life - s.age) / 2.5));
            if (s.age >= s.life) {
                this.parent.remove(s.mesh);
                s.mat.dispose();
                this.scars.splice(i, 1);
            }
        }
    }

    /** Drop everything (stage teardown). */
    clear() {
        for (const p of this.pieces) this.parent.remove(p.obj);
        for (const s of this.scars) {
            this.parent.remove(s.mesh);
            s.mat.dispose();
        }
        this.pieces.length = 0;
        this.scars.length = 0;
    }
}
