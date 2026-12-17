import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';

/**
 * The scavenger: a small, harmless camp follower who darts across the road
 * with a rack of stolen flasks on its back. It never attacks. Strike or kick
 * it and it drops what it carries; leave it alone and it is gone in seconds.
 */
const tmp = new THREE.Vector3();

export class LootRunner {
    /** @param {import('./fighter.js').Fighter3D} fighter a 'captive'-role fighter used purely as the body */
    constructor(fighter) {
        this.f = fighter;
        this.root = fighter.root;
        this.pos = fighter.pos;
        this.active = false;
        this.carried = [];
        this.dir = 1;
        this.life = 0;
        this.stun = 0;
        this.hitCooldown = 0;
        this.fleeing = false;
        this.age = 0;
        this.hitSerial = -1;

        fighter.model.traverse((obj) => {
            if (obj.isBone && MixamoAnimRetargeter.normalizeBoneName(obj.name) === 'spine2') this.spine = obj;
        });

        // The rack of flasks: its size shows how many drops are left.
        this.pack = new THREE.Group();
        const frame = new THREE.Mesh(
            new THREE.BoxGeometry(0.34, 0.3, 0.14),
            new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 0.9 })
        );
        frame.castShadow = true;
        this.pack.add(frame);
        this.flasks = [];
        const glass = new THREE.MeshStandardMaterial({ color: 0x3ec8ff, emissive: 0x1698ff, emissiveIntensity: 1.6, roughness: 0.2 });
        for (let i = 0; i < 5; i++) {
            const flask = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.2, 8), glass);
            flask.position.set(-0.14 + i * 0.07, 0.22, 0);
            this.pack.add(flask);
            this.flasks.push(flask);
        }
        this.root.add(this.pack);
        this.root.visible = false;
    }

    spawn(x, z, dir, carried) {
        this.active = true;
        this.carried = carried.slice();
        this.dir = dir;
        this.life = 7.5;
        this.stun = 0;
        this.hitCooldown = 0;
        this.fleeing = false;
        this.age = 0;
        this.hitSerial = -1;
        this.baseZ = z;
        this.pos.set(x, 0, z);
        this.root.position.copy(this.pos);
        this.root.visible = true;
        this.flasks.forEach((fl, i) => { fl.visible = i < this.carried.length; });
        this.f.playAnim('CivilianFastRun', true, 1.25, 0);
        this.face();
    }

    face() {
        this.root.rotation.y = this.dir > 0 ? 1.18 : -1.18;
    }

    /**
     * Knock one item loose.
     * @returns {string|null} the pickup type dropped, or null if it could not be hit just now
     */
    hit(fromDirX) {
        if (!this.active || this.hitCooldown > 0 || !this.carried.length) return null;
        const drop = this.carried.pop();
        this.flasks.forEach((fl, i) => { fl.visible = i < this.carried.length; });
        this.stun = 0.32;
        this.hitCooldown = 0.45;
        // Bolts away from the blow, and leaves for good once the rack is empty.
        this.dir = fromDirX >= 0 ? 1 : -1;
        this.fleeing = this.carried.length === 0;
        this.life = Math.max(this.life, 2.2);
        this.f.playAnim('Hit', false, 1.8, 0.04);
        this.face();
        return drop;
    }

    /**
     * @param {number} gone how far from the middle of the view it is well out of sight
     * @returns {boolean} false once it has run off and should be put away
     */
    update(dt, camX, gone) {
        if (!this.active) return false;
        this.age += dt;
        this.life -= dt;
        if (this.hitCooldown > 0) this.hitCooldown -= dt;
        this.f.mixer.update(dt);

        if (this.stun > 0) {
            this.stun -= dt;
            this.pos.x += this.dir * 2.5 * dt;
            if (this.stun <= 0) this.f.playAnim('CivilianFastRun', true, 1.5, 0.08);
        } else {
            const leaving = this.fleeing || this.life <= 0;
            const speed = leaving ? 8.2 : 5.2;
            this.pos.x += this.dir * speed * dt;
            // While it still has time it doubles back at the edge of the screen instead of leaving.
            if (!leaving && Math.abs(this.pos.x - camX) > 7.6 && Math.sign(this.pos.x - camX) === this.dir) {
                this.dir = -this.dir;
                this.face();
            }
            this.pos.z = THREE.MathUtils.clamp(this.baseZ + Math.sin(this.age * 2.3) * 1.1, ROAD_MIN_Z + 0.3, ROAD_MAX_Z - 0.3);
        }
        this.root.position.copy(this.pos);

        if (this.spine) {
            this.spine.getWorldPosition(tmp);
            this.root.worldToLocal(tmp);
            this.pack.position.set(tmp.x, tmp.y + 0.02, tmp.z - 0.17);
        }

        if (Math.abs(this.pos.x - camX) > gone) {
            this.active = false;
            this.root.visible = false;
            return false;
        }
        return true;
    }
}
