import { HEROES, VALOR_MAX } from './stages.js';

/**
 * The practice at the end of the opening: the keys, one at a time, among the ruins of Ziklag.
 *
 * It is the real game. David is the player, the men of the Horde are real ones, and every blow, block and kick
 * goes through the same code as in a chapter. Only their minds are taken over (see `think`): each does what the
 * step on the screen needs somebody to do, and none of them can die before the last one.
 *
 * A step is over as soon as it has been done, or fairly tried a few times. Nobody is kept waiting: to a player who
 * does nothing David shows the move himself, with the same keys going down on the screen, and it goes on; and for
 * somebody who is busy with other things it goes on as well, after a while.
 */

const $ = (id) => document.getElementById(id);
const { abs, hypot, max, min } = Math;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const DAVID = Math.max(0, HEROES.findIndex((h) => h.id === 'kael'));
const ARROWS = [['ArrowUp', '↑'], ['ArrowLeft', '←'], ['ArrowDown', '↓'], ['ArrowRight', '→']];
/** The keys a player may use here. The rest of the game's keys have no meaning yet. */
const PLAY = /^(Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Space|Key[AJEOWYRHSKFUDLXIC])$/;
const EDGE = 8.4;                  // half the width of the square
const PATIENCE = 6.5;              // seconds with no key pressed before David shows a player who has been playing
const PATIENCE_WATCHING = 1.15;    // ...and one who is only watching
const FIRST_PATIENCE = 3.4;        // the very first time
const LONGEST = 15;                // seconds a step stays up for somebody who is busy with other things
const STRIKES = ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'WHIRLWIND', 'KNEE', 'BACKHAND'];

/**
 * What is taught, in order. `keys` are the caps shown: [the codes it stands for, what is written on it].
 * `begin` sets the men to their parts, `done` says whether the move has been made, and `show` is David making it:
 * a generator of key presses and the seconds between them.
 */
const STEPS = [
    {
        name: 'Move', note: 'Tap an arrow twice to run', arrows: true,
        done: (L) => L.walked > 1.6,
        *show(L) {
            L.press('ArrowRight');
            yield 1.15;
            L.lift('ArrowRight');
            yield 0.2;
        },
    },
    {
        name: 'Attack', note: 'Keep pressing: the blows run on into each other', keys: [[['KeyA', 'KeyJ'], 'A']],
        begin: (L) => L.men[0].set('stand', { gap: 1.9, quick: true }),
        done: (L) => L.hits >= 3 || L.times('ATTACK_1', 'ATTACK_2', 'ATTACK_3') >= 7,
        *show(L) {
            yield* L.near(0, 2.3);
            for (const pause of [0.34, 0.42, 0.7]) {
                yield* L.tap('KeyA');
                yield pause;
            }
        },
    },
    {
        name: 'Hold to block', note: 'It stops whatever comes from the front', keys: [[['KeyC', 'ShiftLeft', 'ShiftRight'], 'C']],
        begin: (L) => {
            L.men[0].set('away', { gap: 4.6 });
            L.men[1].set('strike', { gap: 1.7, quick: true });
        },
        done: (L) => L.blocked || L.guarded > 2.4,
        *show(L) {
            for (let t = 0; t < 4 && L.men[1].e.state !== 'WINDUP'; t += 0.05) yield 0.05;
            yield 0.2;
            L.press('KeyC');
            for (let t = 0; t < 1.6 && !L.blocked; t += 0.05) yield 0.05;
            yield 0.45;
            L.lift('KeyC');
        },
    },
    {
        name: 'Kick', note: 'It breaks a raised guard', keys: [[['KeyE', 'KeyO'], 'E']],
        begin: (L) => L.men[1].set('guard', { gap: 1.55, quick: true }),
        done: (L) => L.broken || L.times('KICK') >= 3,
        *show(L) {
            yield* L.near(1, 1.9);
            for (let t = 0; t < 2 && L.men[1].e.state !== 'GUARD'; t += 0.05) yield 0.05;
            yield 0.35;
            yield* L.tap('KeyE');
            yield 0.6;
        },
    },
    {
        name: 'Sweep', note: 'It strikes everyone around you', keys: [[['KeyF', 'KeyU'], 'F']],
        begin: (L) => {
            L.men[0].set('ring', { side: 1, gap: 1.7, lane: 0.75, quick: true });
            L.men[1].set('ring', { side: 1, gap: 1.8, lane: -0.8, quick: true });
            L.men[2].set('ring', { side: -1, gap: 1.75, lane: 0.1, quick: true });
        },
        done: (L) => L.swept || L.times('SPIN') >= 2,
        *show(L) {
            for (let t = 0; t < 3 && L.men.filter((m) => m.away() < 2.5).length < 3; t += 0.05) yield 0.05;
            yield 0.15;
            yield* L.tap('KeyF');
            yield 0.8;
        },
    },
    {
        name: 'Jump', note: 'Press A in the air to strike from above', keys: [[['KeyS', 'KeyK'], 'S'], 'or', [['Space'], 'Space']],
        begin: (L) => {
            L.men[0].set('stand', { side: 1, gap: 2.2 });
            L.men[1].set('away', { side: 1, gap: 4.4 });
            L.men[2].set('away', { side: -1, gap: 4.2 });
        },
        done: (L) => L.landed,
        *show(L) {
            yield* L.tap('KeyS');
            yield 0.24;
            yield* L.tap('KeyA');
            yield 0.9;
        },
    },
    {
        name: 'Dash', note: 'Out of the way of any blow', keys: [[['KeyX', 'KeyI'], 'X']],
        begin: (L) => L.men[0].set('strike', { gap: 1.7, slow: true }),
        done: (L) => L.dashed,
        *show(L) {
            const way = L.g.player.pos.x > 0 ? 'ArrowLeft' : 'ArrowRight';
            for (let t = 0; t < 1.6 && L.men[0].e.state !== 'WINDUP'; t += 0.05) yield 0.05;
            L.press(way);
            yield 0.05;
            yield* L.tap('KeyX');
            yield 0.3;
            L.lift(way);
            yield 0.4;
        },
    },
    {
        name: 'Call on Grace', note: 'It throws down every enemy in sight. Fighting fills it', keys: [[['KeyD', 'KeyL'], 'D']],
        begin: (L) => {
            L.g.valor = 0;
            L.g.addValor(VALOR_MAX);
            L.last = true;
            for (const [m, side, gap, lane] of [[0, 1, 2.3, 0.7], [1, 1, 3.4, -1], [2, -1, 2.4, -0.5], [3, -1, 3.4, 1]]) L.men[m].set('ring', { side, gap, lane, quick: true });
        },
        done: (L) => L.cast && !L.g.artStrikes.length && L.g.magicFreezeTimer <= 0,
        *show(L) {
            for (let t = 0; t < 2.2 && L.men.filter((m) => m.away() < 4).length < 4; t += 0.05) yield 0.05;
            yield 0.1;
            yield* L.tap('KeyD');
            yield 2.4;
        },
    },
];

// ---------------------------------------------------------------------------
/** One of the Horde, doing as he is told. */
class Man {
    constructor(lesson, e) {
        this.lesson = lesson;
        this.e = e;
        this.part = 'search';        // search | stand | strike | guard | ring | away
        this.side = e.pos.x < 0 ? -1 : 1;
        this.gap = 2;
        this.lane = 0;
        this.rest = 0;
    }

    /** Give him his part. He stays on the side of David he is on, unless he is told. */
    set(part, { side = 0, gap = 2, lane = 0, quick = false, slow = false } = {}) {
        const { player } = this.lesson.g;
        this.part = part;
        this.side = side || (this.e.pos.x < player.pos.x ? -1 : 1);
        Object.assign(this, { gap, lane, quick, slow, rest: slow ? 0.7 : 0.25 });
    }

    /** How far from David he is. */
    away() {
        const { pos } = this.lesson.g.player;
        return this.e.isActiveCombatant() ? hypot(this.e.pos.x - pos.x, this.e.pos.z - pos.z) : Infinity;
    }

    think(dt, director) {
        const { e, lesson } = this;
        const { g } = lesson;
        const p = g.player;
        if (!e.isAlive()) return;
        if (e.state === 'GUARD') {
            // Behind his raised weapon until it is kicked aside.
            if (this.part === 'guard') e.stateTimer = max(e.stateTimer, 0.3);
            e.facingRight = p.pos.x >= e.pos.x;
            director.halt(e, dt);
            return;
        }
        if (e.isBusy()) return;
        if (g.magicFreezeTimer > 0 || this.part === 'search') {
            director.halt(e, dt);
            if (e.state !== 'IDLE') {
                e.state = 'IDLE';
                e.playAnim('Idle', true, 1, 0.16);
            }
            return;
        }
        // Where there is no room for him on his side, he takes the other.
        let x = p.pos.x + this.side * this.gap;
        if (abs(x) > EDGE && this.part !== 'ring') {
            this.side *= -1;
            x = p.pos.x + this.side * this.gap;
        }
        if (this.part === 'strike' || this.part === 'guard') {
            // He comes to be met from the front.
            this.side = p.facingRight ? 1 : -1;
            x = p.pos.x + this.side * this.gap;
        }
        const far = abs(e.pos.x - x) > 2.4 || (e.pos.x - p.pos.x) * this.side < 0;
        const speed = this.part === 'away' ? e.speed * 0.9 : far && this.quick ? e.runSpeed : e.speed * 1.15;
        // Somebody on the wrong side of David goes round him, not through him.
        const round = (e.pos.x - p.pos.x) * this.side < 0 && abs(e.pos.z - p.pos.z) < 1.1 ? (p.pos.z > 0 ? -1.5 : 1.5) : this.lane;
        const dist = director.steer(e, x, clamp(p.pos.z + round, -2.9, 2.9), speed, dt, p.pos.x);
        if (this.rest > 0) this.rest -= dt;
        const there = dist < 0.4 && abs(e.pos.z - p.pos.z) < 0.75 && abs(e.pos.x - p.pos.x) < 2;
        if (!there) return;
        e.facingRight = p.pos.x >= e.pos.x;
        if (this.part === 'guard') e.enemyGuard(0.6);
        else if (this.part === 'strike' && (this.rest <= 0 || (p.isBlocking && this.rest < 1.3))) {
            e.enemyWindup({ windup: this.slow ? 0.9 : 0.62, heavy: false, combo: 1 });
            this.rest = 2.1;
        }
    }
}

// ---------------------------------------------------------------------------
export class Lesson {
    /** @param {object} film the Prologue it belongs to */
    constructor(film) {
        this.film = film;
        this.g = film.game;
        this.on = false;
        this.el = {
            root: $('lesson'), card: $('lesson-card'), keys: $('lesson-keys'), name: $('lesson-name'), note: $('lesson-note'),
            pips: $('lesson-pips'), told: $('lesson-told'), hud: $('hud'),
        };
        this.men = [];
        this.caps = [];
        this.held = new Set();       // keys David is pressing himself
    }

    /** Set David and the men down in the ruins, ready to be played. */
    async begin() {
        const { g, film, el } = this;
        if (!el.root) return film.finish();
        this.on = true;
        this.kept = { heroIdx: g.heroIdx, hud: !el.hud.classList.contains('hidden') };
        const token = g.loadSeq;
        const gone = () => token !== g.loadSeq || !this.on;
        g.resetCampaignStats();
        g.heroIdx = DAVID;

        const p = await g.buildHeroFighter(HEROES[DAVID]);
        if (gone()) return undefined;
        p.lives = 0;
        p.setPosition(-2.2, 0, 0.3);
        p.setFacingInstant(true);
        g.playGroup.add(p.root);
        g.player = p;
        g.prevPlayerState = 'IDLE';
        Object.assign(g, {
            stageMinX: -EDGE, stageMaxX: EDGE, waveLockX: 0, waveIdx: 0,
            // A fight that is on, and whose next men are always just about to come: so it is never won.
            waveActive: true, spawningWave: true, spawningReinforcements: false, pendingReinforcements: [],
            stageTime: 0, camLift: 0, lastSafe: { x: p.pos.x, z: p.pos.z }, runnersLeft: 0, isSprinting: false,
        });
        g.keys.clear();
        g.view.reset();
        g.camX = 0;

        // Four of the Horde, still going through what is left.
        this.men = [];
        for (const [x, z, right] of [[3.7, -0.5, true], [6.6, -2.3, true], [-6.9, -2.3, false], [8.0, 1.6, true]]) {
            const e = await g.createEnemy('raider', x, z, 1);
            if (gone()) return undefined;
            e.attackTempo = 1;
            e.canGuard = 0;
            e.setFacingInstant(right);
            g.playGroup.add(e.root);
            g.enlistEnemy(e);
            this.men.push(new Man(this, e));
        }
        g.director.reset();
        g.director.think = (e, dt) => {
            const man = this.men.find((m) => m.e === e);
            if (man) man.think(dt, g.director);
        };

        // The picture of a fight, not of a film.
        Object.assign(g.pipeline.look, { dofFocus: 17, dofRange: 48, dofAmount: 0.5 });
        g.camera.fov = 40;
        g.camera.updateProjectionMatrix();
        el.hud.classList.add('practising');
        g.hud.setHero(HEROES[DAVID]);
        g.hud.setLives(0, 0);
        g.hud.setArrows(null, 0);
        g.syncHud();
        g.updateCamera(0);
        await g.pipeline.warmUp(g.scene, g.camera);
        if (gone()) return undefined;

        el.pips.textContent = '';
        for (let i = 0; i < STEPS.length; i++) el.pips.appendChild(document.createElement('i'));
        el.card.classList.remove('shown', 'done');
        this.say('picking');
        this.at = -1;
        this.step = null;
        this.played = false;         // has the player pressed anything yet?
        this.pause = 3.4;            // until the first step
        this.idle = 0;
        this.demo = null;
        this.ending = 0;
        this.last = false;
        g.mode = 'PLAYING';
        g.hud.showHud(true);
        g.sound.startBgm('vigil');
        g.sound.setAmbience('fire');
        return undefined;
    }

    /** Nothing of it left behind: the game's own fights and the title screen find everything as it was. */
    dispose() {
        if (!this.on) return;
        this.on = false;
        const { g, el } = this;
        delete g.director.think;
        if (g.touch) g.touch.teach([]);
        g.heroIdx = this.kept.heroIdx;
        g.waveActive = g.spawningWave = false;
        g.keys.clear();
        g.isSprinting = false;
        g.resetCampaignStats();
        g.hud.showHud(this.kept.hud);
        el.hud.classList.remove('practising');
        el.card.classList.remove('shown', 'done');
        el.told.classList.remove('shown', 'last');
        this.men = [];
        this.held.clear();
        this.demo = null;
    }

    // ---- Keys ------------------------------------------------------------
    /** @returns {boolean} whether the key is to go no further */
    onKey(e) {
        if (!PLAY.test(e.code)) return true;
        if (e.demo) return false;
        if (!e.repeat) {
            this.played = true;
            this.idle = 0;
            this.stopShowing();
        }
        return false;
    }

    /** David does it himself: the key goes through the same door as the player's. */
    press(code) {
        this.held.add(code);
        this.g.onKeyDown({ code, demo: true, repeat: false, target: null, preventDefault() {} });
    }

    lift(code) {
        this.held.delete(code);
        this.g.onKeyUp({ code });
    }

    *tap(code) {
        this.press(code);
        yield 0.13;
        this.lift(code);
    }

    /** Go up to one of them, if he has not come near by himself. */
    *near(i, gap) {
        for (let t = 0; t < 3; t += 0.05) {
            const { e } = this.men[i];
            const p = this.g.player;
            const dx = e.pos.x - p.pos.x;
            const way = dx > 0 ? 'ArrowRight' : 'ArrowLeft';
            const other = dx > 0 ? 'ArrowLeft' : 'ArrowRight';
            if (this.held.has(other)) this.lift(other);
            const turned = (dx > 0) === p.facingRight;
            if (turned && abs(dx) <= gap && abs(e.pos.z - p.pos.z) < 0.9 && e.isHittable()) break;
            // He is on his way; only turn to him, or walk if he stays away.
            if (!turned || t > 1) {
                if (!this.held.has(way)) this.press(way);
            } else if (this.held.has(way)) this.lift(way);
            yield 0.05;
        }
        for (const code of ['ArrowLeft', 'ArrowRight']) if (this.held.has(code)) this.lift(code);
    }

    stopShowing() {
        this.demo = null;
        for (const code of [...this.held]) this.lift(code);
    }

    // ---- The card ----------------------------------------------------------
    /** The narrator has a word to say (see TOLD in prologueWords.js); without one, the last is taken away. */
    say(name, last = false) {
        const { told } = this.el;
        told.classList.toggle('last', last);
        if (name) told.textContent = this.film.narrate(name);
        told.classList.toggle('shown', Boolean(name));
    }

    /** Put the next step on the screen. */
    next() {
        const { el, g } = this;
        this.at++;
        this.step = STEPS[this.at];
        this.say(null);
        if (!this.at) g.sound.startBgm('wilderness');       // now the drums
        Object.assign(this, { walked: 0, hits: 0, blocked: false, broken: false, swept: false, landed: false, dashed: false, cast: false, air: false, spinning: false, guarding: false, guarded: 0, moves: {}, doing: '', time: 0, idle: 0, shown: 0 });
        this.stopShowing();
        this.parries = g.parries;
        this.from = g.player.pos.clone();
        for (const m of this.men) m.hp = m.e.hp;
        const { step } = this;
        el.keys.textContent = '';
        el.keys.className = `lesson-keys${step.arrows ? ' arrows' : ''}`;
        this.caps = [];
        for (const key of step.arrows ? ARROWS.map(([code, face]) => [[code], face]) : step.keys) {
            const isKey = Array.isArray(key);
            const cap = document.createElement(isKey ? 'kbd' : 'span');
            cap.textContent = isKey ? key[1] : key;
            if (isKey) {
                cap.className = key[1].length > 1 ? 'cap wide' : 'cap';
                this.caps.push({ el: cap, codes: key[0], down: false, until: 0 });
            }
            el.keys.appendChild(cap);
        }
        el.name.textContent = step.name;
        el.note.textContent = g.touch ? g.touch.note(step) : step.note;
        if (g.touch) g.touch.teach(step.arrows ? ['ArrowRight'] : step.keys.flatMap((k) => (Array.isArray(k) ? k[0] : [])));
        el.card.classList.remove('done', 'shown');
        void el.card.offsetWidth;                // the card comes in afresh
        el.card.classList.add('shown');
        [...el.pips.children].forEach((pip, i) => { if (i === this.at) pip.className = 'now'; });
        if (step.begin) step.begin(this);
    }

    /** The caps on the screen go down with the keys. */
    showKeys() {
        const now = performance.now();
        for (const c of this.caps) {
            if (c.codes.some((code) => this.g.keys.has(code))) c.until = now + 130;     // long enough to be seen
            const down = now < c.until;
            if (down === c.down) continue;
            c.down = down;
            c.el.classList.toggle('down', down);
        }
    }

    // ---- Every frame -----------------------------------------------------------
    /** After the fight itself has been moved on by `dt`. */
    update(dt) {
        if (!this.on || !this.g.player || this.film.phase !== 'lesson') return;     // it is over while the dark comes down
        this.film.makeRoom();
        this.film.village.update(dt);
        this.watch(dt);
        this.showKeys();
        this.spare();

        if (this.ending > 0) {
            this.ending -= dt;
            if (this.ending <= 0) this.film.finish();
            return;
        }
        if (this.pause > 0) {
            this.pause -= dt;
            if (this.pause > 0) return;
            if (this.at + 1 < STEPS.length) this.next();
            else if (this.g.voice.heroSpeaking()) this.pause = 0.1;         // David is not cut short
            else this.end();
            return;
        }
        if (this.g.mouseDown) {
            this.played = true;
            if (this.demo) this.stopShowing();
        }
        if (this.demo) this.goOnShowing(dt);
        if (this.step.done(this)) {
            this.complete();
            return;
        }
        if (this.demo) return;
        this.time += dt;
        if (this.time > LONGEST) {
            this.complete(false);
            return;
        }
        // Is anybody there?
        this.idle = this.g.keys.size || this.g.mouseDown ? 0 : this.idle + dt;
        const patience = this.played ? PATIENCE : this.at === 0 ? FIRST_PATIENCE : PATIENCE_WATCHING;
        if (this.idle > patience) {
            this.idle = 0;
            if (++this.shown > 3) {
                this.complete(false);       // it will not be had, whatever the reason: on to the next
                return;
            }
            this.demo = this.step.show(this);
            this.demoWait = 0;
        }
    }

    goOnShowing(dt) {
        this.demoWait -= dt;
        while (this.demo && this.demoWait <= 0) {
            const { value, done } = this.demo.next();
            if (done) {
                this.stopShowing();
                this.idle = 0;
            } else this.demoWait += value;
        }
    }

    /** How often David has begun any of these since the step came up. */
    times(...states) {
        return states.reduce((n, s) => n + (this.moves[s] || 0), 0);
    }

    /** What has the player done? */
    watch(dt) {
        const { g } = this;
        const p = g.player;
        if (!this.step || this.pause > 0) return;
        if (p.state !== this.doing) this.moves[p.state] = (this.moves[p.state] || 0) + 1;
        this.doing = p.state;
        if (p.isBlocking) this.guarded += dt;
        if (p.state === 'WALK' || p.state === 'RUN') this.walked += hypot(p.pos.x - this.from.x, p.pos.z - this.from.z);
        this.from.copy(p.pos);
        let struck = false;
        for (const m of this.men) {
            if (m.e.hp < m.hp) struck = true;
            m.hp = m.e.hp;
        }
        if (struck && STRIKES.includes(p.state)) this.hits++;
        if (p.blockRecoilTimer > 0 || g.parries > this.parries) this.blocked = true;
        const guard = this.men[1].e;
        if (guard.state === 'GUARD') this.guarding = true;
        else if (this.guarding) {
            this.guarding = false;
            if (guard.state === 'HIT' || guard.state === 'KNOCKDOWN') this.broken = true;
        }
        if (p.state === 'SPIN') this.spinning = this.spinning || struck;
        else if (this.spinning) this.swept = true;
        if (!p.onGround && p.state !== 'HIT' && p.state !== 'KNOCKDOWN') this.air = true;
        else if (this.air && p.onGround) this.landed = true;
        if (p.state === 'DASH') this.dashed = true;
        if (p.state === 'MAGIC') this.cast = true;
    }

    /** Nobody dies of a lesson, until the last of it. */
    spare() {
        const p = this.g.player;
        if (!this.last) this.g.valor = min(this.g.valor, VALOR_MAX * 0.6);      // Grace is kept for the end
        if (p.hp < p.maxHp * 0.45) p.hp = p.maxHp * 0.45;
        for (const m of this.men) {
            const { e } = m;
            if (!e.isAlive()) continue;
            if (!this.last) {
                if (e.hp < e.maxHp * 0.6) m.hp = e.hp = e.maxHp * 0.6;
            } else if (this.cast && e.hp > 1) m.hp = e.hp = 1;
            else if (!this.cast && e.hp < 20) m.hp = e.hp = 20;
        }
    }

    /** On to the next step. `got`: because this one has been done. */
    complete(got = true) {
        const { el, g } = this;
        this.stopShowingSoon();
        if (g.touch) g.touch.teach([]);
        const pip = el.pips.children[this.at];
        if (pip) pip.className = got ? 'on' : '';
        if (got) {
            el.card.classList.add('done');
            g.sound.playUi(620 + this.at * 34);
        }
        // The men fall back a step, so that the next thing can be read.
        if (this.at < STEPS.length - 1) {
            for (const m of this.men) if (m.part === 'strike') m.set('stand', { gap: 2.6 });
            g.player.hp = g.player.maxHp;
        }
        this.pause = this.at === STEPS.length - 1 ? 0.5 : 0.85;
    }

    /** Let go of the keys David was holding, but not before they have been seen going down. */
    stopShowingSoon() {
        if (!this.demo) return;
        this.demo = null;
        const codes = [...this.held];
        setTimeout(() => { for (const code of codes) if (this.held.has(code)) this.lift(code); }, 160);
    }

    /** All of them are down. */
    end() {
        this.el.card.classList.remove('shown');
        this.say('go', true);
        this.ending = 3.1;
    }
}
