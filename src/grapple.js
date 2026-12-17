import * as THREE from 'three';

/**
 * A guard with his arms round the hero.
 *
 * Whoever works at the lock of a slave wagon has his back to the fight, and one of the Horde will come up
 * behind him, take hold and drag him off it (CombatDirector.sendSeizer picks the man). The wagon goes on
 * rolling meanwhile. The hero gets loose by struggling, one press at a time, and the guard's hands close
 * again between presses; once loose he throws the man down, which clears the door. If he does not get
 * loose in time he is thrown to the ground himself.
 *
 * Getting out of the way in the first place is better: a blow stops the guard as he comes, and so does a
 * dodge, a jump, or a shield held up toward him.
 */

const HOLD_TIME = 3.8;       // seconds until the guard throws the hero down
const SLIP = 1.3;            // presses' worth of grip the guard wins back every second
const DRAG = 0.85;           // metres a second, away from the door
const GAP = 0.44;            // between the two of them, front to back
// What the hero cannot be caught in the middle of.
const UNCATCHABLE = new Set(['DASH', 'DIVE', 'WHIRLWIND', 'SPIN', 'MAGIC', 'KNOCKDOWN', 'GET_UP', 'DEAD', 'JUMP', 'CHEER', 'HELD']);

export class Grapple {
    constructor(game) {
        this.game = game;
        this.guard = null;
        this.t = 0;
        this.got = 0;
        this.need = 6;
        this.side = -1;      // the side of the hero the guard is on
        this.gap = GAP;
    }

    get on() {
        return this.guard !== null;
    }

    /** The guard has reached him. @returns {boolean} whether there was anybody to take hold of */
    take(guard) {
        const g = this.game;
        const p = g.player;
        if (this.guard || g.mode !== 'PLAYING' || !p.isHittable() || p.airY > 0.1 || UNCATCHABLE.has(p.state)) return false;
        const side = guard.pos.x <= p.pos.x ? -1 : 1;
        // A shield between them keeps his hands off.
        if (p.isBlocking && (side > 0) === p.facingRight) {
            p.onShieldBlocked(-side);
            g.sound.playShieldBlock();
            return false;
        }
        if (p.isBlocking) p.setBlocking(false);
        this.guard = guard;
        this.side = side;
        this.t = 0;
        this.got = 0;
        this.need = g.difficulty.grip || 6;
        this.gap = Math.abs(guard.pos.x - p.pos.x);
        for (const f of [p, guard]) {
            f.stateTimer = 0;
            f.vel.set(0, 0, 0);
            f.comboQueued = false;
            f.facingRight = side < 0;
            f.strain = 1;
            f.playAnim('Idle', true, 1.5, 0.08);
        }
        p.state = 'HELD';
        guard.state = 'HOLDING';
        g.onHeroSeized(guard);
        return true;
    }

    /** One press of a button by the player. */
    struggle() {
        if (!this.guard) return;
        const g = this.game;
        this.got++;
        g.player.strain = 1;
        g.sound.playStruggle(this.got / this.need);
        g.addCameraShake(0.08, 0.05);
        if (this.got >= this.need) this.breakFree();
    }

    breakFree() {
        const g = this.game;
        const p = g.player;
        const guard = this.guard;
        this.end();
        p.invulnTimer = Math.max(p.invulnTimer, 0.6);
        // Over he goes, and everyone who had closed in is sent reeling by the same turn.
        guard.consecutiveLightHits = 99;
        g.strikeEnemy(guard, Math.round(12 * p.power), this.side, true, 0xffc060);
        for (const e of g.enemies) {
            if (e === guard || !e.isHittable()) continue;
            const dx = e.pos.x - p.pos.x;
            if (Math.hypot(dx, e.pos.z - p.pos.z) < 2.6) e.takeHit(0, dx >= 0 ? 1 : -1, false);
        }
        p.triggerSpin(true);
        g.onHeroBrokeFree(guard);
    }

    throwDown() {
        const g = this.game;
        const guard = this.guard;
        this.end();
        if (guard.brain) guard.brain.restTimer = 1.4;
        g.applyDamageToPlayer(guard.damage * 1.25, this.side, true, true, guard);
    }

    /** Hands off: both of them stand where they are. */
    end() {
        const p = this.game.player;
        const guard = this.guard;
        this.guard = null;
        for (const [f, held] of [[p, 'HELD'], [guard, 'HOLDING']]) {
            if (!f || f.state !== held) continue;
            f.state = 'IDLE';
            f.vel.set(0, 0, 0);
            f.playAnim('Idle', true, 1, 0.1);
        }
        if (guard && guard.brain) guard.brain.restTimer = Math.max(guard.brain.restTimer, 0.6);
        this.game.hud.setGrip(null);
    }

    /** Forget it without a trace (the chapter is being cleared away). */
    clear() {
        this.guard = null;
        this.game.hud.setGrip(null);
    }

    update(dt) {
        const guard = this.guard;
        if (!guard) return;
        const g = this.game;
        const p = g.player;
        // Struck by somebody else, or he has used his power: either way he is out of the man's hands.
        if (p.state !== 'HELD' || guard.state !== 'HOLDING' || g.mode !== 'PLAYING') {
            this.end();
            return;
        }
        this.t += dt;
        this.got = Math.max(0, this.got - SLIP * dt);
        p.strain = Math.max(0, p.strain - dt * 4.5);
        guard.strain = p.strain;
        if (this.t >= HOLD_TIME) {
            this.throwDown();
            return;
        }
        // Dragged backward from the door, and out toward the near side of the road.
        p.vel.x = this.side * DRAG;
        p.vel.z = p.pos.z < 0.8 ? DRAG * 0.8 : 0;
        guard.vel.set(0, 0, 0);
        this.gap += (GAP * (0.6 + 0.4 * guard.gearScale) - this.gap) * Math.min(1, dt * 15);
        guard.pos.set(p.pos.x + this.side * this.gap, p.pos.y, THREE.MathUtils.clamp(p.pos.z - 0.05, -3.2, 3.2));
        guard.root.position.copy(guard.pos);
        g.hud.setGrip(this.got / this.need, 1 - this.t / HOLD_TIME, p.pos, g.camera);
    }
}
