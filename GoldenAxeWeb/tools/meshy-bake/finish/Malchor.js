// What Malchor's generated body is made of. finish.html asks these questions of every piece and dot of it.
// Lengths are in the model's own units: he is 0.93 tall, his hips are at 0.535, +x is his left, +z is in front of him.
const IRON = new Set(['pauldron', 'spike', 'bracer', 'knee', 'greave']);

const line = (points) => (t) => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) if (t <= points[i][0]) { const [a, va] = points[i - 1], [b, vb] = points[i]; return va + ((vb - va) * (t - a)) / (b - a); }
    return points[points.length - 1][1];
};
// Where his armour ends and he begins
const KNEE = line([[0.236, 0], [0.243, 0.013], [0.262, 0.032], [0.285, 0.0392], [0.303, 0.0345], [0.314, 0.015], [0.3215, 0]]);        // half the width of a kneecap, by height
const greaveTop = (z) => 0.2257 - 0.407 * z;                                         // higher behind than in front
const greaveFoot = (z) => 0.0365 + (z > -0.0279 ? 1.58 * (z + 0.0279) : 0.909 * (-0.0279 - z));      // a point over the ankle bone
const cuff = (y) => 0.2698 + (0.77 - y) * 0.109;                                     // the bracer's edge below the elbow
const WRIST = 0.3832;

// His face, as it was modelled
const EYES = [[-0.0135, 0.8529, -1], [0.0163, 0.8534, 1]];
const MOUTH = [0.0006, 0.8252];
const LIPS = 0.0505;                                                                 // how far forward they are

export const recipe = {
    relief: 6,

    marks: [{ name: 'Lips', on: 'Head', at: [...MOUTH, LIPS] }],

    /** Plates that must not bend with the skin. They get two joints beside the limb `follows`, which turn the given
     *  shares of its swing; `from` and `to` are where along x the first and the last plate lie. */
    stiff: [{ on: 'LeftShoulder', follows: 'LeftArm', joints: [['LeftPauldron', 0.5], ['LeftPauldronLow', 0.94]], from: 0.075, to: 0.18, kinds: ['pauldron', 'spike', 'plateRivet'], whole: ['spike', 'plateRivet'] }],

    /** Name a loose piece: the shoulder guard with its spikes and rivets, a strip of the war skirt, a rivet. */
    piece(q, all, apart) {
        const [x, y] = q.mid;
        const plate = all.find((p) => p.rank && p.tris > 1000);          // the biggest piece after the body itself
        if (q === plate) return 'pauldron';
        if (!q.rank) return 'body';
        if (q.tris >= 90 && y > 0.4 && y < 0.5) return 'strip';
        if (q.tris >= 90 && x > 0.06 && y > 0.74) return 'spike';
        // a rivet belongs to whatever it is nearest to
        if (x > 0.04 && y > 0.69 && apart(q, plate) < 0.5 * apart(q, all[0]) + 0.0004) return 'plateRivet';
        return 'rivet';
    },

    /** Where on him a dot is: its piece, the bone that moves it most, its place in the bind pose. */
    place(kind, bone, x, y, z) {
        if (kind === 'plateRivet') return 'rivet';
        if (kind !== 'body') return kind;
        const ax = Math.abs(x);
        if (bone.includes('head') || (y > 0.8 && ax < 0.07)) return 'head';
        if (ax > 0.24) return ax < cuff(y) ? 'arm' : ax < WRIST ? 'bracer' : 'hand';
        if (ax > 0.17) return 'arm';
        if (/leg|foot|toe/.test(bone) || y < 0.36) {
            if (y < greaveFoot(z)) return 'boot';
            if (y < greaveTop(z)) return 'greave';
            if (z > -0.004 && Math.abs(ax - 0.0589) < KNEE(y)) return 'knee';
            return 'trousers';
        }
        if (y > 0.505 && y < 0.62) return ax < 0.05 && z > 0.055 ? 'buckle' : 'belt';
        return y < 0.52 ? 'trousers' : 'trunk';
    },

    /** What a dot is made of. `o` starts as plain dull cloth: metal 0, rough 0.7, hot 0, relief 0.5, gain 1. */
    made(place, d, o, ramp) {
        const iron = IRON.has(place);
        // Fire: strong orange, far from the copper's and the skin's duller browns and from the cloth's dark red
        if (iron || place === 'buckle') {
            const orange = ramp(0.6, 0.76, d.sat) * ramp(6, 11, d.hue) * (1 - ramp(44, 54, d.hue));
            o.hot = orange * (place === 'buckle' ? Math.max(ramp(0.4, 0.75, d.val), ramp(0.3, 0.55, d.val) * 0.65) : ramp(0.3, 0.56, d.val));
        }
        if (iron) {
            const copper = ramp(0.46, 0.56, d.val) * ramp(0.22, 0.32, d.sat) * (1 - ramp(0.62, 0.72, d.sat)) * ramp(8, 13, d.hue);
            const brown = ramp(0.22, 0.36, d.sat) * (1 - copper) * (1 - ramp(0.42, 0.52, d.val));
            const strap = place === 'greave' && d.z < 0.012 ? brown : 0;                              // round the calf
            const lining = place === 'pauldron' ? ramp(0.5, 0.62, d.sat) * (1 - ramp(0.3, 0.4, d.val)) : 0;        // under the plate
            const bare = Math.max(strap, lining);
            o.metal = 0.92 * (1 - 0.9 * bare) * (1 - 0.8 * o.hot);
            o.rough = 0.42 - 0.5 * d.grain - 0.10 * copper + 0.24 * bare;
            o.relief = 0.95;
            // Iron reads its own colour as what it reflects, so the painted black is lifted to a dark steel.
            const lift = 1 + (1 - o.hot) * (1 - bare) * (copper * 0.2 + (1 - copper) * 0.95);
            o.gain = [lift, lift * 0.985, lift * 0.96];
            return;
        }
        const cloth = ramp(0.68, 0.8, d.sat) * (1 - ramp(12, 18, d.hue));
        switch (place) {
            case 'rivet': o.metal = 0.95; o.rough = 0.34; o.gain = 1.4; o.relief = 0.3; return;
            case 'strip': {
                const tip = ramp(0.2, 0.3, d.val) * (1 - ramp(0.2, 0.3, d.sat)) * (1 - ramp(0.395, 0.41, d.y));          // the iron on the end of each strip
                o.metal = 0.92 * tip; o.rough = 0.6 - 0.2 * tip; o.relief = 0.9; o.gain = 1 + 0.6 * tip;
                return;
            }
            case 'buckle': case 'belt': {
                const stud = ramp(0.3, 0.42, d.val) * (1 - ramp(0.34, 0.46, d.sat));
                const ring = place === 'buckle' && o.hot < 0.4 ? (1 - cloth) * ramp(0.06, 0.075, d.z) : 0;
                const m = Math.max(stud, ring) * (1 - cloth);
                o.metal = 0.92 * m * (1 - o.hot); o.rough = 0.58 + 0.3 * cloth - 0.18 * m; o.relief = 0.9; o.gain = 1 + 0.6 * m * (1 - o.hot);
                return;
            }
            case 'boot': {
                const copper = ramp(0.46, 0.56, d.val) * ramp(0.25, 0.35, d.sat);
                o.metal = 0.9 * copper; o.rough = 0.56 - 0.2 * copper; o.relief = 0.9; o.gain = 1 + 0.2 * copper;
                return;
            }
            case 'trousers': o.rough = 0.74 + 0.14 * cloth; o.relief = 0.6; return;
            case 'hand': o.rough = 0.62; o.relief = 0.7; return;
        }
        // Skin, hair and what is strapped over them
        const hair = place === 'head' ? 1 - ramp(0.2, 0.3, d.val) : 0;
        const strap = place === 'trunk' ? (1 - ramp(0.22, 0.3, d.val)) * (1 - ramp(0.35, 0.5, d.sat)) : 0;
        const bald = place === 'head' ? 1 - hair : 0;
        o.rough = 0.5 + 0.14 * hair + 0.08 * strap;
        o.relief = 0.4 - 0.2 * bald + 0.45 * hair + 0.5 * strap;
        if (cloth > 0.5) { o.rough = 0.86; o.relief = 0.8; }
    },

    /** The generator left two smudges for eyes and a brown patch for a mouth. Painted as seen from the front. */
    paint(place, d, ramp) {
        const mouth = Math.abs(d.x - MOUTH[0]) < 0.0125 && Math.abs(d.y - MOUTH[1]) < 0.011 && d.z > 0.03;          // a hollow: its walls do not face the front
        if (place !== 'head' || (!mouth && (d.z < 0.008 || d.nz < 0.05))) return null;
        const out = { colour: [0, 0, 0], cover: 0, rough: undefined, hot: 0 };
        // a layer over what is there already
        const lay = (colour, a, more = {}) => {
            if (a <= 0) return;
            const c = out.cover + a * (1 - out.cover);
            out.colour = out.colour.map((v, i) => (v * out.cover * (1 - a) + colour[i] * a) / c);
            out.cover = c;
            Object.assign(out, more);
        };
        for (const [ex, ey, side] of EYES) {
            const u = (d.x - ex) * side, v = d.y - ey - 0.08 * u;         // outward along the eye, and up
            const far = Math.hypot(u / 0.0084, v / 0.0056);
            if (far > 1.5) continue;
            lay([72, 43, 31], 0.8 * (1 - ramp(0.6, 1.4, far)), { rough: 0.52 });          // soot and shadow in the socket
            const a = 0.0053, k = Math.max(0, 1 - (u / a) ** 2);
            const lid = Math.min(0.0018 * k ** 0.6, 0.0009 + 0.13 * (u + a)), under = -0.0016 * k ** 0.75;         // a brow pressed down on the inner half
            const open = Math.min(lid - v, v - under);                      // how far inside the opening
            const inside = ramp(-0.0002, 0.0003, open) * (Math.abs(u) < a ? 1 : 0);
            if (inside > 0) {
                const shade = 0.42 + 0.5 * ramp(0, 0.0022, lid - v);        // the lid's shadow on the ball
                lay([150 * shade, 126 * shade, 108 * shade], inside, { rough: 0.2 });
                const r = Math.hypot(u, v - 0.0003);
                const ring = 0.5 + 0.5 * ramp(0.0021, 0.0013, r) + 0.3 * ramp(0.0008, -0.0014, v);
                lay([158 * ring * shade, 80 * ring * shade, 22 * ring * shade], inside * (1 - ramp(0.0017, 0.0021, r)), { hot: 0.12 * (1 - ramp(0.0014, 0.0019, r)) * ramp(0.0007, 0.0010, r) });
                lay([10, 6, 5], inside * (1 - ramp(0.0007, 0.0010, r)));
                lay([255, 236, 214], inside * (1 - ramp(0.0001, 0.0004, Math.hypot(u + 0.0007, v - 0.0009))) * 0.7);
            }
            if (Math.abs(u) < a * 1.1) {
                lay([16, 9, 7], (1 - ramp(0.0002, 0.0007, Math.abs(v - lid))) * 0.95, { rough: 0.5 });
                lay([44, 22, 16], (1 - ramp(0.0001, 0.0005, Math.abs(v - under))) * 0.65);
            }
        }
        const mx = (d.x - MOUTH[0]) / 0.0096, my = d.y - MOUTH[1] + 0.0012 * mx * mx;                 // the corners are drawn down
        if (Math.abs(mx) < 1.3 && Math.abs(my) < 0.012) {
            const wide = Math.sqrt(Math.max(0, 1 - Math.min(1, mx * mx)));
            lay([98, 52, 40], 0.88 * (1 - ramp(0.62, 1.15, Math.hypot(mx * 0.92, (my + 0.0046) / 0.0030))), { rough: 0.42 });          // the lower lip
            lay([24, 11, 9], (1 - ramp(0.0025 * wide, 0.0025 * wide + 0.0007, Math.abs(my))) * (1 - ramp(0.98, 1.08, Math.abs(mx))), { rough: 0.6 });          // between his lips
        }
        return out.cover > 0.003 ? out : null;
    },
};
