/**
 * Where the camera stands over the road.
 *
 * It stands still for as long as it can, so that the hero moves about the picture and not the picture with the hero.
 * Three things move it:
 *   - he comes to the edge: the whole picture is his to move about in, right up to either end of it, and only there
 *     does it go with him, so that he is never out of it;
 *   - somebody fighting him would be left out of it: it moves over just far enough to show him, and when they stand
 *     too far apart for the window it draws back as well;
 *   - he goes on up the road: it looks ahead of him. Into a fight it does so until it has come as far as the fight
 *     is held to, or he turns back to face somebody; from then on it lets him be.
 * What they are fighting over is kept in it too, but only while that puts nobody out of it and the hero can still move
 * about without it going with him.
 *
 * It is all worked out in metres of road from the shape of the window, so it holds in a window of any shape. Where
 * buttons lie over the right of it, the picture is what is left of the window beside them.
 */

const EYE_Y = 4.6;            // where it stands...
const EYE_Z = 13;
const AIM_Y = 1.5;            // ...and what it looks at
const AIM_Z = -0.5;
const REST = Math.hypot(EYE_Y - AIM_Y, EYE_Z - AIM_Z);
const UP = (EYE_Y - AIM_Y) / REST;       // the way it draws back
const OUT = (EYE_Z - AIM_Z) / REST;
const CHEST = 0.9;            // a man is measured at the chest, not at his feet

const HERO_ROOM = 1.0;        // metres between the middle of him and the edge when he stands at the end of the picture:
                              // all of him is in it, leaning into a run as he does, and no more road is kept from him
const LAST_ROOM = 0.6;        // and he is never nearer the edge than this, not even for a moment
const FOE_ROOM = 0.1;         // share of the half-picture kept between the edge and anybody fighting him
const MOST_BACK = 4.5;        // metres it draws back at the most
const PRIZE_ROOM = 1.8;       // metres of what they fight over that are shown on either side of the middle of it...
const HIS_OWN = 0.6;          // ...if he keeps this share of the road between him and the edge to move about in

const LEAD = 1.8;             // how far ahead of him it looks, going up the road
const CATCH_UP = 0.5;         // and how much of that it wins back for every metre he goes...
const SIGHT = 3.5;            // ...which is twice as much while he sees less road than this ahead of him
const TURNED = 0.6;           // metres back from the furthest he has come that show he has turned to fight

// About how many seconds each move takes, and the fastest it may go in m/s. It goes with the hero more quickly than
// it goes over to show somebody else.
const FOLLOW = 0.15;
const FOLLOW_FASTEST = 14;
const OVER = 0.42;
const OVER_FASTEST = 8;
const STRIDE = 0.1;            // how soon it counts him as running
const BACK = 0.5;
const BACK_HOME = 1.4;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Move `s` toward `to` in about `time` seconds, starting and stopping gently: a critically damped spring. */
function glide(s, to, time, dt, fastest = Infinity) {
    const w = 2 / time;
    const k = w * dt;
    const decay = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    const off = clamp(s.x - to, -fastest * time, fastest * time);
    const goal = s.x - off;
    const step = (s.v + w * off) * dt;
    s.v = (s.v - w * step) * decay;
    s.x = goal + (off + step) * decay;
}

export class FightCamera {
    constructor() {
        this.tan = 0.6;
        this.lift = 0;
        this.cover = 0;                    // share of the window at its right that something lies over (see touch.js)
        this.forHim = { x: 0, v: 0 };
        this.forAll = { x: 0, v: 0 };
        this.reset();
    }

    /** To the start of a road. */
    reset() {
        this.x = 0;                        // the middle of the picture
        this.v = 0;
        this.back = { x: 0, v: 0 };        // how far back it stands, to show everybody
        this.hold = -Infinity;             // how far it may go to look ahead of him
        this.open = true;                  // is it to look ahead of him?
        this.far = -Infinity;              // the furthest he has come in this fight
        this.look = LEAD;                  // how far ahead of him it is to look by now
        this.stop = OVER;                  // and how gently it stops: with him, if it was going with him
        this.heroX = NaN;
        this.pace = 0;                     // how fast he is going along the road
    }

    /** Half the width of the picture, in metres of road, at the depth somebody stands. */
    half(pos) {
        const depth = (EYE_Y + this.lift - pos.y - CHEST) * UP + (EYE_Z - pos.z) * OUT + this.back.x;
        return Math.max(1, depth * this.tan);
    }

    /** How far from the middle of the picture one can see to the right: under what lies over the window as well. */
    sight(pos) {
        return (this.half(pos) * (1 + this.cover)) / (1 - this.cover);
    }

    /** How far from the middle of the picture the hero may stand there, and still be all in it. */
    edge(pos) {
        const half = this.half(pos);
        return Math.max(half * 0.2, half - HERO_ROOM);
    }

    /**
     * @param {{fov: number, aspect: number}} lens
     * @param {{x: number, y: number, z: number}} hero
     * @param {{x: number, y: number, z: number}[]} foes everybody who has to be in the picture with him
     * @param {number} hold how far up the road it may go to look ahead of him
     * @param {boolean} fight is he held here until a fight is won?
     * @param {number} lift how far it is raised, with the hero up on rock
     * @param {{x: number, y: number, z: number} | null} prize what they are fighting over, if it is out on the road
     * @param {{min: number, max: number} | null} reach how far along the road he can go either way
     */
    update(dt, lens, hero, foes, hold, fight = false, lift = 0, prize = null, reach = null) {
        this.tan = Math.tan((lens.fov * Math.PI) / 360) * lens.aspect * (1 - this.cover);
        this.lift = lift;

        // As far as he may go to either side with the picture standing still. It takes a moment to get going, so it
        // reckons with where his run will have taken him by then; that is never past where he has to stop.
        const half = this.half(hero);
        const own = this.edge(hero);
        const went = Number.isFinite(this.heroX) ? hero.x - this.heroX : 0;
        const pace = dt > 0 ? clamp(went / dt, -FOLLOW_FASTEST, FOLLOW_FASTEST) : 0;
        this.pace += (pace - this.pace) * Math.min(1, dt / STRIDE);
        const soon = clamp(hero.x + clamp(pace * FOLLOW, -own, own), Math.min(hero.x, reach ? reach.min : -Infinity), Math.max(hero.x, reach ? reach.max : Infinity));
        const left = Math.max(hero.x, soon) - own;
        const right = Math.min(hero.x, soon) + own;

        // Up the road it looks ahead of him, and it comes round to that by his own steps, never while he stands.
        if (!fight || hold > this.hold) this.open = true;
        this.hold = hold;
        this.far = fight ? Math.max(this.far, hero.x) : hero.x;
        if (fight && (this.x > hold - 0.05 || hero.x < this.far - TURNED)) this.open = false;
        if (this.open && went > 0) this.look = Math.min(LEAD, Math.max(this.look, this.x - this.heroX) + went * CATCH_UP * (half + this.x - hero.x < SIGHT ? 2 : 1));
        this.heroX = hero.x;
        const ahead = this.open ? Math.min(hero.x + this.look, hold) : -Infinity;

        // Where the middle of the picture may be, for everybody fighting him to be in it.
        let lo = -Infinity;
        let hi = Infinity;
        for (const f of foes) {
            const h = this.half(f) * (1 - FOE_ROOM);
            lo = Math.max(lo, f.x - h);
            hi = Math.min(hi, f.x + h);
        }

        // Nowhere, when they are further apart than it is wide: every metre back wins this much at each side.
        const short = Math.max(lo, left) - Math.min(hi, right);
        const back = clamp(this.back.x + short / (2 * this.tan * (1 - FOE_ROOM)), 0, MOST_BACK);
        glide(this.back, back, back > this.back.x ? BACK : BACK_HOME, dt);

        // It comes to rest where it is, unless that will not do. If nothing does, both sides lose the same, but
        // never the hero.
        let rest = Math.max(this.x + (this.v * this.stop) / 2, ahead);
        if (prize) {
            const h = this.half(prize) - PRIZE_ROOM;
            const shown = clamp(rest, prize.x - h, prize.x + h);
            if (shown >= lo && shown <= hi && Math.abs(shown - hero.x) <= own * (1 - HIS_OWN)) rest = shown;
        }
        const to = clamp(lo > hi ? (lo + hi) / 2 : clamp(rest, lo, hi), left, right);
        this.look = Math.min(this.look, to - hero.x);

        // For his own sake it goes quickly, to show the others gently: whichever gets it there sooner.
        const a = this.forHim;
        const b = this.forAll;
        a.x = b.x = this.x;
        a.v = b.v = this.v;
        const his = clamp(Math.max(this.x + (this.v * FOLLOW) / 2, ahead), left, right);
        glide(a, his, FOLLOW, dt, FOLLOW_FASTEST);
        // To show him somebody he is running at, it has to get ahead of him: it goes over as fast as that on top of his
        // own pace, or he would be upon them before they were in the picture.
        const must = clamp(clamp(this.x, Math.min(lo, hi), Math.max(lo, hi)), left, right);
        const on = (must - this.x) * this.pace > 0 ? this.pace : 0;
        b.v -= on;
        glide(b, to - on * dt, OVER, dt, OVER_FASTEST);
        b.x += on * dt;
        b.v += on;
        const step = to === his || Math.abs(to - a.x) < Math.abs(to - b.x) ? a : b;
        this.v = step.v;
        this.stop = step === a ? FOLLOW : OVER;

        // Put down somewhere else all at once, he is not waited for.
        const last = Math.max(own, half - LAST_ROOM);
        this.x = clamp(step.x, hero.x - last, hero.x + last);
    }

    /** Put the camera there. `sx` and `sy` are how far it is being shaken. */
    place(camera, sx = 0, sy = 0) {
        camera.position.set(this.x + sx, EYE_Y + this.lift + this.back.x * UP + sy, EYE_Z + this.back.x * OUT);
        camera.lookAt(this.x + sx * 0.4, AIM_Y + this.lift, AIM_Z);
        camera.updateMatrixWorld();
    }
}
