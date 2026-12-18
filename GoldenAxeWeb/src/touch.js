/**
 * The game in the hands: a stick for the left thumb and a cross of buttons for the right.
 *
 * Attack is in the middle of the cross, and Jump, Block and Grace are at its ends. The fourth end, Fight, splits: the
 * other three make way for the rest of the moves, in a ring round Attack. Tap Fight and then a move, or put the
 * thumb on Fight and flick it towards the move. Nothing else of the screen is covered by it.
 *
 * Every other button is one of the game's keys, pressed and let go through the same door as the keyboard's (Game.onKeyDown),
 * so the moves, the chains and the practice know no difference. Only the stick adds something: it points anywhere,
 * where four arrows have eight ways. Made only where it is wanted (see platform.js).
 */

const REACH = 50;              // px the stick goes before it is all the way out
const DEAD = 11;               // px the thumb may move before it counts
const RUN = 84;                // px: pulled out past the ring, he runs...
const WALK = 68;               // ...until it comes back to here. Not at the ring itself: a blow out of a run is a dive
const LIFT = 0.07;             // of the screen's height the picture is raised by while there are buttons over its foot
const ROOM = 16 / 9;           // the shape of the picture that is kept clear of the buttons, on a screen wide enough...
const COVER = [0.08, 0.22];    // ...and the least and the most of the screen's width they are given for it
const MIDDLE = 116;            // where the middle of the cross is, in px from the right and the bottom
const ARM = 76;                // px from there to the middle of every button round it
const FLICK = 34;              // px from the middle of Fight at which the thumb means one of its moves...
const STIR = 14;               // ...if it has come at least this far since it was put down
const ASTRAY = 24;             // degrees a flick may be off
const OPEN = 4000;             // ms the moves wait to be used...
const AGAIN = 800;             // ...and stay after one has been, for the next tap of the same
const SHOWN = 1300;            // ms David has them out, where he shows one in the practice
const SPARED = 400;            // ms after they went by themselves in which Grace, where one of them was, is not thrown away

/**
 * `way`: where it is round Attack (0 is right of it, 90 above). `r`: half as wide as it is.
 * The moves and Fight are the seven corners of one ring, and seen from Fight each lies the same turn further on:
 * so a flick needs to be right only in its direction.
 */
const BUTTONS = [
    { id: 'attack', code: 'KeyA', name: 'Attack', r: 38 },
    { id: 'jump', code: 'KeyS', name: 'Jump', way: 90, r: 28, arm: true },
    { id: 'block', code: 'KeyC', name: 'Block', way: 0, r: 28, arm: true },
    { id: 'grace', code: 'KeyD', name: 'Grace', way: 180, r: 28, arm: true },
    ...[['dash', 'KeyX', 'Dash'], ['kick', 'KeyE', 'Kick'], ['knee', 'KeyW', 'Knee'], ['cut', 'KeyR', 'Cut'], ['sweep', 'KeyF', 'Sweep'], ['bow', 'KeyB', 'Bow']]
        .map(([id, code, name], i) => ({ id, code, name, way: 270 - ((i + 1) * 360) / 7, r: 28, move: true })),
];
const FIGHT = { id: 'fight', name: 'Fight', way: 270, r: 28 };

/** What the list of controls in the pause says here. */
const HOW = [
    ['Left thumb', 'Move. Put it down anywhere on the left and slide. Slide it well past the ring to run'],
    ['Attack', 'Four taps chain into a whirlwind, and now and then a knee or a backhand goes in by itself'],
    ['Fight', 'Opens the moves: Dash, Kick, Knee, Cut, Sweep and, for Ruth and Jael, Bow. Tap one, or put your thumb on Fight and flick towards it'],
    ['Knee', 'Body to body; winds a foe where it stands and breaks a guard'],
    ['Cut', 'A backhand: wide, and comes round to whoever is close behind you'],
    ['Attack, then Knee or Cut', 'Works a knee or a backhand into the chain; the slashes carry on after it'],
    ['Kick', 'Shoves a foe back and breaks a guard'],
    ['Run, then Attack or Kick', 'Diving thrust: weapon first, floors everyone in its path'],
    ['Sweep', 'Hits all around, knocks down'],
    ['Jump', 'Attack in the air to dive'],
    ['Block', 'Hold it to stop blows from the front. Raise it just in time to parry'],
    ['Dash', 'Through danger, the way the stick points'],
    ['Grace', 'Lit when there is some to spend. Throws every enemy in sight to the ground; it also makes a wagon’s horse shy'],
    ['Slave wagon', 'Strike the lock on its door until it breaks. Nothing reaches the lock while a guard stands at the door. Knock him down or drive him off, and strike before the next one comes. Any blow floors you while you strike the lock, so turn and meet whoever comes'],
    ['Seized by a guard', 'Tap quickly, anywhere on the right, to break free and throw him down. Strike him as he comes, or dash, and he never gets hold of you'],
    ['Jump, then Attack at the driver', 'Knocks him off the bench. The wagon stands still until another man climbs up'],
    ['Bow', 'Ruth and Jael only. Puts the bow away to keep arrows and fight with the sword; again to take it up'],
];

/** The practice's own words, where they speak of keys. */
const LESSONS = {
    Move: 'Slide your left thumb. Slide it further to run',
    Attack: 'Keep tapping: the blows run on into each other',
    Kick: 'Tap Fight, then Kick. It breaks a raised guard',
    Sweep: 'Tap Fight, then Sweep. It strikes everyone around you',
    Jump: 'Tap Attack in the air to strike from above',
    Dash: 'Tap Fight, then Dash. Out of the way of any blow',
};

const ARROWS = [['ArrowLeft', (x) => x < -0.38], ['ArrowRight', (x) => x > 0.38], ['ArrowUp', (x, z) => z < -0.38], ['ArrowDown', (x, z) => z > 0.38]];
const { abs, atan2, cos, hypot, max, min, PI, round, sin } = Math;

const make = (cls, parent, text = '') => {
    const el = document.createElement('div');
    el.className = cls;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
};

export class TouchPad {
    /** @param {object} game */
    constructor(game) {
        this.g = game;
        this.shown = null;
        this.room = 0;
        this.thumb = null;            // the pointer on the stick
        this.from = { x: 0, y: 0 };
        this.running = false;
        this.open = false;            // are Fight's moves out?
        this.openUntil = 0;
        this.graceFrom = 0;
        document.documentElement.classList.add('touch');

        const root = this.el = make('pad hidden', document.body);
        const left = make('pad-left', root);
        const right = this.right = make('pad-right', root);
        this.stick = make('pad-stick', left);
        this.knob = make('pad-knob', this.stick);
        this.buttons = BUTTONS.map((b) => this.button(b, right));
        this.moves = this.buttons.filter((b) => b.move);
        this.fight = this.place(FIGHT, right);
        this.bindFight(this.fight);
        this.bindStick(left);
        // A guard has hold of him: any tap on the right is a struggle.
        right.addEventListener('pointerdown', (e) => { if (e.target === right && game.grapple.on) this.tap('KeyA'); });
        for (const el of [left, right]) el.addEventListener('contextmenu', (e) => e.preventDefault());

        this.words();
        this.browser();
    }

    // ---- Keys -------------------------------------------------------------
    press(code) {
        this.g.onKeyDown({ code, repeat: false, target: null, preventDefault() {} });
    }

    lift(code) {
        this.g.onKeyUp({ code });
    }

    tap(code) {
        this.press(code);
        this.lift(code);
    }

    /**
     * The phone's own Back button, asked by the Android app (MainActivity.java): it does what Escape does.
     * @returns {boolean} false where that is nothing, and the app is to be put away
     */
    back() {
        const { g } = this;
        if (!g.paused && !g.prologue.active && g.mode !== 'PLAYING' && g.mode !== 'FINALE') return false;
        this.tap('Escape');
        return true;
    }

    // ---- The cross ----------------------------------------------------------
    place({ id, name, way, r, arm, move }, parent) {
        const el = make(`pad-btn pad-${id}${arm ? ' pad-arm' : ''}${move ? ' pad-move' : ''}`, parent, name);
        const far = way === undefined ? 0 : ARM;
        const a = ((way || 0) * PI) / 180;
        const x = far * cos(a), y = far * sin(a);
        // `--dx` and `--dy` lead back to Fight, which is where the moves come out of.
        el.style.cssText = `--r:${r}px; --dx:${round(-x)}px; --dy:${round(ARM + y)}px; right:calc(${round(MIDDLE - x - r)}px + var(--safe-r)); bottom:calc(${round(MIDDLE + y - r)}px + var(--safe-b));`;
        return el;
    }

    button(b, parent) {
        const { g } = this;
        const el = this.place(b, parent);
        let held = null, key = '';
        el.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (held !== null || (b.id === 'grace' && performance.now() < this.graceFrom)) return;
            held = e.pointerId;
            el.setPointerCapture(e.pointerId);
            // In a guard's arms every one of them is a struggle (but Grace, which is out of them at once).
            key = g.grapple.on && b.id !== 'grace' ? 'KeyA' : b.code;
            this.press(key);
            if (b.move) this.openUntil = performance.now() + AGAIN;
        });
        const up = (e) => {
            if (e.pointerId !== held) return;
            held = null;
            this.lift(key);
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
        el.addEventListener('lostpointercapture', up);
        return { ...b, el, down: false, until: 0 };
    }

    /** Fight: a tap brings the moves out, or puts them away again; a flick does the one it points at. */
    bindFight(el) {
        let held = null, was = false, from = null, aim = null;
        const point = (b) => {
            if (b === aim) return;
            if (aim) aim.el.classList.remove('aim');
            aim = b;
            if (aim) aim.el.classList.add('aim');
        };
        el.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (held !== null) return;
            if (this.g.grapple.on) {
                this.tap('KeyA');
                return;
            }
            held = e.pointerId;
            el.setPointerCapture(e.pointerId);
            was = this.open;
            from = { x: e.clientX, y: e.clientY };
            el.classList.add('down');
            this.split(true);
        });
        el.addEventListener('pointermove', (e) => {
            if (e.pointerId !== held) return;
            this.split(true);
            point(hypot(e.clientX - from.x, e.clientY - from.y) < STIR ? null : this.meant(e.clientX, e.clientY));
        });
        const up = (e) => {
            if (e.pointerId !== held) return;
            held = null;
            el.classList.remove('down');
            const b = e.type === 'pointerup' ? aim : null;
            point(null);
            if (b) this.tap(b.code);
            if (b || was || e.type !== 'pointerup') this.split(false);
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
        el.addEventListener('lostpointercapture', up);
    }

    /** Which move a thumb that came from Fight is on, or on its way to. */
    meant(px, py) {
        const box = this.fight.getBoundingClientRect();
        const x = px - (box.left + box.right) / 2, y = (box.top + box.bottom) / 2 - py;
        if (hypot(x, y) < FLICK) return null;
        const way = (atan2(y, x) * 180) / PI;
        let best = null, least = ASTRAY;
        for (const b of this.moves) {
            if (b.hidden) continue;
            const a = (b.way * PI) / 180;
            const bx = ARM * cos(a), by = ARM * (1 + sin(a));
            if (hypot(x - bx, y - by) <= b.r) return b;
            const off = abs(((way - (atan2(by, bx) * 180) / PI + 540) % 360) - 180);
            if (off < least) [best, least] = [b, off];
        }
        return best;
    }

    /** Bring Fight's moves out, or put them away and the ends of the cross back. */
    split(open) {
        this.openUntil = performance.now() + OPEN;
        if (open === this.open) return;
        this.open = open;
        this.right.classList.toggle('open', open);
        this.fight.textContent = open ? 'Back' : FIGHT.name;
    }

    // ---- The stick ---------------------------------------------------------
    bindStick(zone) {
        zone.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (this.thumb !== null) return;
            this.thumb = e.pointerId;
            zone.setPointerCapture(e.pointerId);
            // It comes to where the thumb is, but stays whole on the screen.
            const box = zone.getBoundingClientRect();
            this.from.x = Math.max(box.left + REACH + 14, e.clientX);
            this.from.y = min(box.bottom - REACH - 14, e.clientY);
            this.stick.classList.add('held');
            this.stick.style.left = `${this.from.x - box.left}px`;
            this.stick.style.top = `${this.from.y - box.top}px`;
            this.point(e.clientX, e.clientY);
        });
        zone.addEventListener('pointermove', (e) => { if (e.pointerId === this.thumb) this.point(e.clientX, e.clientY); });
        const up = (e) => { if (e.pointerId === this.thumb) this.letGo(); };
        zone.addEventListener('pointerup', up);
        zone.addEventListener('pointercancel', up);
        zone.addEventListener('lostpointercapture', up);
    }

    point(px, py) {
        const dx = px - this.from.x, dy = py - this.from.y;
        const far = hypot(dx, dy);
        const out = min(1, far / REACH) / (far || 1);
        this.knob.style.transform = `translate(${round(dx * out * REACH)}px, ${round(dy * out * REACH)}px)`;
        if (far < DEAD) {
            this.steer(0, 0, false);
            return;
        }
        this.running = far > (this.running ? WALK : RUN);
        this.steer(dx / far, dy / far, this.running);
    }

    /** Where to: `x` to the right and `z` towards us, the two of length one together; or nowhere. */
    steer(x, z, run) {
        const { g } = this;
        for (const [code, on] of ARROWS) {
            if (on(x, z)) { if (!g.keys.has(code)) this.press(code); } else if (g.keys.has(code)) this.lift(code);
        }
        g.stick = x || z ? { x, z } : null;
        g.isSprinting = run;
        this.stick.classList.toggle('run', run);
    }

    letGo() {
        this.thumb = null;
        this.running = false;
        this.steer(0, 0, false);
        this.stick.classList.remove('held');
        this.stick.style.left = this.stick.style.top = this.knob.style.transform = '';
    }

    // ---- Every frame ---------------------------------------------------------
    update() {
        const { g } = this;
        this.makeRoom(g.mode === 'PLAYING' || g.mode === 'DIALOG' ? 1 : 0);
        const on = g.mode === 'PLAYING' && !g.paused && Boolean(g.player);
        if (on !== this.shown) {
            this.shown = on;
            this.el.classList.toggle('hidden', !on);
            if (!on) {
                if (this.thumb !== null) this.letGo();
                g.stick = null;
                this.split(false);
            }
        }
        if (!on) return;
        const now = performance.now();
        for (const b of this.buttons) {
            if (g.keys.has(b.code)) {
                b.until = now + 130;         // long enough to be seen
                // Not by the thumb: in the practice David shows a move himself, and where it is.
                if (b.move && !this.open && this.taught) {
                    this.split(true);
                    this.openUntil = now + SHOWN;
                }
            }
            const down = now < b.until;
            if (down !== b.down) {
                b.down = down;
                b.el.classList.toggle('down', down);
            }
        }
        if (this.open && (now > this.openUntil || g.grapple.on)) {
            this.split(false);
            this.graceFrom = now + SPARED;
        }
        const p = g.player;
        this.set('grace', 'ready', g.artLevel() > 0 && g.artCooldown <= 0);
        this.set('bow', 'hidden', !(p.isArcherHero && Number.isFinite(p.arrows)));
        this.set('bow', 'away', Boolean(p.bowStowed));
        // In the practice David moves by himself at times: the stick shows where to.
        if (this.thumb === null) {
            const x = (g.keys.has('ArrowRight') ? 1 : 0) - (g.keys.has('ArrowLeft') ? 1 : 0);
            const z = (g.keys.has('ArrowDown') ? 1 : 0) - (g.keys.has('ArrowUp') ? 1 : 0);
            const to = x || z ? `translate(${x * REACH * 0.8}px, ${z * REACH * 0.8}px)` : '';
            if (this.knobAt !== to) this.knob.style.transform = this.knobAt = to;
        } else this.knobAt = null;
    }

    set(id, cls, on) {
        const b = this.buttons.find((x) => x.id === id);
        if (b[cls] === on) return;
        b[cls] = on;
        b.el.classList.toggle(cls, on);
    }

    /**
     * The right thumb covers a corner of the screen. A phone is wider than the picture has to be, so the fight is
     * held in what is left beside the buttons, and shown a little higher up. `to`: 1 while there is a fight, or 0.
     */
    makeRoom(to) {
        const { camera, view } = this.g;
        const cover = max(COVER[0], min(COVER[1], 1 - ROOM / camera.aspect));
        view.cover = cover;
        if (this.room === to && this.aspect === camera.aspect) return;
        this.aspect = camera.aspect;
        this.room += (to - this.room) * 0.08;
        if (abs(to - this.room) < 0.004) this.room = to;
        if (this.room) camera.setViewOffset(camera.aspect, 1, this.room * cover * camera.aspect * 0.5, this.room * LIFT, camera.aspect, 1);
        else camera.clearViewOffset();
    }

    // ---- The practice --------------------------------------------------------
    /** Light up what is being taught. @param {string[]} codes none of them: the lesson is done */
    teach(codes) {
        for (const b of this.buttons) b.el.classList.toggle('taught', codes.includes(b.code));
        this.taught = this.moves.some((b) => codes.includes(b.code));
        this.fight.classList.toggle('taught', this.taught);
        if (codes.length && !this.taught) this.split(false);
        this.stick.classList.toggle('taught', codes.includes('ArrowRight'));
    }

    /** @returns {string} what is to be read under a lesson's name */
    note({ name, note }) {
        return LESSONS[name] || note;
    }

    // ---- Words and the browser -------------------------------------------------
    words() {
        const list = document.querySelector('.controls .keys');
        if (list) {
            list.textContent = '';
            for (const [what, how] of HOW) {
                const row = document.createElement('div');
                for (const [tag, text] of [['dt', what], ['dd', how]]) row.appendChild(document.createElement(tag)).textContent = text;
                list.appendChild(row);
            }
        }
        const gate = document.querySelector('.prologue-press');
        if (gate) gate.textContent = 'Tap to begin';
        const grip = document.querySelector('.grip-text');
        if (grip) grip.textContent = 'Tap quickly to break free';
        make('pad-turn', document.body, 'Turn your phone on its side to play');
    }

    browser() {
        const { g } = this;
        // A browser on a phone takes a finger lifted, not one put down, for leave to play sounds and fill the screen.
        window.addEventListener('pointerup', () => {
            g.sound.ensureContext();
            const page = document.documentElement;
            if (window.Capacitor || document.fullscreenElement || !page.requestFullscreen || this.asked) return;
            this.asked = true;                    // once: whoever leaves it again has a reason
            page.requestFullscreen({ navigationUI: 'hide' }).then(() => window.screen.orientation?.lock?.('landscape')).catch(() => {});
        }, { capture: true });
        // Put away, the game is silent, and goes on where it was.
        document.addEventListener('visibilitychange', () => {
            const { ctx } = g.sound;
            if (!ctx) return;
            if (document.hidden) ctx.suspend().catch(() => {});
            else ctx.resume().catch(() => {});
        });
    }
}
