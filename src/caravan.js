import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VirtualLight } from './render/lights.js';
import { Fighter3D, loadCachedModel } from './fighter.js';
import { WarHorse, preloadWarHorse } from './warHorse.js';
import { CAPTIVE_MODELS } from './stages.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { dressVillager } from './villagers.js';

/**
 * The slave caravan: a barred wagon of captives behind one of the Horde's draught horses.
 *
 * It is the heart of a chapter. The wagon stands on the road until the hero comes up to it, then
 * makes off along the back of the lane while its guards hold the hero where they are. One clock
 * runs the whole thing: the seconds left are the road left, so anything that stops the wheels
 * (the driver knocked off the bench, the horse shying from the hero's power) stops the clock too.
 * The box gives when its lock does, and no blow reaches the lock past a guard standing at the door: the
 * hero has to break free of the fight to get a chance at it. When the clock runs out the driver whips
 * the horse to a canter and the people inside are gone.
 *
 * The wagon knows nothing about waves or score: it reports to the game (onWagonOpened,
 * onWagonEscaped) and asks it for guards (sendPursuit).
 */

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;

// The wagon's own frame: +X is the way it travels, the origin is on the ground under the box.
const LANE_Z = -2.3;             // it keeps to the back of the road; the fight is in front of it
const HALF_L = 1.6;
const HALF_D = 0.8;
const FLOOR_Y = 0.82;
const ROOF_Y = 3.06;
const SEAT_X = 2.12;
const SEAT_Y = 1.5;
const HORSE_X = 4.35;
const WHEEL_R = 0.58;
const FRONT_Z = LANE_Z + HALF_D; // the barred side with the door in it, toward the camera
// What bodies cannot walk through: wagon and horse together.
const SOLID_BACK = -2.0;
const SOLID_NOSE = 5.75;
const SOLID_Z = FRONT_Z + 0.35;

const STEP_SECONDS = 4.6;        // the wagon moves in heaves: a pull, then a breather
const PULL_SHARE = 0.56;
const GUARD_REACH = 2.0;         // a guard on his feet this near the door turns every blow aside
const STALL_DRIVER = 7;          // seconds the wagon stands when its driver is knocked off
const STALL_STARTLE = 3.5;
const CLIMB_TIME = 1.9;          // of those, how long the next driver takes to run up and climb on
const BOLT_SPEED = 9.5;
const CAPTIVE_RUN = 5.6;
const HEADROOM = 1.86;           // nobody in the box may stand taller, or the beam over the door hides his head
const IN_VIEW = 21;              // metres from the camera beyond which nobody can see any of it...
const LENGTH = 7;                // ...or this much past the edge of a picture wider than that
const WHIP_TIME = 0.8;           // one crack of the driver's whip, and when in it the sound comes
const WHIP_SNAP = 0.5;
const LASH_LINKS = 9;
const LASH_LINK = 0.2;
// Chapters dark enough for the lamp over the door to be lit.
const LAMP_LIT = { ashes: 7, thornwood: 17, nightpass: 19, hollow: 19, camp: 12, palace: 14, stronghold: 14 };
const BRIDGE_Z = -4.7;           // where a wagon leaves the road to cross a ravine on the Horde's planks

// Where the people stand in the box, and the guards around it while they wait.
const PLACES = [[-1.05, 0.28], [0.1, 0.3], [1.05, 0.26], [-0.5, -0.34], [0.62, -0.36], [1.2, -0.4]];
const POSTS = [[-1.9, 1.5], [1.5, 1.7], [4.0, 1.9], [-3.2, 2.7], [2.8, 3.1]];

const smooth = (t) => {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// The wagon's body
// ---------------------------------------------------------------------------
/** A box whose texture keeps one scale whatever its size, with the grain along its longest side. */
function timber(w, h, d, x, y, z, { rx = 0, ry = 0, rz = 0 } = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const uv = g.attributes.uv;
    const long = w >= h && w >= d ? 'x' : h >= d ? 'y' : 'z';
    const off = (x * 0.37 + y * 0.61 + z * 0.83) % 1;
    for (let i = 0; i < pos.count; i++) {
        const p = { x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i) };
        const n = Math.abs(nor.getX(i)) > 0.5 ? 'x' : Math.abs(nor.getY(i)) > 0.5 ? 'y' : 'z';
        const axes = ['x', 'y', 'z'].filter((a) => a !== n);
        const along = axes.includes(long) ? long : axes[0];
        const across = axes.find((a) => a !== along);
        uv.setXY(i, p[across] * 0.8 + off, p[along] * 0.45 + off * 3);
    }
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    return g;
}

function rod(r, len, x, y, z, { rx = 0, rz = 0, seg = 7 } = {}) {
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    if (rx) g.rotateX(rx);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    return g;
}

function buildWagon(world) {
    const t = world.tex.weathered_planks || {};
    const wood = new THREE.MeshStandardMaterial({ map: t.map || null, normalMap: t.nor || null, roughnessMap: t.arm || null, color: new THREE.Color(1.35, 1.08, 0.86), roughness: 1 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x4a443e, roughness: 0.5, metalness: 0.75, envMapIntensity: 1.2 });
    const lockMat = new THREE.MeshStandardMaterial({ color: 0x9c6f34, roughness: 0.38, metalness: 0.7, emissive: 0xff9a2a, emissiveIntensity: 0 });
    const cloth = new THREE.MeshStandardMaterial({ color: 0x6e1c14, roughness: 0.95, side: THREE.DoubleSide });

    const root = new THREE.Group();
    const body = new THREE.Group();     // everything that sways on the axles
    root.add(body);
    const add = (parent, geos, mat) => {
        const m = new THREE.Mesh(mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g))), mat);
        m.castShadow = true;
        m.receiveShadow = true;
        parent.add(m);
        return m;
    };

    const w = [];
    const fe = [];
    const L = HALF_L;
    const D = HALF_D;
    const mid = (FLOOR_Y + ROOF_Y) / 2;
    // Bed, sill beams and roof
    for (let i = 0; i < 5; i++) w.push(timber(L * 2 + 0.1, 0.07, 0.31, 0, FLOOR_Y - 0.04, -D + 0.16 + i * 0.32));
    for (const sz of [-1, 1]) {
        w.push(timber(L * 2 + 0.24, 0.17, 0.12, 0, FLOOR_Y - 0.12, sz * D));
        w.push(timber(L * 2 + 0.2, 0.13, 0.12, 0, ROOF_Y - 0.06, sz * D));
        w.push(timber(L * 2 + 0.06, 0.3, 0.05, 0, FLOOR_Y + 0.12, sz * D));
        for (const sx of [-1, 1]) w.push(timber(0.14, ROOF_Y - FLOOR_Y + 0.1, 0.14, sx * L, mid, sz * D));
    }
    for (const sx of [-1, 1]) {
        w.push(timber(0.12, 0.17, D * 2, sx * L, FLOOR_Y - 0.12, 0));
        w.push(timber(0.12, 0.13, D * 2, sx * L, ROOF_Y - 0.06, 0));
    }
    for (let i = 0; i < 9; i++) w.push(timber(0.36, 0.05, D * 2 + 0.36, -L + 0.02 + i * (L * 2 / 8), ROOF_Y + 0.03 + (i % 2) * 0.012, 0));
    // The boarded end behind the driver; the back end is barred
    for (let i = 0; i < 5; i++) w.push(timber(0.05, ROOF_Y - FLOOR_Y - 0.1, 0.29, L, mid, -D + 0.17 + i * 0.315));
    for (let i = 1; i < 5; i++) fe.push(rod(0.024, ROOF_Y - FLOOR_Y, -L, mid, -D + i * (D * 2 / 5)));
    // Bars along both long sides, with the doorway left open in the near one
    for (const sz of [-1, 1]) {
        for (let i = 1; i < 12; i++) {
            const x = -L + i * (L * 2 / 12);
            if (sz > 0 && Math.abs(x) < 0.56) continue;
            fe.push(rod(0.024, ROOF_Y - FLOOR_Y - 0.1, x, mid, sz * D));
        }
        fe.push(timber(L * 2, 0.06, 0.035, 0, FLOOR_Y + 1.2, sz * D - (sz > 0 ? 0.03 : 0)));
    }
    for (const sx of [-1, 1]) w.push(timber(0.1, ROOF_Y - FLOOR_Y, 0.12, sx * 0.58, mid, D));
    // Driver's bench and footboard, axles, shafts to the horse
    w.push(timber(0.5, 0.07, 1.15, SEAT_X, SEAT_Y - 0.05, 0), timber(0.08, 0.62, 1.1, SEAT_X - 0.28, SEAT_Y - 0.38, 0));
    w.push(timber(0.62, 0.06, 1.2, SEAT_X + 0.42, FLOOR_Y + 0.02, 0, { rz: 0.28 }), timber(0.9, 0.14, 0.12, SEAT_X, FLOOR_Y - 0.12, 0.45), timber(0.9, 0.14, 0.12, SEAT_X, FLOOR_Y - 0.12, -0.45));
    for (const x of [-1.05, 1.15]) w.push(timber(0.14, 0.14, D * 2 + 0.42, x, WHEEL_R, 0), timber(0.5, 0.2, 0.12, x, WHEEL_R + 0.12, 0.6), timber(0.5, 0.2, 0.12, x, WHEEL_R + 0.12, -0.6));
    for (const sz of [-1, 1]) w.push(timber(2.75, 0.075, 0.075, SEAT_X + 1.75, 1.12, sz * 0.47, { rz: 0.09 }));
    w.push(timber(0.08, 0.08, 1.0, SEAT_X + 0.5, 1.0, 0));
    for (const sz of [-1, 1]) for (const sx of [-1, 1]) fe.push(timber(0.17, 0.26, 0.17, sx * L, FLOOR_Y + 0.02, sz * D), timber(0.17, 0.2, 0.17, sx * L, ROOF_Y - 0.1, sz * D));
    add(body, w, wood);
    add(body, fe, iron);

    // The Horde's rag on a pole, so the wagon is known for what it is from the far end of the road
    add(body, [rod(0.028, 1.5, -L, ROOF_Y + 0.65, -D)], iron);
    const flagGeo = new THREE.PlaneGeometry(0.95, 0.6, 8, 2);
    flagGeo.translate(-0.48, 0, 0);
    const flag = new THREE.Mesh(flagGeo, cloth);
    flag.position.set(-L, ROOF_Y + 1.05, -D);
    flag.castShadow = true;
    body.add(flag);

    // The door, hung on its left post
    const door = new THREE.Group();
    door.position.set(-0.52, 0, D + 0.01);
    const dw = [timber(1.04, 0.1, 0.07, 0.52, FLOOR_Y + 0.3, 0), timber(1.04, 0.1, 0.07, 0.52, ROOF_Y - 0.2, 0), timber(1.04, 0.12, 0.07, 0.52, FLOOR_Y + 1.12, 0)];
    for (const x of [0.05, 0.99]) dw.push(timber(0.1, ROOF_Y - FLOOR_Y - 0.3, 0.07, x, mid + 0.04, 0));
    add(door, dw, wood);
    const df = [];
    for (let i = 1; i < 5; i++) df.push(rod(0.024, ROOF_Y - FLOOR_Y - 0.4, i * 0.208, mid + 0.04, 0));
    for (const y of [FLOOR_Y + 0.3, ROOF_Y - 0.2]) df.push(timber(0.42, 0.06, 0.03, 0.12, y, 0.045));
    add(door, df, iron);
    body.add(door);

    // Hasp, chain and the lock itself
    const lock = new THREE.Group();
    lock.position.set(0.5, FLOOR_Y + 1.06, D + 0.12);
    const shackle = new THREE.TorusGeometry(0.11, 0.028, 8, 16, Math.PI);
    shackle.translate(0, 0.14, 0);
    add(lock, [timber(0.3, 0.3, 0.13, 0, 0, 0), shackle.toNonIndexed()], lockMat);
    const links = [timber(0.05, 0.12, 0.02, 0, -0.03, 0.07), timber(0.32, 0.035, 0.15, 0, 0.1, 0), timber(0.32, 0.035, 0.15, 0, -0.13, 0)];
    for (let i = 0; i < 7; i++) {
        const g = new THREE.TorusGeometry(0.055, 0.015, 5, 9);
        if (i % 2) g.rotateY(Math.PI / 2);
        g.translate(-0.34 + i * 0.1, 0.22 + Math.abs(i - 3) * 0.035, -0.03);
        links.push(g);
    }
    add(lock, links, iron);
    body.add(lock);

    // A lamp on a bracket at the corner, so the door can be found in the dark
    const lamp = new THREE.Group();
    lamp.position.set(L, ROOF_Y - 0.1, D + 0.36);
    add(body, [timber(0.05, 0.05, 0.44, L, ROOF_Y - 0.06, D + 0.19)], iron);
    const cap = new THREE.ConeGeometry(0.13, 0.11, 6);
    cap.translate(0, -0.1, 0);
    const foot = new THREE.CylinderGeometry(0.1, 0.1, 0.03, 6);
    foot.translate(0, -0.4, 0);
    const cage = [cap, foot, rod(0.008, 0.1, 0, -0.04, 0)];
    for (let i = 0; i < 4; i++) cage.push(rod(0.009, 0.25, Math.cos(i * 1.571 + 0.78) * 0.085, -0.27, Math.sin(i * 1.571 + 0.78) * 0.085));
    add(lamp, cage, iron);
    const lit = LAMP_LIT[world.stageDef && world.stageDef.env] || 0;
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 7), new THREE.MeshStandardMaterial({ color: 0x3a2a18, roughness: 0.4, emissive: 0xffa648, emissiveIntensity: lit ? 3 : 0 }));
    flame.scale.y = 1.4;
    flame.position.y = -0.27;
    lamp.add(flame);
    if (lit) {
        const light = new VirtualLight(0xffb060, lit, 8.5, 1.6);
        light.priority = 1.5;
        light.position.set(0, -0.3, 1.5);   // well out in front, or it burns out the faces behind the bars
        lamp.add(light);
    }
    body.add(lamp);

    // Wheels
    const spokes = [];
    const rims = [];
    for (let i = 0; i < 4; i++) spokes.push(timber(0.07, WHEEL_R * 1.86, 0.06, 0, 0, 0, { rz: (i * Math.PI) / 4 }));
    const felloe = new THREE.TorusGeometry(WHEEL_R - 0.07, 0.06, 6, 22);
    spokes.push(felloe);
    const hub = new THREE.CylinderGeometry(0.12, 0.12, 0.2, 10);
    hub.rotateX(Math.PI / 2);
    spokes.push(hub);
    const tyre = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.1, 26, 1, true);
    tyre.rotateX(Math.PI / 2);
    rims.push(tyre);
    const wheels = [];
    const tyreMat = iron.clone();
    tyreMat.side = THREE.DoubleSide;
    const wheelProto = new THREE.Group();
    add(wheelProto, spokes, wood);
    add(wheelProto, rims, tyreMat);
    for (const x of [-1.05, 1.15]) {
        for (const sz of [-1, 1]) {
            const wheel = wheelProto.clone();
            wheel.position.set(x, WHEEL_R, sz * (D + 0.2));
            root.add(wheel);
            wheels.push(wheel);
        }
    }
    return { root, body, door, lock, lockMat, flag, wheels, lamp };
}

/** The Horde's planks over a ravine, off the side of the road. Only the wagon uses them. */
function buildBridge(world, x0, x1) {
    const t = world.tex.weathered_planks || {};
    const mat = new THREE.MeshStandardMaterial({ map: t.map || null, normalMap: t.nor || null, color: new THREE.Color(1.1, 0.95, 0.82), roughness: 1 });
    const geos = [];
    const len = x1 - x0 + 1.6;
    for (const z of [-0.85, 0.85]) geos.push(timber(len, 0.2, 0.22, 0, -0.14, z));
    const n = Math.round(len / 0.34);
    for (let i = 0; i < n; i++) geos.push(timber(0.3, 0.07, 2.2, -len / 2 + (i + 0.5) * (len / n), 0.0, (i % 3) * 0.05 - 0.05, { ry: ((i * 7) % 5 - 2) * 0.012 }));
    const m = new THREE.Mesh(mergeGeometries(geos.map((g) => g.toNonIndexed())), mat);
    m.position.set((x0 + x1) / 2, 0.03, BRIDGE_Z);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
}

// ---------------------------------------------------------------------------
export class SlaveCaravan {
    /**
     * @param {object} game
     * @param {object} wave the wave this wagon is fought over; its `caravan` says what it carries (see stages.js)
     */
    constructor(game, wave) {
        const def = wave.caravan;
        this.game = game;
        this.wave = wave;
        this.def = def;
        this.state = 'WAITING';     // WAITING | ROLLING | BROKEN | BOLTING | GONE
        this.from = wave.lockX;     // where it stands until the hero comes
        this.x = this.from;
        this.count = def.captives;
        this.z = LANE_Z;
        this.y = 0;
        this.seconds = Math.round(def.seconds * (game.difficulty.caravanTime || 1));
        this.clock = this.seconds;
        this.lockMax = Math.round(def.lock * (game.difficulty.lockStrength || 1));
        this.lock = this.lockMax;
        this.pursuit = (def.pursuit || []).map((b) => [...b]);
        this.sincePursuit = 0;
        this.clear = 0;             // how long there has been nobody left to fight
        this.contested = false;     // somebody has stood since the hero last had it to himself
        this.heaves = Math.max(2, Math.round(this.seconds / STEP_SECONDS));
        this.heave = -1;
        this.stall = 0;
        this.stallWhy = '';
        this.speed = 0;
        this.guarded = false;
        this.hitSerial = -1;
        this.struckAt = -9;         // when the hero last struck the lock
        this.shake = 0;
        this.sway = 0;
        this.openT = 0;
        this.time = Math.random() * 10;
        this.lastTick = 99;
        this.creak = 0;
        this.dust = 0;
        this.trampled = false;
        this.toldGuarded = 0;       // when the hero was last shown that a guard turned his blow aside
        this.provoked = false;      // shot at before the hero came near: it will not wait for him
        this.captives = [];
        this.guards = [];
        this.driver = null;
        this.spare = null;
        this.seatDrop = null;
        this.reins = null;
        this.bridges = [];
        // The door as something the mouse can be pointed at, like an enemy.
        this.doorTarget = { isDoor: true, pos: v3(this.x, 0, SOLID_Z + 0.1), isHittable: () => this.rolling };
    }

    /** Still to be won or lost: the fight around it cannot end yet. */
    get rolling() {
        return this.state === 'ROLLING';
    }

    /** The share of its road behind it: 0 at the start, 1 when it gets away. */
    get progress() {
        return 1 - this.clock / this.seconds;
    }

    /** Which way its door lies out of the picture: 1 up the road, -1 back along it, 0 when the player can see it. */
    get outOfPicture() {
        const { view, camX } = this.game;
        const off = this.x - camX;
        return Math.abs(off) < view.half({ y: 0, z: this.z }) ? 0 : Math.sign(off);
    }

    /** Whether someone standing at `p` is at the door, close enough to use a blade on the lock. */
    atDoor(p) {
        return this.rolling && Math.abs(p.pos.x - this.x) < 1.9 && p.pos.z < 0.3;
    }

    /** Whether the hero is at work on the lock this moment, with his back to the fight: any blow floors him then. */
    get worked() {
        return this.rolling && this.time - this.struckAt < 0.8;
    }

    /** Where a guard told off to the door stands, on one side of the lock or the other. */
    post(side) {
        return { x: this.x + side * 0.95, z: SOLID_Z + 0.5 };
    }

    /** Whether the wagon or its horse takes up this spot of road. */
    blocks(x, z) {
        return this.state !== 'GONE' && z < SOLID_Z && x > this.x + SOLID_BACK - 0.4 && x < this.x + SOLID_NOSE + 0.4;
    }

    /** Where an arrow has to go to find the driver, or null when there is nobody to hit. */
    driverMark() {
        return this.rolling && this.driver && this.driver.state === 'SEATED' ? v3(this.x + SEAT_X, this.y + SEAT_Y + 0.75, this.z) : null;
    }

    // =====================================================================
    // Building
    // =====================================================================
    /**
     * Build the wagon and everyone with it, standing ready on the road.
     * @param {number} firstCaptive where in the villagers' list this wagon's people start
     * @param {() => boolean} stale true once the load this belongs to has been overtaken
     */
    async build(firstCaptive, stale) {
        const g = this.game;
        const wave = this.wave;
        const horseModel = await preloadWarHorse();
        if (stale()) return;
        const horse = new WarHorse(horseModel);
        const parts = buildWagon(g.world);
        Object.assign(this, { root: parts.root, body: parts.body, door: parts.door, lockMesh: parts.lock, lockMat: parts.lockMat, flag: parts.flag, wheels: parts.wheels, lamp: parts.lamp, horse });
        this.flagRest = Float32Array.from(this.flag.geometry.attributes.position.array);
        horse.root.position.set(HORSE_X, 0, 0);
        horse.root.rotation.y = Math.PI / 2;
        this.root.add(horse.root);
        g.playGroup.add(this.root);

        for (let i = 0; i < this.def.captives; i++) {
            const cd = CAPTIVE_MODELS[(firstCaptive + i) % CAPTIVE_MODELS.length];
            const f = new Fighter3D(await loadCachedModel(cd.model), g.retargeter, {
                name: cd.name, role: 'captive', model: cd.model, scale: cd.scale, tint: cd.tint, renderer: g.renderer,
            });
            if (stale()) return;
            dressVillager(f, cd);
            const [px, pz] = PLACES[i % PLACES.length];
            f.playAnim('PoseVanguard', true, 0.8 + Math.random() * 0.3, 0);
            f.mixer.update(i * 0.7);
            if (f.contactShadow) f.contactShadow.visible = false;
            g.playGroup.add(f.root);
            f.root.updateWorldMatrix(true, true);
            let top = 0;
            f.root.traverse((o) => { if (/HeadTop_End$/.test(o.name)) top = o.getWorldPosition(v3()).y - f.root.position.y; });
            if (top > HEADROOM) f.root.scale.setScalar(HEADROOM / top);
            this.captives.push({ f, px, pz, yaw: (Math.random() - 0.5) * 0.9, state: 'BOXED', t: 0, delay: 0.55 + i * 0.4, runZ: 0 });
        }

        const driver = await g.createEnemy(this.def.driver || 'raider', this.x, LANE_Z, 1);
        const spare = await g.createEnemy(this.def.driver || 'raider', this.x, LANE_Z, 1);
        if (stale()) return;
        this.driver = driver;
        this.spare = spare;
        for (const d of [driver, spare]) g.playGroup.add(d.root);
        spare.root.visible = false;
        const lineMat = new THREE.LineBasicMaterial({ color: 0x1c110a });
        this.lashGeo = new THREE.BufferGeometry();
        this.lashGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * LASH_LINKS), 3));
        this.lash = new THREE.Line(this.lashGeo, lineMat);
        this.lash.frustumCulled = false;
        this.lashPts = Array.from({ length: LASH_LINKS }, () => ({ p: v3(), q: v3() }));
        g.playGroup.add(this.lash);
        this.seat(driver);

        // Two reins, from his hands to the bit
        this.reinGeo = new THREE.BufferGeometry();
        this.reinGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 12), 3));
        this.reins = new THREE.LineSegments(this.reinGeo, lineMat);
        this.reins.frustumCulled = false;
        g.playGroup.add(this.reins);

        for (let i = 0; i < wave.enemies.length; i++) {
            const [gx, gz] = POSTS[i % POSTS.length];
            const e = await g.createEnemy(wave.enemies[i], this.x + gx, LANE_Z + gz, gx >= 0 ? 1 : -1);
            if (stale()) return;
            if (g.world.terrain) e.setPosition(e.pos.x, g.world.terrain.surface(e.pos.x, e.pos.z), e.pos.z);
            e.setFacingInstant(false);
            e.playAnim('Idle', true, 0.9 + Math.random() * 0.2, 0);
            e.mixer.update(i * 0.6);
            g.playGroup.add(e.root);
            this.guards.push(e);
        }

        const terrain = g.world.terrain;
        if (terrain) {
            for (const p of terrain.pits) {
                if (p.x0 < this.from || p.x0 > this.from + this.def.haul + 26) continue;
                if (terrain.surface(p.x0 - 0.05) > 0.05) continue;
                const b = buildBridge(g.world, p.x0, p.x1);
                g.playGroup.add(b);
                this.bridges.push(b);
            }
        }
        this.place(0);
    }

    /** Put a man on the bench: his weapon is laid by, and he has the whip instead. */
    seat(f) {
        f.state = 'SEATED';
        f.whip = 1;
        f.setFacingInstant(true);
        f.playAnim('PoseVanguard', true, 1, 0);
        if (f.contactShadow) f.contactShadow.visible = false;
        f.seatHips = null;
        this.whipT = WHIP_TIME;
        const hand = f.rightHandBone;
        if (!hand) return;
        f.laidBy = hand.children.filter((o) => !o.isBone && o.visible);
        const arm = f.laidBy[0];
        for (const o of f.laidBy) o.visible = false;
        // The whip's stock is held just as the weapon was.
        const stock = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.02, 0.66, 6), new THREE.MeshStandardMaterial({ color: 0x3a2414, roughness: 0.8 }));
        stock.position.y = 0.24;
        const tip = new THREE.Object3D();
        tip.position.y = 0.57;
        f.whipStock = new THREE.Group();
        f.whipStock.add(stock, tip);
        f.whipTip = tip;
        if (arm) {
            f.whipStock.position.copy(arm.position);
            f.whipStock.quaternion.copy(arm.quaternion);
            f.whipStock.scale.copy(arm.scale);
        }
        hand.add(f.whipStock);
        this.lashFresh = true;
    }

    /** Off the bench: on his feet, weapon in hand, and the game's to fight with from here on. */
    unseat(f) {
        if (f.whipStock) f.whipStock.removeFromParent();
        f.whipStock = null;
        f.whipTip = null;
        for (const o of f.laidBy || []) o.visible = true;
        f.laidBy = null;
        if (f.contactShadow) f.contactShadow.visible = true;
        f.state = 'IDLE';
        f.playAnim('Idle', true, 1, 0);
        f.setPosition(this.x + SEAT_X, 0, this.z);
        this.game.enlistEnemy(f);
    }

    /** Everything off the stage. The driver and guards who joined the fight are the game's by then. */
    dispose() {
        const off = (o) => { if (o && o.parent) o.parent.remove(o); };
        this.state = 'GONE';
        for (const c of this.captives) off(c.f.root);
        for (const e of this.guards) off(e.root);
        for (const b of this.bridges) {
            off(b);
            b.geometry.dispose();
            b.material.dispose();
        }
        const climbing = this.seatDrop && this.seatDrop.f;
        for (const d of [this.driver, this.spare, climbing]) if (d) off(d.root);
        this.driver = null;
        this.spare = null;
        this.seatDrop = null;
        this.captives = [];
        this.guards = [];
        this.bridges = [];
        if (!this.root) return;
        off(this.root);
        for (const line of [this.reins, this.lash]) {
            if (!line) continue;
            off(line);
            line.geometry.dispose();
            line.material.dispose();
        }
        // The horse's shape and every texture are shared with the next wagon; all the rest was made for this one.
        const horse = new Set();
        this.horse.root.traverse((o) => horse.add(o));
        this.root.traverse((o) => {
            if (!o.isMesh) return;
            if (!horse.has(o)) o.geometry.dispose();
            o.material.dispose();
        });
        this.root = null;
    }

    // =====================================================================
    // Events
    // =====================================================================
    /** The hero has come up to it: the guards turn, the whip cracks, the wagon is away. */
    start() {
        if (this.state !== 'WAITING') return;
        const g = this.game;
        this.state = 'ROLLING';
        for (const e of this.guards) {
            g.enlistEnemy(e);
            if (e.spawnsDogs > 0 && !e.dogsSpawned) {
                e.dogsSpawned = true;
                g.spawnWildDogs(e.pos.x, e.pos.z, e.spawnsDogs, e.dogVariant);
            }
        }
        this.guards = [];
    }

    /**
     * A melee blow of the hero's that may reach the door.
     * @returns {boolean} whether it landed on the lock
     */
    strike(reachX, reachZ, allAround, heavy) {
        const g = this.game;
        const p = g.player;
        if (this.state !== 'ROLLING' || this.hitSerial === g.attackSerial) return false;
        const dx = clamp(p.pos.x, this.x - 1.15, this.x + 1.15) - p.pos.x;
        const facing = allAround || Math.abs(dx) < 0.7 || (dx > 0) === p.facingRight;
        if (!facing || Math.abs(dx) > reachX + 0.2 || p.pos.z - FRONT_Z > reachZ + 0.75) return false;
        this.hitSerial = g.attackSerial;
        g.director.alarm();
        const at = v3(this.x + 0.5, this.y + FLOOR_Y + 1.1, FRONT_Z + 0.3);
        if (this.guarded) {
            g.vfx.spawnHitBurst(at, 0xb8a890, false);
            g.sound.at(g.panAt(this.x)).playShieldBlock();
            if (this.time - this.toldGuarded > 1.1) {
                this.toldGuarded = this.time;
                g.pop(v3(this.x, 0, FRONT_Z + 0.4), 'Guarded', 'note', 2.7);
            }
            g.hintOnce('guarded', 'A guard at the door turns every blow aside. Clear him off it first.', 5);
            return false;
        }
        this.lock = Math.max(0, this.lock - (heavy ? 2 : 1));
        this.struckAt = this.time;
        this.shake = 0.32;
        g.vfx.spawnHitBurst(at, 0xffd27a, heavy);
        g.sound.at(g.panAt(this.x)).playLockHit(this.lock / this.lockMax);
        if (this.lock <= 0) this.breakOpen();
        return true;
    }

    breakOpen() {
        const g = this.game;
        this.state = 'BROKEN';
        this.openT = 0;
        this.speed = 0;
        this.pursuit = [];
        this.captives.forEach((c, i) => { c.runZ = -0.9 + ((i * 1.7) % 2.6); });
        this.lockVel = v3(-1.2, 4.2, 3.2);
        this.stall = 0;
        this.horse.rearUp(1.3);
        g.sound.at(g.panAt(this.x)).playDoorBreak();
        g.sound.playHorse();
        g.vfx.spawnShockwave(v3(this.x, 0, FRONT_Z + 0.6), 3.2, 0xffe2a0, 0.55);
        g.addCameraShake(0.35, 0.2);
        for (const c of this.captives) c.f.playAnim('Cheer', true, 1.1, 0.15);
        g.onWagonOpened(this);
    }

    bolt() {
        const g = this.game;
        this.state = 'BOLTING';
        this.clock = 0;
        this.stall = 0;
        this.pursuit = [];
        this.speed = Math.max(this.speed, 1.5);
        this.whipT = 0;
        g.onWagonEscaped(this);
    }

    /** A blow struck from the air, which may reach the man on the bench. */
    strikeDriver(p) {
        const dx = this.x + SEAT_X - p.pos.x;
        if (Math.abs(dx) > 2.9 || p.pos.z - this.z > 2.6) return false;
        if (Math.abs(dx) > 0.7 && (dx > 0) !== p.facingRight) return false;
        return this.unseatDriver(dx >= 0 ? 1 : -1);
    }

    /** Knock the driver off his bench. The wagon stands until somebody takes his place. */
    unseatDriver(dir) {
        const g = this.game;
        const d = this.driver;
        if (this.state !== 'ROLLING' || !d || d.state !== 'SEATED') return false;
        this.driver = null;
        this.unseat(d);
        d.consecutiveLightHits = 99;
        d.takeHit(Math.round(d.maxHp * 0.25), dir, true);
        // Off the bench and over the front of the wagon, down into the road.
        d.pos.y = 1.0;
        d.onGround = false;
        d.vel.set(dir * 2.4, 3.6, 8);
        d.root.position.copy(d.pos);
        g.vfx.spawnHitBurst(v3(this.x + SEAT_X, 2.3, FRONT_Z), 0xff9430, true);
        g.sound.at(g.panAt(this.x + SEAT_X)).playHit(true);
        g.onDriverUnseated(this, d);
        this.hold(STALL_DRIVER, 'No driver');
        this.horse.rearUp(1.4);
        g.sound.playHorse();
        return true;
    }

    /** The hero's power frightens the horse: it will not pull for a moment. */
    startle() {
        const g = this.game;
        if (this.state !== 'ROLLING' || Math.abs(this.x - g.camX) > 13) return;
        g.sound.at(g.panAt(this.x + HORSE_X)).playHorse();
        this.horse.rearUp(1.5);
        this.hold(STALL_STARTLE, 'The horse shies');
    }

    /** The box is open and there is nothing left to drive: the man on the bench comes down to fight. */
    dismount() {
        const d = this.driver;
        this.driver = null;
        this.unseat(d);
        d.pos.y = 0.6;
        d.root.position.copy(d.pos);
        d.beginLeap(0.9, 3.8);
        d.vel.z = 4.4;
    }

    hold(seconds, why) {
        if (seconds <= this.stall) return;
        this.stall = seconds;
        this.stallWhy = why;
    }

    // =====================================================================
    // Frame
    // =====================================================================
    /** @param {boolean} live the fight is on: the clock and the guards run only then */
    update(dt, live) {
        if (this.state === 'GONE' || !this.root) return;
        const g = this.game;
        this.time += dt;
        const wasX = this.x;

        if (this.state === 'ROLLING' && live && g.magicFreezeTimer <= 0) this.roll(dt);
        else if (this.state === 'BOLTING') this.runAway(dt);
        else if (this.state === 'BROKEN') this.openT += dt;
        else if (this.state === 'WAITING' && live) this.watch();
        this.doorTarget.pos.x = this.x;

        const near = Math.abs(this.x - g.camX) < Math.max(IN_VIEW, g.outOfSight() + LENGTH);
        this.setVisible(near);
        if (!near) {
            // Left behind, or well clear: nobody will see it again.
            if (this.state === 'BROKEN' ? this.x < g.camX : this.state === 'BOLTING' && this.x > g.camX) this.dispose();
            return;
        }
        this.place(dt, this.x - wasX);
        for (const e of this.guards) e.update(dt, -1e9, 1e9);
        this.updateDriver(dt);
        this.updateCaptives(dt);
        this.pushBodies();
    }

    /**
     * An arrow among the guards before the hero is anywhere near: they do not stand and take it. One that has flown on
     * up the road out of another fight goes unnoticed, or the wagon would be away before the player ever saw it.
     */
    watch() {
        if (this.provoked || this.outOfPicture) return;
        for (const pr of this.game.vfx.heroProjectiles) {
            if (pr.pos.x > this.x - 3.4 && pr.pos.x < this.x + 6) {
                this.provoked = true;
                return;
            }
        }
    }

    setVisible(on) {
        if (this.shown === on) return;
        this.shown = on;
        this.root.visible = on;
        if (this.reins) this.reins.visible = on;
        if (this.lash) this.lash.visible = on;
        for (const c of this.captives) c.f.root.visible = on;
        for (const e of this.guards) e.root.visible = on;
        if (this.driver) this.driver.root.visible = on;
        if (this.seatDrop) this.seatDrop.f.root.visible = on;
    }

    roll(dt) {
        const g = this.game;
        const wasX = this.x;
        if (this.stall > 0) {
            this.stall -= dt;
            if (!this.driver && this.spare && !this.seatDrop && this.stall <= CLIMB_TIME) {
                this.seatDrop = { f: this.spare, t: 0 };
                this.spare = null;
                this.seatDrop.f.playAnim('Run', true, 1.2, 0);
                // Nobody moves him while the wagon is out of view, so he stays hidden until it is back.
                this.seatDrop.f.root.visible = this.shown;
            }
            if (this.stall <= 0) {
                this.stallWhy = '';
                if (!this.driver && !this.seatDrop) g.hintOnce('noDriver', 'Nobody is left to drive. The horse makes for home by itself.', 4);
            }
        } else {
            this.clock -= dt;
        }

        // Where it stands follows from the clock alone: so many heaves from here to the end of its road.
        const u = clamp(this.progress, 0, 1) * this.heaves;
        const n = Math.min(this.heaves - 1, Math.floor(u));
        this.x = this.from + (this.def.haul * (n + smooth((u - n) / PULL_SHARE))) / this.heaves;
        this.speed = dt > 0 ? (this.x - wasX) / dt : 0;
        if (n !== this.heave) {
            this.heave = n;
            if (this.driver) this.whipT = 0;
            g.sound.at(g.panAt(this.x)).playWagonCreak();
        }

        // Whether anybody is on the door
        this.guarded = g.enemies.some((e) => e.isActiveCombatant() && e.state !== 'HIT'
            && Math.abs(e.pos.x - this.x) < GUARD_REACH && e.pos.z - FRONT_Z < GUARD_REACH);

        // More of them, for as long as it is on the road. Cutting down everyone who stands buys the hero a
        // moment alone at the door; that is his chance, and the next group ends it. Somebody who leaves one
        // man standing gets no such moment.
        this.sincePursuit += dt;
        const standing = g.livingFoes();
        if (standing) {
            this.clear = 0;
            this.contested = true;
        } else {
            if (this.contested) g.hud.banner('The door is clear', { style: 'small', dur: 1.3 });
            this.contested = false;
            this.clear += dt;
        }
        if (this.pursuit.length && !g.spawningReinforcements && !g.spawningWave
            && (this.clear > g.difficulty.respite || (standing === 1 && this.sincePursuit > (this.def.every || 12)))) {
            this.sincePursuit = 0;
            this.clear = 0;
            g.sendPursuit(this.pursuit.shift());
        }

        // An arrow loosed from a jump can take the driver as well as a blade can.
        if (this.driver) {
            for (const pr of g.vfx.heroProjectiles) {
                if (Math.abs(pr.pos.x - this.x - SEAT_X) < 0.7 && pr.pos.z < FRONT_Z + 0.6 && pr.pos.y > 1.75 && pr.pos.y < 3.5) {
                    pr.life = 0;
                    this.unseatDriver(pr.vx >= 0 ? 1 : -1);
                    break;
                }
            }
        }

        if (this.driver && this.seconds - this.clock > 15) g.hintOnce('driver', 'Jump and strike the driver. The wagon stands until another man climbs up.', 6);

        const left = Math.ceil(this.clock);
        if (left !== this.lastTick) {
            this.lastTick = left;
            if (left === 15) g.hud.banner('The wagon is getting away', { style: 'small danger', dur: 1.8 });
            if (left <= 10 && left > 0) g.sound.playUi(left <= 5 ? 360 : 290);
        }
        if (this.clock <= 0) this.bolt();
    }

    runAway(dt) {
        const g = this.game;
        this.speed = Math.min(BOLT_SPEED, this.speed + dt * 5.2);
        this.x += this.speed * dt;
        const terrain = g.world.terrain;
        if (terrain) {
            // Off the road and over the planks.
            if (this.bridges.length) this.z += (BRIDGE_Z - this.z) * Math.min(1, dt * 1.1);
            const pit = terrain.pitAt(this.x);
            const want = pit ? Math.max(terrain.surface(pit.x0 - 0.05), terrain.surface(pit.x1 + 0.05)) : this.z < -3.6 ? 0 : terrain.surface(this.x, this.z);
            this.y += (want - this.y) * Math.min(1, dt * 7);
        }
        this.dust -= dt;
        if (this.dust <= 0) {
            this.dust = 0.1;
            g.graveFx.spawnDirtBurst(this.x - 1.2, this.z + 0.7, 0.35);
        }
        this.creak -= dt;
        if (this.creak <= 0) {
            this.creak = 0.34;
            g.sound.at(g.panAt(this.x)).playHooves();
        }
        // Anyone still in front of the horse is ridden down.
        const p = g.player;
        if (!this.trampled && p && p.isHittable() && p.airY < 1.2 && p.pos.z < SOLID_Z + 0.3
            && p.pos.x > this.x + HORSE_X - 0.5 && p.pos.x < this.x + SOLID_NOSE + 0.6) {
            this.trampled = true;
            g.applyDamageToPlayer(9 * g.difficulty.enemyDamage, 1, true, true);
            p.pos.z = SOLID_Z + 0.4;
        }
    }

    /** Set the wagon, its wheels and the horse where the caravan is. */
    place(dt, moved = 0) {
        this.root.position.set(this.x, this.y, this.z);
        for (const w of this.wheels) w.rotation.z -= moved / WHEEL_R;
        this.horse.update(dt, moved);

        if (this.shake > 0) this.shake -= dt;
        const jolt = Math.max(0, this.shake / 0.32);
        const rough = Math.min(1, Math.abs(this.speed) / 3);
        this.body.rotation.x = Math.sin(this.time * 58) * 0.022 * jolt + Math.sin(this.time * 7.1) * 0.012 * rough;
        this.body.rotation.z = Math.sin(this.time * 5.3) * 0.008 * Math.min(1, Math.abs(this.speed)) + Math.sin(this.time * 13) * 0.012 * rough;
        this.body.position.y = Math.abs(Math.sin(this.time * 11)) * 0.03 * rough;

        this.lamp.rotation.z = Math.sin(this.time * 2.6) * 0.07 * (1 + rough * 3) + 0.1 * jolt * Math.sin(this.time * 22);

        // The rag streams away from the wagon's travel
        const pos = this.flag.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const away = -this.flagRest[i * 3];
            pos.setZ(i, Math.sin(this.time * (4 + rough * 7) + away * 5.5) * 0.11 * away);
            pos.setY(i, this.flagRest[i * 3 + 1] - away * away * 0.32 * (1 - rough));
        }
        pos.needsUpdate = true;
        this.flag.geometry.computeVertexNormals();

        if (this.state === 'BROKEN') {
            this.door.rotation.y = -2.25 * smooth(this.openT / 0.4) + Math.sin(this.openT * 9) * 0.16 * Math.exp(-this.openT * 2.2);
            if (this.lockMesh.visible) {
                this.lockVel.y -= 15 * dt;
                this.lockMesh.position.addScaledVector(this.lockVel, dt);
                this.lockMesh.rotation.z += 9 * dt;
                if (this.lockMesh.position.y < 0.1) this.lockMesh.visible = false;
            }
            this.lockMat.emissiveIntensity = 0;
        } else {
            // The lock catches the light whenever the door is there for the taking.
            const chance = this.state === 'ROLLING' && !this.guarded ? 0.24 + 0.2 * Math.sin(this.time * 6) : 0;
            this.lockMat.emissiveIntensity += (chance - this.lockMat.emissiveIntensity) * Math.min(1, dt * 9);
            this.lockMesh.rotation.z = Math.sin(this.time * 60) * 0.35 * jolt;
        }
    }

    updateDriver(dt) {
        const drop = this.seatDrop;
        if (drop) {
            // The next man runs up along the far side and swings himself onto the bench.
            drop.t += dt;
            const k = drop.t / CLIMB_TIME;
            const f = drop.f;
            f.mixer.update(dt);
            const run = Math.min(1, k / 0.8);
            const hop = clamp((k - 0.8) / 0.2, 0, 1);
            f.pos.set(this.x - 3.4 + (SEAT_X + 3.4) * run, 0.65 * smooth(hop), this.z - 1.05 * (1 - hop));
            f.root.position.copy(f.pos);
            f.root.rotation.y = Math.PI / 2;
            if (k >= 1) {
                this.seatDrop = null;
                this.driver = f;
                this.seat(f);
            }
        }
        if (this.state === 'BROKEN' && this.driver && this.openT > 1.1) this.dismount();
        const d = this.driver;
        if (d) {
            const was = this.whipT;
            this.whipT = Math.min(WHIP_TIME, this.whipT + dt);
            d.whip = this.whipT / WHIP_TIME;
            if (was < WHIP_SNAP * WHIP_TIME && this.whipT >= WHIP_SNAP * WHIP_TIME) {
                const g = this.game;
                g.sound.at(g.panAt(this.x + SEAT_X)).playWhip();
            }
            d.update(dt, -1e9, 1e9);
            d.root.rotation.y = 1.4;
            if (d.seatHips === null && d.kickBones.hips) d.seatHips = d.kickBones.hips.getWorldPosition(v3()).y - d.root.position.y;
            d.pos.set(this.x + SEAT_X, this.y + this.body.position.y + SEAT_Y + 0.12 - (d.seatHips || 1.2), this.z);
            d.root.position.copy(d.pos);
        }
        this.drawReins(d);
        this.drawLash(dt, d);
    }

    /** The whip's lash: a loose cord that hangs from the stock and is thrown about by the arm. */
    drawLash(dt, d) {
        this.lash.visible = Boolean(d && d.whipTip) && this.shown !== false;
        if (!this.lash.visible) return;
        const tip = d.whipTip.getWorldPosition(v3());
        const pts = this.lashPts;
        if (this.lashFresh) {
            this.lashFresh = false;
            pts.forEach((pt, i) => {
                pt.p.set(tip.x - 0.05 * i, tip.y - LASH_LINK * i * 0.9, tip.z);
                pt.q.copy(pt.p);
            });
        }
        const step = Math.min(dt, 1 / 30);
        for (const pt of pts) {
            const vx = (pt.p.x - pt.q.x) * 0.96;
            const vy = (pt.p.y - pt.q.y) * 0.96;
            const vz = (pt.p.z - pt.q.z) * 0.96;
            pt.q.copy(pt.p);
            pt.p.x += vx;
            pt.p.y += vy - 12 * step * step;
            pt.p.z += vz;
        }
        for (let n = 0; n < 4; n++) {
            pts[0].p.copy(tip);
            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1].p;
                const b = pts[i].p;
                const dist = a.distanceTo(b) || 1e-4;
                const k = (dist - LASH_LINK) / dist;
                if (i > 1) a.lerp(b, k * 0.35);
                b.lerp(a, i > 1 ? k * 0.65 : k);
            }
        }
        const arr = this.lashGeo.attributes.position.array;
        pts.forEach((pt, i) => pt.p.toArray(arr, i * 3));
        this.lashGeo.attributes.position.needsUpdate = true;
    }

    drawReins(d) {
        this.horse.root.updateWorldMatrix(true, false);
        const head = this.horse.bones.get('jaw_01');
        const bit = head.getWorldPosition(v3()).add(v3(0.12, -0.22, 0));
        const arr = this.reinGeo.attributes.position.array;
        const bench = v3(this.x + SEAT_X + 0.45, this.y + SEAT_Y + 0.2, this.z);
        let k = 0;
        for (const side of [-1, 1]) {
            const hand = d && d.kickBones[side < 0 ? 'lefthand' : 'righthand'];
            const from = hand ? hand.getWorldPosition(v3()) : bench.clone().setZ(this.z + side * 0.2);
            const to = bit.clone().add(v3(0, 0, side * 0.13));
            // Three pieces each, hanging a little
            let prev = from;
            for (let i = 1; i <= 2; i++) {
                const pt = from.clone().lerp(to, i / 3);
                pt.y -= 0.13;
                pt.z = this.z + side * 0.32;
                arr.set([prev.x, prev.y, prev.z, pt.x, pt.y, pt.z], k);
                k += 6;
                prev = pt;
            }
            arr.set([prev.x, prev.y, prev.z, to.x, to.y, to.z], k);
            k += 6;
        }
        this.reinGeo.attributes.position.needsUpdate = true;
    }

    updateCaptives(dt) {
        const g = this.game;
        for (let i = this.captives.length - 1; i >= 0; i--) {
            const c = this.captives[i];
            const f = c.f;
            f.mixer.update(dt);
            if (c.state === 'BOXED') {
                f.pos.set(this.x + c.px, this.y + this.body.position.y + FLOOR_Y, this.z + c.pz);
                f.root.rotation.y = c.yaw + Math.sin(this.time * 0.5 + i * 2) * 0.25;
                if (this.state === 'BROKEN' && this.openT > c.delay) {
                    c.state = 'LEAVING';
                    c.t = 0;
                    c.from = f.pos.clone();
                    c.to = v3(this.x - 0.3 + (i % 2) * 0.7, 0, FRONT_Z + 0.95);
                    f.playAnim('CivilianRun', true, 1.05, 0.12);
                    if (f.contactShadow) f.contactShadow.visible = true;
                    g.onCaptiveOut(this, f.pos);
                }
            } else if (c.state === 'LEAVING') {
                // To the doorway, then down off the sill
                c.t += dt / 0.62;
                const k = Math.min(1, c.t);
                f.pos.lerpVectors(c.from, c.to, k);
                f.pos.y = FLOOR_Y * (k < 0.45 ? 1 : 1 - ((k - 0.45) / 0.55) ** 2);
                f.root.rotation.y = -0.5 * k;
                if (k >= 1) {
                    c.state = 'RUNNING';
                    f.pos.y = 0;
                }
            } else {
                f.pos.x -= CAPTIVE_RUN * dt;
                f.pos.z += (c.runZ - f.pos.z) * Math.min(1, dt * 1.4);
                const terrain = g.world.terrain;
                if (terrain) f.pos.y += (Math.max(0, terrain.surface(f.pos.x, f.pos.z)) - f.pos.y) * Math.min(1, dt * 12);
                f.root.rotation.y += (-1.2 - f.root.rotation.y) * Math.min(1, dt * 8);
                if (f.pos.x < g.camX - 13) {
                    if (f.root.parent) f.root.parent.remove(f.root);
                    this.captives.splice(i, 1);
                    continue;
                }
            }
            f.root.position.copy(f.pos);
        }
    }

    /** Nobody walks through a wagon: whoever it meets is moved out in front of it, or along ahead of the horse. */
    pushBodies() {
        const g = this.game;
        if (this.z < LANE_Z - 0.8) return;
        const x0 = this.x + SOLID_BACK;
        const x1 = this.x + SOLID_NOSE;
        const push = (e) => {
            // Whoever is in the air is on his way over it, or off it.
            if (!e || e.pos.y - this.y > 1.5 || e.state === 'LEAP') return;
            const pad = 0.2;
            if (e.pos.x < x0 - pad || e.pos.x > x1 + pad || e.pos.z > SOLID_Z) return;
            const outZ = SOLID_Z - e.pos.z;
            const outBack = e.pos.x - (x0 - pad);
            const outNose = x1 + pad - e.pos.x;
            if (outZ <= Math.min(outBack, outNose) || this.state === 'BOLTING') e.pos.z = Math.min(ROAD_MAX_Z, SOLID_Z);
            else if (outBack < outNose) e.pos.x = x0 - pad;
            else e.pos.x = x1 + pad;
            e.pos.z = clamp(e.pos.z, ROAD_MIN_Z, ROAD_MAX_Z);
            e.root.position.copy(e.pos);
        };
        push(g.player);
        for (const e of g.enemies) if (e.isSolid()) push(e);
    }
}
