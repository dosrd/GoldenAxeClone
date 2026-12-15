import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';

/**
 * Enemy AI.
 *
 * Two layers:
 *
 *  - CombatDirector looks at the whole fight. It reads what the player is doing,
 *    hands out a limited number of attack tokens (so the crowd pressures the
 *    player without mobbing them), assigns each enemy a place to stand so the
 *    group surrounds rather than queues, and scales pressure to how the player
 *    is coping.
 *
 *  - Each enemy has a brain: a small state machine driven by a behaviour
 *    profile (grunt, soldier, brawler, skirmisher, archer, thrower,
 *    beastmaster, brute, boss, warlord). Brains steer with acceleration and
 *    separation instead of snapping velocities, react to the player's attacks
 *    (guard, evade), punish whiffs, walk around a raised shield, and back off
 *    after striking.
 */

export const AI_PROFILES = {
    //            how eager   wind-up   swings  ring dist  strafing   evade   flank   heavy   rest after a strike
    grunt:       { aggression: 0.8,  windup: 0.46, combo: 1, ring: 3.4, strafe: 0.35, evade: 0.00, flank: 0.25, heavy: 0.10, rest: 1.5 },
    soldier:     { aggression: 1.0,  windup: 0.36, combo: 2, ring: 3.2, strafe: 0.55, evade: 0.15, flank: 0.60, heavy: 0.20, rest: 1.2 },
    brawler:     { aggression: 1.15, windup: 0.42, combo: 1, ring: 3.0, strafe: 0.25, evade: 0.00, flank: 0.30, heavy: 0.45, rest: 1.3, charges: true },
    skirmisher:  { aggression: 1.05, windup: 0.27, combo: 2, ring: 4.8, strafe: 0.90, evade: 0.50, flank: 0.95, heavy: 0.05, rest: 1.6, hitAndRun: true },
    archer:      { aggression: 1.0,  windup: 0.40, combo: 1, ring: 6.6, strafe: 0.40, evade: 0.35, flank: 0.80, heavy: 0.00, rest: 1.4, ranged: true },
    thrower:     { aggression: 0.95, windup: 0.40, combo: 1, ring: 5.2, strafe: 0.50, evade: 0.10, flank: 0.50, heavy: 0.20, rest: 1.4 },
    beastmaster: { aggression: 0.7,  windup: 0.42, combo: 1, ring: 5.6, strafe: 0.45, evade: 0.10, flank: 0.40, heavy: 0.25, rest: 1.8, hangsBack: true },
    brute:       { aggression: 0.9,  windup: 0.58, combo: 2, ring: 3.2, strafe: 0.15, evade: 0.00, flank: 0.20, heavy: 0.75, rest: 1.6, armored: true, charges: true },
    boss:        { aggression: 1.2,  windup: 0.44, combo: 3, ring: 3.0, strafe: 0.30, evade: 0.10, flank: 0.50, heavy: 0.55, rest: 1.0, armored: true, charges: true, boss: true },
    warlord:     { aggression: 1.35, windup: 0.38, combo: 3, ring: 3.0, strafe: 0.40, evade: 0.20, flank: 0.60, heavy: 0.60, rest: 0.85, armored: true, charges: true, boss: true },
};

const ACCEL = 14;
const DOOR_GUARD = 0.4;     // how readily a man posted at a wagon's door raises his guard (Fighter3D.canGuard)

function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
}

export class CombatDirector {
    constructor(game) {
        this.game = game;
        this.reset();
    }

    reset() {
        this.meleeTokens = new Set();
        this.rangedTokens = new Set();
        this.time = 0;
        this.lastPlayerAttackSerial = 0;
        this.playerAttackSerial = 0;
        this.playerAttackKind = 'light';
        this.playerAttackAge = 99;
        this.sinceAnyEnemyAttack = 0;
        this.sincePlayerHurt = 30;
        this.pressure = 1;
        this.arenaMin = -8;
        this.arenaMax = 96;
        this.alarmTimer = 0;
        this.seizeTimer = 2.5;      // until one of them may next be sent to take hold of the hero
    }

    // ---- events from the game ------------------------------------------------
    onEnemySpawn(e) {
        const profile = AI_PROFILES[e.aiProfile] || AI_PROFILES.grunt;
        e.brain = {
            profile,
            state: 'ENTER',
            timer: 0,
            ringAngle: Math.random() * Math.PI * 2,
            ringTimer: 0,
            side: e.flankSide || 1,
            tx: e.pos.x,
            tz: e.pos.z,
            restTimer: 0.4 + Math.random() * 0.8,
            reactSerial: 0,
            reactDelay: 0,
            pendingReaction: null,
            flankTimer: 0,
            chargeTimer: 0,
            chargeTell: 0,
            lastMove: '',
            phase: 1,
            hurtRecently: 0,
            patience: 0,
            closeTimer: 0,
            wantsRetreat: 0,
            post: 0,
            seize: 0,
        };
    }

    /**
     * While a slave wagon is on the road somebody always keeps its door: one man, or two when there are enough of
     * them, whoever is nearest to it. They stand either side of the lock and let the hero come to them (see the
     * post in think). When one falls the next takes his place, so the door is clear only once they all are down.
     */
    keepDoor(enemies) {
        const car = this.game.caravan;
        if (!car || !car.rolling) return;
        const able = enemies.filter((e) => e.brain && e.isActiveCombatant() && !e.brain.profile.ranged && !e.brain.profile.hangsBack && !e.isBoss);
        const kept = able.filter((e) => e.brain.post);
        if (kept.length >= (able.length >= 4 ? 2 : 1)) return;
        const free = able.filter((e) => !e.brain.post && !this.meleeTokens.has(e));
        free.sort((a, b) => Math.abs(a.pos.x - car.x) - Math.abs(b.pos.x - car.x));
        const e = free[0];
        if (!e) return;
        e.brain.post = kept.length ? -kept[0].brain.post : e.pos.x < car.x ? -1 : 1;
        e.canGuard = Math.max(e.canGuard, DOOR_GUARD);
    }

    /**
     * Somebody is at the lock of the wagon: whoever is nearest drops what he is doing and comes for him,
     * and for a moment, on Normal, one more of them may press in than usual.
     */
    alarm() {
        const g = this.game;
        const p = g.player;
        this.alarmTimer = 2.6;
        const near = g.enemies
            .filter((e) => e.brain && e.isActiveCombatant() && !e.brain.profile.ranged)
            .sort((a, b) => Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) - Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z));
        for (const e of near.slice(0, g.difficulty.tokens)) {
            const b = e.brain;
            b.restTimer = Math.min(b.restTimer, 0.35);
            b.wantsRetreat = 0;
            b.patience += 0.8;
        }
        if (this.seizeTimer <= 0 && this.sendSeizer(near)) this.seizeTimer = g.difficulty.seizeEvery * (0.8 + Math.random() * 0.4);
    }

    /** Tell one man off to take hold of the hero from behind (see grapple.js). */
    sendSeizer(near) {
        const g = this.game;
        const p = g.player;
        const dist = (e) => Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
        const able = near.filter((e) => !e.isBusy() && !e.isBoss && dist(e) > 1.0 && dist(e) < 7.5);
        const e = able.find((o) => (o.pos.x - p.pos.x) * (p.facingRight ? 1 : -1) < 0) || able[0];
        if (!e) return false;
        e.brain.seize = 2.2;
        e.brain.pendingReaction = null;
        this.releaseTokens(e);
        g.onSeizeTell(e);
        return true;
    }

    /** He comes in with his arms out. A blow stops him, and so does not being there when he arrives. */
    thinkSeize(e, b, dt, p) {
        const g = this.game;
        b.seize -= dt;
        if (b.seize <= 0 || this.playerDown || g.grapple.on) {
            b.seize = 0;
            b.restTimer = 0.8;
            return false;
        }
        const side = e.pos.x <= p.pos.x ? -1 : 1;
        const gap = Math.abs(p.pos.x - e.pos.x);
        // Bodies keep each other this far apart, so this is as near as he gets before his arms are round him.
        if (gap < e.bodyRadius + p.bodyRadius + 0.2 && Math.abs(p.pos.z - e.pos.z) < 0.7) {
            b.seize = 0;
            if (!g.grapple.take(e)) {
                // His arms close on nothing, and it takes him a moment to find his feet.
                e.state = 'RECOVER';
                e.stateTimer = 0.75;
                e.vel.x = -side * 2.5;
            }
            return true;
        }
        this.steer(e, p.pos.x + side * 0.35, p.pos.z, e.runSpeed, dt, p.pos.x);
        if (gap < 3.4) e.state = 'SEIZE';
        return true;
    }

    onPlayerAttackStart(kind) {
        this.playerAttackSerial++;
        this.playerAttackKind = kind;
        this.playerAttackAge = 0;
    }

    onPlayerHurt() {
        this.sincePlayerHurt = 0;
    }

    onEnemyHit(e, heavy) {
        const b = e.brain;
        if (!b) return;
        b.hurtRecently = 1.6;
        this.releaseTokens(e);
        b.seize = 0;
        // Light fighters disengage after taking a beating instead of standing in it.
        if (b.profile.hitAndRun || (e.role === 'archer') || (heavy && !b.profile.boss && e.hp < e.maxHp * 0.4)) {
            b.wantsRetreat = 1.2 + Math.random() * 0.8;
        }
    }

    releaseTokens(e) {
        this.meleeTokens.delete(e);
        this.rangedTokens.delete(e);
    }

    // ---- per frame -----------------------------------------------------------
    update(dt, arenaMin, arenaMax) {
        const g = this.game;
        const p = g.player;
        if (!p) return;
        this.time += dt;
        this.playerAttackAge += dt;
        this.sinceAnyEnemyAttack += dt;
        this.sincePlayerHurt += dt;
        this.arenaMin = arenaMin;
        this.arenaMax = arenaMax;

        const diff = g.difficulty;
        const enemies = g.enemies;

        // Drop tokens held by fighters that can no longer use them.
        for (const e of this.meleeTokens) {
            if (!enemies.includes(e) || !e.isActiveCombatant() || e.state === 'HIT') this.meleeTokens.delete(e);
        }
        for (const e of this.rangedTokens) {
            if (!enemies.includes(e) || !e.isActiveCombatant() || e.state === 'HIT') this.rangedTokens.delete(e);
        }

        // Pressure follows how the player is coping: ease off when they are nearly
        // dead, lean in when they are untouched and comfortable.
        const hpFrac = p.hp / p.maxHp;
        let target = 1;
        if (hpFrac < 0.3) target = diff.id === 'champion' ? 1.0 : 0.78;
        else if (this.sincePlayerHurt > 18 && hpFrac > 0.7) target = 1.18;
        this.pressure += (target - this.pressure) * Math.min(1, dt * 0.6);

        const hasBoss = enemies.some((e) => e.isBoss && e.isAlive());
        if (this.alarmTimer > 0) this.alarmTimer -= dt;
        if (this.seizeTimer > 0) this.seizeTimer -= dt;
        // A boss brings one more man forward with him. So does the alarm at a wagon's door, but only on Normal:
        // on Hard three may strike together as it is.
        const alarmed = this.alarmTimer > 0 && diff.id === 'warrior';
        this.maxMelee = diff.tokens + ((hasBoss && diff.id !== 'story') || alarmed ? 1 : 0);
        this.maxRanged = diff.id === 'champion' ? 2 : 1;
        if (g.cavalry.charging) {
            // A charging rider is one attacker, and threat enough without arrows as well.
            this.maxMelee--;
            if (diff.id !== 'champion') this.maxRanged = 0;
        }

        this.playerDown = p.state === 'KNOCKDOWN' || p.state === 'GET_UP' || p.state === 'DEAD';
        this.playerAttacking = ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND', 'KNEE', 'BACKHAND'].includes(p.state);
        this.playerSpinning = p.state === 'SPIN' || p.state === 'WHIRLWIND';
        this.playerBlocking = p.isBlocking && p.state === 'BLOCK';
        this.playerFacing = p.facingRight ? 1 : -1;

        // Which sides of the player are already covered by an engaged enemy.
        this.sideCount = { '-1': 0, '1': 0 };
        for (const e of this.meleeTokens) {
            const s = e.pos.x >= p.pos.x ? 1 : -1;
            this.sideCount[s]++;
        }

        this.keepDoor(enemies);
        this.grantMeleeTokens(enemies, p);

        for (const e of enemies) {
            if (!e.brain) this.onEnemySpawn(e);
            this.think(e, dt, p);
        }
    }

    grantMeleeTokens(enemies, p) {
        if (this.playerDown) return;
        const free = this.maxMelee - this.meleeTokens.size;
        if (free <= 0) return;

        let best = null;
        let bestScore = -Infinity;
        for (const e of enemies) {
            const b = e.brain;
            if (!b || this.meleeTokens.has(e) || !e.isActiveCombatant() || e.isBusy()) continue;
            if (b.state === 'ENTER' || b.restTimer > 0 || b.wantsRetreat > 0 || b.seize > 0) continue;
            if (e.role === 'archer' && Math.abs(e.pos.x - p.pos.x) > 2.6) continue;
            if (b.profile.hangsBack && this.game.wildDogs.some((d) => d.alive) && Math.abs(e.pos.x - p.pos.x) > 2.4) continue;

            const dx = e.pos.x - p.pos.x;
            const dz = e.pos.z - p.pos.z;
            const dist = Math.hypot(dx, dz);
            const side = dx >= 0 ? 1 : -1;
            const behindPlayer = side !== this.playerFacing;
            let score = -dist;
            score += b.patience * 1.4;                         // waited longest goes first
            score += b.profile.aggression * 1.5;
            if (behindPlayer) score += 2.5 * b.profile.flank;  // a back to stab
            if (this.sideCount[side] === 0) score += 1.5;      // open side
            if (e.isBoss) score += 4;
            if (score > bestScore) {
                bestScore = score;
                best = e;
            }
        }
        if (best) {
            this.meleeTokens.add(best);
            const b = best.brain;
            b.state = 'ENGAGE';
            b.timer = 0;
            b.patience = 0;
            // Take the uncovered side when a flanker; otherwise the side already on.
            const cur = best.pos.x >= p.pos.x ? 1 : -1;
            const other = -cur;
            const wantsFlank = this.sideCount[cur] > 0 && this.sideCount[other] === 0 && Math.random() < b.profile.flank;
            const wantsBack = this.playerBlocking && cur === this.playerFacing && Math.random() < b.profile.flank;
            b.side = wantsFlank || wantsBack ? other : cur;
            b.flankTimer = b.side !== cur ? 2.2 : 0;
        }
    }

    // ---- steering --------------------------------------------------------------
    steer(e, tx, tz, speed, dt, faceX = null) {
        const b = e.brain;
        tx = clamp(tx, this.arenaMin + 0.7, this.arenaMax - 0.7);
        tz = clamp(tz, ROAD_MIN_Z + 0.25, ROAD_MAX_Z - 0.25);
        let dx = tx - e.pos.x;
        let dz = tz - e.pos.z;
        const dist = Math.hypot(dx, dz);

        let vx = 0;
        let vz = 0;
        if (dist > 0.18) {
            const arrive = Math.min(1, dist / 0.9);
            vx = (dx / dist) * speed * arrive;
            vz = (dz / dist) * speed * 0.8 * arrive;
        }

        // Keep clear of other enemies so the group spreads out.
        for (const o of this.game.enemies) {
            if (o === e || !o.isSolid()) continue;
            const ox = e.pos.x - o.pos.x;
            const oz = e.pos.z - o.pos.z;
            const d2 = ox * ox + oz * oz;
            const minD = e.bodyRadius + o.bodyRadius + 0.55;
            if (d2 < minD * minD && d2 > 1e-4) {
                const d = Math.sqrt(d2);
                const push = (minD - d) / minD;
                vx += (ox / d) * push * 3.2;
                vz += (oz / d) * push * 3.2;
            }
        }

        const k = Math.min(1, ACCEL * dt);
        e.vel.x += (vx - e.vel.x) * k;
        e.vel.z += (vz - e.vel.z) * k;

        const sp = Math.hypot(e.vel.x, e.vel.z);
        const p = this.game.player;
        if (faceX !== null) e.facingRight = faceX >= e.pos.x;
        else if (sp > speed * 0.75 && dist > 3.2) e.facingRight = e.vel.x >= 0;
        else e.facingRight = p.pos.x >= e.pos.x;

        if (sp > 0.45) {
            const running = sp > e.speed * 1.25;
            const backwards = (e.vel.x > 0) !== e.facingRight && Math.abs(e.vel.x) > 0.4;
            e.state = running ? 'RUN' : 'WALK';
            if (running) e.playAnim('Run', true, 1.2, 0.12);
            else e.playAnim('Walk', true, clamp(sp / 2.3, 0.7, 1.5) * (backwards ? -1 : 1), 0.14);
        } else {
            e.state = 'IDLE';
            e.playAnim('Idle', true, 1.0, 0.16);
        }
        b.tx = tx;
        b.tz = tz;
        return dist;
    }

    halt(e, dt) {
        const k = Math.min(1, ACCEL * dt);
        e.vel.x += (0 - e.vel.x) * k;
        e.vel.z += (0 - e.vel.z) * k;
    }

    // ---- the brain ---------------------------------------------------------------
    think(e, dt, p) {
        const b = e.brain;
        const prof = b.profile;
        const g = this.game;

        if (b.restTimer > 0) b.restTimer -= dt;
        if (b.hurtRecently > 0) b.hurtRecently -= dt;
        if (b.wantsRetreat > 0) b.wantsRetreat -= dt;
        if (b.flankTimer > 0) b.flankTimer -= dt;
        if (b.reactDelay > 0) b.reactDelay -= dt;

        if (!e.isAlive()) {
            this.releaseTokens(e);
            return;
        }
        if (e.isBusy()) {
            // Tokens are released when the committed move finishes.
            if (e.state === 'KNOCKDOWN' || e.state === 'GET_UP' || e.state === 'HIT') this.releaseTokens(e);
            b.wasBusy = true;
            return;
        }
        if (b.wasBusy) {
            // Just finished an attack / stagger: breathe before asking for another go.
            b.wasBusy = false;
            if (this.meleeTokens.has(e) || this.rangedTokens.has(e)) {
                this.releaseTokens(e);
                b.restTimer = (prof.rest / (prof.aggression * g.difficulty.aggression * this.pressure)) * (0.7 + Math.random() * 0.6) * (e.enraged ? 0.6 : 1);
                b.state = prof.hitAndRun ? 'RETREAT' : 'CIRCLE';
                if (prof.hitAndRun) b.wantsRetreat = 0.9 + Math.random() * 0.6;
            }
            e.superArmor = false;
        }
        if (e.state === 'GUARD') {
            this.halt(e, dt);
            e.facingRight = p.pos.x >= e.pos.x;
            return;
        }
        if (g.magicFreezeTimer > 0) {
            this.halt(e, dt);
            return;
        }
        // A horse is coming down the road: out of its way before anything else.
        const aside = g.cavalry.wayOut(e);
        if (aside) {
            this.releaseTokens(e);
            this.steer(e, aside.x, aside.z, e.runSpeed, dt);
            return;
        }

        const dx = p.pos.x - e.pos.x;
        const dz = p.pos.z - e.pos.z;
        const adx = Math.abs(dx);
        const adz = Math.abs(dz);
        const dist = Math.hypot(dx, dz);
        const side = dx >= 0 ? -1 : 1; // which side of the player this enemy stands on
        const reach = e.meleeReach ? e.meleeReach - 0.25 : e.isBoss || e.role === 'mini_boss' ? 2.3 : 1.9;
        const aggr = prof.aggression * g.difficulty.aggression * this.pressure * (e.enraged ? 1.25 : 1);

        // Boss phases
        if (prof.boss) {
            this.updateBossPhase(e, b);
            if (e.isBusy()) return;      // a rage takes his turn
        }

        if (b.seize > 0 && this.thinkSeize(e, b, dt, p)) return;

        // --- Reactions to the player's swing ---------------------------------
        if (this.playerAttackSerial !== b.reactSerial && this.playerAttackAge < 0.12) {
            b.reactSerial = this.playerAttackSerial;
            const threatened = this.playerSpinning
                ? dist < 3.4
                : adx < 2.9 && adz < 1.3 && (dx > 0 ? !p.facingRight : p.facingRight);
            if (threatened && e.state !== 'GUARD') {
                const skill = g.difficulty.aggression;
                if (!this.playerSpinning && e.canGuard > 0 && e.guardCooldown <= 0 && Math.random() < e.canGuard * skill) {
                    b.pendingReaction = 'guard';
                    b.reactDelay = 0.04 + Math.random() * 0.08;
                } else if (prof.evade > 0 && e.evadeCooldown <= 0 && Math.random() < prof.evade * skill) {
                    b.pendingReaction = 'evade';
                    b.reactDelay = 0.03 + Math.random() * 0.07;
                }
            }
        }
        if (b.pendingReaction && b.reactDelay <= 0) {
            const r = b.pendingReaction;
            b.pendingReaction = null;
            if (r === 'guard') {
                e.facingRight = dx >= 0;
                if (e.enemyGuard(0.55)) return;
            } else if (r === 'evade') {
                const awayX = dx >= 0 ? -1 : 1;
                const roomBehind = awayX < 0 ? e.pos.x - this.arenaMin : this.arenaMax - e.pos.x;
                if (roomBehind > 2.0 && e.enemyEvade(awayX, (Math.random() - 0.5) * 0.8)) {
                    this.releaseTokens(e);
                    b.state = 'CIRCLE';
                    b.restTimer = Math.max(b.restTimer, 0.5);
                    return;
                }
            }
        }

        // --- Entering the arena -------------------------------------------------
        if (b.state === 'ENTER') {
            const inside = e.pos.x > this.arenaMin + 1.0 && e.pos.x < this.arenaMax - 1.0;
            if (inside && dist < 9.5) {
                b.state = 'CIRCLE';
            } else {
                const tx = clamp(e.pos.x, this.arenaMin + 2.2, this.arenaMax - 2.2);
                this.steer(e, dist > 10 ? p.pos.x + side * 6 : tx, e.pos.z + dz * 0.3, e.runSpeed * 0.9, dt);
                return;
            }
        }

        // --- Archers ----------------------------------------------------------------
        if (e.role === 'archer') {
            this.thinkArcher(e, b, dt, p, dx, dz, adx, adz, side, aggr);
            return;
        }

        // --- Boss / champion special moves ---------------------------------------
        if (this.trySpecialMoves(e, b, dt, p, dx, dz, adx, adz, dist, aggr)) return;

        // --- Charging run -------------------------------------------------------------
        if (b.state === 'CHARGE') {
            b.chargeTimer -= dt;
            if (b.chargeTell > 0) {
                b.chargeTell -= dt;
                this.halt(e, dt);
                e.facingRight = dx >= 0;
                e.playAnim('Idle', true, 1.6, 0.1);
                return;
            }
            e.charging = true;
            if (adx <= reach + 0.5 && adz <= 1.0 && p.isHittable()) {
                if (prof.armored) e.superArmor = true;
                e.enemyWindup({ windup: 0.20, heavy: true, combo: 1 });
                e.charging = true;
                this.sinceAnyEnemyAttack = 0;
                b.lastMove = 'charge';
                return;
            }
            if (b.chargeTimer <= 0) {
                e.charging = false;
                b.state = 'CIRCLE';
                this.releaseTokens(e);
                b.restTimer = 0.8;
            } else {
                this.steer(e, p.pos.x - Math.sign(dx) * 0.6, p.pos.z, e.runSpeed * (e.enraged ? 1.15 : 1.0), dt, p.pos.x);
                e.state = 'RUN';
                e.playAnim('Run', true, 1.3, 0.08);
                return;
            }
        }

        // --- Fall back ---------------------------------------------------------------
        if (b.wantsRetreat > 0 && !this.meleeTokens.has(e)) {
            const awayX = side;
            const tx = p.pos.x + awayX * (prof.ring + 1.2);
            const tz = e.pos.z + (e.pos.z >= 0 ? -1 : 1) * 0.6;
            this.steer(e, tx, tz, e.runSpeed * 0.85, dt);
            this.tryRangedAttack(e, b, p, dx, dz, adx, adz);
            return;
        }

        // --- Engaged: holds an attack token ---------------------------------------
        if (this.meleeTokens.has(e)) {
            b.timer += dt;
            if (this.playerDown) {
                // No kicking a downed player: step back and wait for them to rise.
                this.releaseTokens(e);
                b.state = 'CIRCLE';
                b.restTimer = 0.4;
                return;
            }
            // Committed to getting behind a raised shield (or to the open side).
            let engageSide = b.flankTimer > 0 ? b.side : side;
            if (this.playerBlocking && side === this.playerFacing && b.flankTimer <= 0 && Math.random() < prof.flank * dt * 2.5) {
                b.side = -side;
                b.flankTimer = 2.0;
                engageSide = b.side;
            }
            const crossing = engageSide !== side;
            const strikeX = p.pos.x + engageSide * (reach * 0.82);
            // Swing wide in depth while crossing over so the player's body is not in the way.
            const strikeZ = crossing ? p.pos.z + (e.pos.z >= p.pos.z ? 1 : -1) * 1.9 : p.pos.z + engageSide * 0.1;

            const inRange = adx <= reach + 0.35 && adz <= 0.95 && !crossing;
            if (inRange && e.attackCooldown <= 0 && p.isHittable()) {
                const facingMe = side === this.playerFacing;
                const shieldUp = this.playerBlocking && facingMe;
                const whiffing = this.playerAttacking && !facingMe;

                if (shieldUp && !prof.armored && Math.random() < 0.75) {
                    // Do not waste a swing on a raised shield: feint and circle.
                    b.side = -side;
                    b.flankTimer = 1.8;
                    e.attackCooldown = 0.35;
                    return;
                }
                let windup = prof.windup / Math.max(0.6, aggr);
                if (whiffing) windup *= 0.6; // punish
                const heavy = shieldUp || e.heavyKnockdown ? Math.random() < Math.max(prof.heavy, shieldUp ? 0.85 : 0) : Math.random() < prof.heavy;
                const maxCombo = Math.min(3, prof.combo + (e.enraged ? 1 : 0));
                const combo = 1 + Math.floor(Math.random() * maxCombo * Math.min(1, g.difficulty.aggression));
                e.facingRight = dx >= 0;
                if (prof.armored) e.superArmor = true;
                if (e.enemyWindup({ windup: clamp(windup, 0.16, 0.7), heavy, combo: clamp(combo, 1, 3) })) {
                    e.attackCooldown = 0.5 + Math.random() * 0.4;
                    this.sinceAnyEnemyAttack = 0;
                    b.lastMove = 'melee';
                    g.onEnemyAttackTell(e, heavy);
                }
                return;
            }

            // Brawlers and brutes close the gap with a run.
            if (prof.charges && adx > 4.6 && adz < 1.4 && b.timer > 0.2 && Math.random() < dt * 0.9 * aggr) {
                b.state = 'CHARGE';
                b.chargeTimer = 1.5;
                b.chargeTell = prof.boss ? 0.42 : 0.28;
                g.onEnemyAttackTell(e, true);
                return;
            }

            const sp = dist > 4.2 ? e.runSpeed * 0.8 : e.speed * (1.05 + 0.25 * aggr);
            this.steer(e, strikeX, strikeZ, sp, dt, p.pos.x);

            // Took too long to find an opening: give the token to someone else.
            if (b.timer > 5.5) {
                this.releaseTokens(e);
                b.state = 'CIRCLE';
                b.restTimer = 0.6;
            }
            return;
        }

        // --- Waiting on the ring -----------------------------------------------------
        b.patience += dt;
        b.ringTimer -= dt;
        if (b.ringTimer <= 0) {
            b.ringTimer = 1.1 + Math.random() * 1.6;
            // Spread waiting enemies around the player; favour the side with fewer allies.
            const mySide = this.sideCount[side] > this.sideCount[-side] + 0 && Math.random() < prof.flank ? -side : side;
            const spread = (Math.random() - 0.5) * 1.6;
            b.ringAngle = (mySide > 0 ? 0 : Math.PI) + spread * prof.strafe + (Math.random() < 0.5 ? 0.5 : -0.5);
            b.ringDist = prof.ring * (0.9 + Math.random() * 0.35) + (this.playerSpinning ? 1.2 : 0);
        }
        // Keep out of the whirlwind.
        const ringDist = (b.ringDist || prof.ring) + (this.playerSpinning && dist < 4 ? 1.5 : 0);
        let tx = p.pos.x + Math.cos(b.ringAngle) * ringDist;
        let tz = p.pos.z + Math.sin(b.ringAngle) * ringDist * 0.62;
        // A man told off to the wagon's door keeps beside the lock and lets the hero come to him.
        const car = b.post && g.caravan && g.caravan.rolling ? g.caravan : null;
        if (car) {
            const at = car.post(b.post);
            tx = at.x;
            tz = at.z;
        }
        // Throwers line up on the player's lane so the shot is clean.
        const hasRanged = e.canThrowAxe || e.canThrowKnife || e.hasFireball;
        if (hasRanged && !car && this.rangedTokens.size < this.maxRanged) tz = p.pos.z + (Math.random() - 0.5) * 0.3;

        if (this.tryRangedAttack(e, b, p, dx, dz, adx, adz)) return;

        // Too close without permission to attack: give ground, unless cornered.
        const tooClose = dist < 2.1;
        if (tooClose) b.closeTimer += dt;
        else b.closeTimer = Math.max(0, b.closeTimer - dt * 2);
        if (tooClose && b.closeTimer > 1.4 && b.restTimer <= 0 && !this.playerDown && this.meleeTokens.size < this.maxMelee + 1) {
            // Cornered or crowded by the player: fight anyway.
            this.meleeTokens.add(e);
            b.state = 'ENGAGE';
            b.timer = 0;
            b.side = side;
            b.closeTimer = 0;
            return;
        }
        const hurry = car && Math.abs(tx - e.pos.x) > 1.4;
        this.steer(e, tx, tz, hurry ? e.speed * 1.35 : tooClose ? e.speed * 1.25 : e.speed * (0.6 + prof.strafe * 0.5), dt);
    }

    // ---- ranged secondaries for melee types -------------------------------------
    tryRangedAttack(e, b, p, dx, dz, adx, adz) {
        const g = this.game;
        if (!p.isHittable() || this.playerDown) return false;
        const canTake = this.rangedTokens.has(e) || this.rangedTokens.size < this.maxRanged;
        if (!canTake) return false;
        const lined = adz < 0.9;

        if (e.hasFireball && e.fireballCooldown <= 0 && adx > 4.2 && adz < 1.35) {
            e.fireballCooldown = (3.4 + Math.random() * 1.8) / (e.enraged ? 1.4 : 1);
            this.startCast(e, dx, 0.5, 'Magic', 1.7);
            g.sound.playMagic('fire');
            g.vfx.spawnFireball(e.pos, dx >= 0 ? 1 : -1, e.damage);
            this.rangedTokens.add(e);
            b.lastMove = 'fireball';
            return true;
        }
        if (e.canThrowAxe && e.axeCooldown <= 0 && adx >= 3.3 && adx <= 9.8 && lined) {
            e.axeCooldown = (e.isBoss ? 3.0 : 3.6) + Math.random() * 1.6;
            this.startCast(e, dx, 0.48, 'Attack3', 1.55);
            g.sound.playAxeThrow();
            g.vfx.spawnThrownAxe(e.pos, dx >= 0 ? 1 : -1, e.damage, Boolean(e.heavyAxe));
            this.rangedTokens.add(e);
            b.lastMove = 'axe';
            return true;
        }
        if (e.canThrowKnife && e.knifeCooldown <= 0 && adx >= 3.1 && adx <= 10.2 && lined) {
            e.knifeCooldown = (e.isBoss ? 2.6 : 3.2) + Math.random() * 1.5;
            this.startCast(e, dx, 0.42, 'Attack1', 1.65);
            g.sound.playKnifeThrow();
            g.vfx.spawnThrownKnife(e.pos, dx >= 0 ? 1 : -1, Math.max(5, e.damage - 2), e.knifeColor);
            this.rangedTokens.add(e);
            b.lastMove = 'knife';
            return true;
        }
        return false;
    }

    startCast(e, dx, dur, clip, speed) {
        e.state = 'ATTACK_1';
        e.stateTimer = dur;
        e.attackHitApplied = true; // the projectile does the damage, not the swing
        e.enemyComboLeft = 0;
        e.comboQueued = false;
        e.vel.set(0, 0, 0);
        e.facingRight = dx >= 0;
        e.playAnim(clip, false, speed, 0.07);
    }

    // ---- slam, zone magic --------------------------------------------------------
    trySpecialMoves(e, b, dt, p, dx, dz, adx, adz, dist, aggr) {
        const g = this.game;
        if (e.isBoss && g.bossMoves.tryMove(e, b, dt, { adx, adz, dist, aggr })) return true;
        if (this.playerDown || !p.isHittable()) return false;
        if (e.isBoss && g.bossMoves.owes(e, { adx, adz, dist, aggr })) return false;

        // Ground slam: punishes the player for standing next to a brute.
        if (e.canSlam && e.slamCooldown <= 0 && dist < 2.7 && b.lastMove !== 'slam') {
            const crowded = this.playerAttacking || b.hurtRecently > 0 || Math.random() < dt * 0.9 * aggr;
            if (crowded) {
                e.slamCooldown = (e.isBoss ? 6.5 : 8.5) / (e.enraged ? 1.5 : 1) + Math.random() * 2;
                const windup = e.isBoss ? 0.8 : 0.95;
                if (e.enemySlam(windup)) {
                    g.onEnemySlamTell(e, windup);
                    b.lastMove = 'slam';
                    this.sinceAnyEnemyAttack = 0;
                    return true;
                }
            }
        }

        // Area barrage marked on the ground: move out of it.
        if (e.bossMagic && e.bossMagicCooldown <= 0 && g.vfx.bossMagicZones.length < 2 && adx < 11.5 && b.lastMove !== 'magic') {
            const bm = e.bossMagic;
            e.bossMagicCooldown = ((bm.cooldown || 6.5) + Math.random() * 2.2) / (e.enraged ? 1.35 : 1);
            this.startCast(e, dx, 0.72, 'Magic', 1.35);
            b.lastMove = 'magic';
            g.onBossMagic(e, bm, p);
            return true;
        }
        return false;
    }

    updateBossPhase(e, b) {
        const frac = e.hp / e.maxHp;
        const g = this.game;
        if (b.phase === 1 && frac <= 0.62) {
            b.phase = 2;
            e.runSpeed *= 1.1;
            e.speed *= 1.1;
            this.releaseTokens(e);
            if (e.enemyRoar(1.0)) g.onBossPhase(e, 2);
        } else if (b.phase === 2 && frac <= 0.3) {
            b.phase = 3;
            e.enraged = true;
            e.speed *= 1.1;
            e.runSpeed *= 1.1;
            this.releaseTokens(e);
            if (e.enemyRoar(1.1)) g.onBossPhase(e, 3);
        }
    }

    // ---- archers -------------------------------------------------------------------
    thinkArcher(e, b, dt, p, dx, dz, adx, adz, side, aggr) {
        const g = this.game;
        const safeMin = this.arenaMin + 0.9;
        const safeMax = this.arenaMax - 0.9;

        // Rushed: hop back once if there is room, otherwise fight with what they have.
        if (adx < 2.7 && adz < 1.6) {
            const awayX = side;
            const room = awayX < 0 ? e.pos.x - safeMin : safeMax - e.pos.x;
            if (e.evadeCooldown <= 0 && room > 2.5 && !this.playerDown) {
                if (e.enemyEvade(awayX, (Math.random() - 0.5) * 0.6)) {
                    e.evadeCooldown = 3.6;
                    return;
                }
            }
            if (adx < 2.3 && adz < 1.1 && e.attackCooldown <= 0 && p.isHittable() && this.meleeTokens.size <= this.maxMelee) {
                e.attackCooldown = 1.5;
                e.facingRight = dx >= 0;
                if (e.enemyWindup({ windup: 0.4, heavy: false, combo: 1 })) {
                    this.meleeTokens.add(e);
                    g.onEnemyAttackTell(e, false);
                }
                return;
            }
        }

        const lined = adz < 0.8;
        const inBand = adx >= 3.4 && adx <= 10;
        const canTake = this.rangedTokens.has(e) || this.rangedTokens.size < this.maxRanged;
        // Loose when the player is busy with someone else, or simply when ready.
        const goodMoment = this.playerAttacking || this.sinceAnyEnemyAttack < 0.9 || b.patience > 1.2;
        b.patience += dt;
        if (lined && inBand && e.arrowCooldown <= 0 && p.isHittable() && !this.playerDown && canTake && goodMoment) {
            e.arrowCooldown = ((e.eliteArrows ? 2.0 : 2.6) + Math.random() * 0.9) / Math.max(0.7, aggr);
            e.facingRight = dx >= 0;
            if (e.triggerArcherDraw()) {
                this.rangedTokens.add(e);
                b.patience = 0;
                g.sound.playBowDraw();
            }
            return;
        }

        // Stand on the side away from the melee crowd so the player is caught between.
        b.ringTimer -= dt;
        if (b.ringTimer <= 0) {
            b.ringTimer = 2.0 + Math.random() * 1.5;
            const crowdSide = this.sideCount[1] > this.sideCount[-1] ? 1 : this.sideCount[-1] > this.sideCount[1] ? -1 : 0;
            b.side = crowdSide !== 0 && Math.random() < b.profile.flank ? -crowdSide : side;
            b.ringDist = 5.4 + Math.random() * 2.2;
        }
        let tx = p.pos.x + b.side * (b.ringDist || 6);
        if (tx < safeMin || tx > safeMax) {
            b.side = -b.side;
            tx = p.pos.x + b.side * (b.ringDist || 6);
        }
        this.steer(e, clamp(tx, safeMin, safeMax), p.pos.z, e.speed * 0.95, dt);
    }
}
