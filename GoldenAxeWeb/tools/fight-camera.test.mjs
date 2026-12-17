// Run with node --test tools/fight-camera.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FightCamera } from '../src/fightCamera.js';

const LOCK = 57;                 // as far as it looks ahead while a fight is on
const END = LOCK + 7.6;          // as far up the road as the hero can go until it is won, or to the edge of the picture
const NEAR = 0.9;                // the hero at the end of the picture: all of him in it, and next to nothing beyond him
const ROAD_END = 106;            // and as far as it looks ahead when there is none
const ROAD = [-3.3, 0, 3.3];     // the back of the road, the middle and the front
const WINDOWS = { ultrawide: 21 / 9, 'a browser on a laptop': 1390 / 735, '16:9': 16 / 9, '16:10': 1.6, '4:3': 4 / 3, square: 1, phone: 0.5 };
const at = (x, z = 0, y = 0) => ({ x, y, z });
/** It eases to a stop, so it may come to rest a little further on than it has to. */
const about = (x, place) => x > place - 0.05 && x < place + 0.5;

/** A hero on the road and the camera that has been with him for a while, in a window of this shape. */
function scene(x, { z = 0, aspect = 1390 / 735, fight = true } = {}) {
    const view = new FightCamera();
    const s = { view, hero: at(x, z), foes: [], prize: null, reach: null, fight, travelled: 0, fastest: 0, sharpest: 0, least: Infinity };
    let speed = 0;
    const step = () => {
        const was = view.x;
        view.update(1 / 60, { fov: 40, aspect }, s.hero, s.foes, s.fight ? LOCK : ROAD_END, s.fight, 0, s.prize, s.reach);
        const now = (view.x - was) * 60;
        s.travelled += Math.abs(view.x - was);
        s.fastest = Math.max(s.fastest, Math.abs(now));
        s.sharpest = Math.max(s.sharpest, Math.abs(now - speed) * 60);
        speed = now;
        s.least = Math.min(s.least, s.inside(s.hero));
    };
    s.wait = (seconds) => {
        for (let i = 0; i < Math.round(seconds * 60); i++) step();
    };
    s.go = (to, pace = 6) => {
        const from = s.hero.x;
        const n = Math.ceil((Math.abs(to - from) / pace) * 60);
        for (let i = 1; i <= n; i++) {
            s.hero = at(from + ((to - from) * i) / n, s.hero.z);
            step();
        }
        s.wait(1.5);
    };
    s.still = () => {
        s.travelled = s.fastest = s.sharpest = 0;
    };
    // Metres between somebody and the edge of the picture: less than nothing is out of it.
    s.inside = (p) => view.half(p) - Math.abs(p.x - view.x);
    view.x = x;
    s.wait(2);
    s.still();
    return s;
}

test('In a fight he moves left and right and the picture stands still', () => {
    const s = scene(LOCK);
    for (const to of [LOCK - 4, LOCK + 4, LOCK - 5, LOCK + 2, LOCK + 5, LOCK - 1]) s.go(to, 8);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m`);
});

test('So it does with people round him who are all in the picture', () => {
    const s = scene(LOCK);
    s.foes = [at(LOCK - 6, 1), at(LOCK + 6.5, -1), at(LOCK + 1, 2)];
    for (const to of [LOCK - 4, LOCK + 4, LOCK]) s.go(to, 8);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m`);
});

test('He can go to either end of the picture, and it stands still', () => {
    for (const [name, aspect] of Object.entries(WINDOWS)) {
        for (const z of ROAD) {
            const s = scene(LOCK, { z, aspect });
            const edge = s.view.edge(s.hero);
            s.reach = { min: LOCK - edge, max: LOCK + edge };
            for (const to of [LOCK - edge, LOCK + edge, LOCK]) {
                s.go(to, 8);
                if (to !== LOCK && aspect >= 1) assert.ok(s.inside(s.hero) > NEAR && s.inside(s.hero) < 1.1, `${name}, z ${z}: ${s.inside(s.hero)} m`);
            }
            assert.ok(s.travelled < 0.01, `${name}, z ${z}: it moved ${s.travelled} m`);
        }
    }
});

test('Past that it goes with him, and he is never out of it, however fast he goes', () => {
    for (const aspect of Object.values(WINDOWS)) {
        for (const pace of [3, 6, 9, 13.5]) {
            const s = scene(LOCK, { aspect });
            for (const to of [LOCK - 25, LOCK + 10]) {
                s.least = Infinity;
                s.go(to, pace);
                assert.ok(s.least > 0.55, `${s.least} m at ${pace} m/s`);
                assert.ok(s.inside(s.hero) < 2.3, `${s.inside(s.hero)} m left at ${pace} m/s`);
            }
        }
    }
});

test('Won at the far end of the picture, the fight is left with the road ahead coming into view', () => {
    const s = scene(LOCK);
    s.go(LOCK + 8.5);
    s.fight = false;
    s.go(LOCK + 13);
    assert.ok(s.inside(s.hero) > 4, `${s.inside(s.hero)}`);
});

test('Up the road it looks ahead of him, and a few steps back do not move it', () => {
    const s = scene(20, { fight: false });
    s.go(30);
    assert.ok(about(s.view.x, 31.8), `${s.view.x}`);
    s.still();
    s.go(27);
    s.go(30);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m`);
    s.go(36);
    assert.ok(about(s.view.x, 37.8), `${s.view.x}`);
});

test('Into a fight it goes as far as the fight is held to', () => {
    const s = scene(LOCK - 12, { fight: false });
    s.go(LOCK - 6.2);
    s.fight = true;
    s.go(LOCK + 4);
    assert.ok(about(s.view.x, LOCK), `${s.view.x}`);
});

test('Once he has turned to fight it lets him be', () => {
    const s = scene(LOCK - 12, { fight: false });
    s.go(LOCK - 6.2);
    s.fight = true;
    s.go(LOCK - 5);
    s.go(LOCK - 6);
    s.still();
    for (const to of [LOCK - 2, LOCK - 8, LOCK - 1]) s.go(to, 8);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m`);
});

test('When the fight is won it comes round to looking ahead by his own steps', () => {
    const s = scene(LOCK);
    s.go(LOCK + 5);
    s.still();
    s.fight = false;
    s.wait(3);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m while he stood`);
    s.go(LOCK + 25, 8);
    assert.ok(about(s.view.x, s.hero.x + 1.8), `${s.view.x - s.hero.x}`);
    assert.ok(s.fastest < 14 && s.sharpest < 60, `${s.fastest} m/s, ${s.sharpest} m/s2`);
});

test('The hero is inside the picture at the far end of a fight, in every window and on every part of the road', () => {
    for (const [name, aspect] of Object.entries(WINDOWS)) {
        for (const z of ROAD) {
            const s = scene(LOCK, { z, aspect });
            s.go(END, 8);
            assert.ok(s.inside(s.hero) > NEAR, `${name}, z ${z}: ${s.inside(s.hero).toFixed(2)} m`);
        }
    }
});

test('Somebody knocked down past the far end is brought into the picture, and it does not go back again after him', () => {
    const s = scene(LOCK);
    s.go(END);
    const foe = at(END + 4, 1);
    assert.ok(s.inside(foe) < 0, 'he starts out of it');
    s.foes = [foe];
    s.wait(1);
    assert.ok(s.inside(foe) > 0.4, `${s.inside(foe)}`);
    s.wait(1);
    s.foes = [];
    s.still();
    s.wait(3);
    assert.ok(s.travelled < 0.05, `it moved ${s.travelled} m`);
});

test('It moves gently when somebody joins the fight out of the picture', () => {
    const s = scene(LOCK);
    s.foes = [at(LOCK - 10.4)];
    s.wait(3);
    assert.ok(s.inside(s.foes[0]) > 0.5, `${s.inside(s.foes[0])}`);
    assert.ok(s.fastest < 6 && s.sharpest < 60, `${s.fastest} m/s, ${s.sharpest} m/s2`);
});

test('Somebody he runs at from the edge of the picture is in it well before he is upon them', () => {
    for (const pace of [5.5, 8, 9]) {
        const s = scene(LOCK);
        const foe = at(LOCK - 24);
        let seen = 0;
        while (!seen && s.hero.x - foe.x > 1) {
            s.hero = at(s.hero.x - pace / 60);
            s.foes = s.hero.x - foe.x < 8 ? [foe] : [];
            s.wait(1 / 60);
            if (s.inside(foe) > 0.3) seen = s.hero.x - foe.x;
        }
        assert.ok(seen > 3.5, `${seen} m at ${pace} m/s`);
        assert.ok(s.sharpest < 70, `${s.sharpest} m/s2`);
    }
});

test('Once it has shown him who he is running at, it does not go on along with him', () => {
    for (const dir of [-1, 1]) {
        const s = scene(LOCK);
        s.hero = at(LOCK);
        s.foes = [at(LOCK + dir * 12)];
        for (let i = 0; i < 20; i++) {
            s.hero = at(s.hero.x + (dir * 9) / 60);
            s.wait(1 / 60);
        }
        const shown = LOCK + dir * (12 - 0.9 * s.view.half(s.foes[0]));
        for (let i = 0; i < 50; i++) {
            s.hero = at(s.hero.x + (dir * 9) / 60);
            s.wait(1 / 60);
        }
        s.wait(2);
        assert.ok(dir * (s.view.x - shown) < 3.8, `${dir * (s.view.x - shown)} m further than it had to`);
    }
});

test('It draws back when the fight is wider than the window, and comes in again after it', () => {
    const s = scene(40, { aspect: 4 / 3 });
    s.foes = [at(32.5, 1), at(47.5, 1)];
    s.wait(4);
    assert.ok(s.view.back.x > 1, `${s.view.back.x}`);
    for (const f of s.foes) assert.ok(s.inside(f) > 0, `${s.inside(f)}`);
    s.foes = [];
    s.wait(8);
    assert.ok(s.view.back.x < 0.02, `${s.view.back.x}`);
});

test('The hero comes first when not everybody fits', () => {
    const s = scene(40, { aspect: 0.5 });
    s.foes = [at(30), at(50), at(49)];
    s.wait(4);
    assert.ok(s.inside(s.hero) > NEAR, `${s.inside(s.hero)}`);
});

test('It moves over to show the wagon they are fighting over, and then stands still again', () => {
    const s = scene(LOCK);
    s.prize = at(LOCK + 10.5, -1.5);
    assert.ok(s.inside(s.prize) < 0, 'it starts out of the picture');
    s.wait(3);
    assert.ok(s.inside(s.prize) > 1.7, `${s.inside(s.prize)}`);
    assert.ok(s.fastest < 6 && s.sharpest < 60, `${s.fastest} m/s, ${s.sharpest} m/s2`);
    s.still();
    for (const to of [LOCK - 1.5, LOCK + 5, LOCK]) s.go(to, 8);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m`);
});

test('It does not go along with a wagon that leaves him behind', () => {
    const s = scene(LOCK);
    for (let x = LOCK + 7; x < LOCK + 30; x += 0.01) {
        s.prize = at(x, -1.5);
        s.wait(1 / 60);
    }
    assert.ok(s.view.x - LOCK < 3.6, `it went ${s.view.x - LOCK} m`);
    s.still();
    for (const to of [LOCK + 1.5, LOCK - 1.5, LOCK]) s.go(to, 8);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m with him`);
});

test('It puts nobody out of the picture for the sake of a wagon', () => {
    const s = scene(LOCK);
    s.foes = [at(LOCK - 7.8)];
    s.prize = at(LOCK + 11, -1.5);
    s.wait(3);
    assert.ok(s.inside(s.foes[0]) > 0.9, `${s.inside(s.foes[0])}`);
    assert.ok(s.travelled < 0.01, `it moved ${s.travelled} m`);
});

test('The hero is in the picture from the first frame after being put down somewhere else', () => {
    for (const x of [12, 90]) {
        const s = scene(40);
        s.hero = at(x);
        s.wait(1 / 60);
        assert.ok(s.inside(s.hero) > 0, `${s.inside(s.hero)}`);
        s.wait(2);
        assert.ok(s.inside(s.hero) > NEAR, `${s.inside(s.hero)}`);
    }
});

test('A frame that takes no time moves nothing', () => {
    const s = scene(40);
    s.foes = [at(33), at(48)];
    s.wait(2);
    const { x } = s.view;
    const back = s.view.back.x;
    s.view.update(0, { fov: 40, aspect: 1390 / 735 }, s.hero, s.foes, LOCK, true);
    assert.ok(Math.abs(s.view.x - x) < 1e-9);
    assert.ok(Math.abs(s.view.back.x - back) < 1e-9);
});
