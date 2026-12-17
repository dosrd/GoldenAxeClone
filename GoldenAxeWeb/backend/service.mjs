// The high score service of Battle Axe 3D. How to set it up: ../DEPLOY.md
//
//   GET  /api/health                            {ok: true}
//   POST /api/players  {key, name}              takes a player in, or renames them
//   POST /api/runs     {key, name, run, freed, captives, timeMs, attacks, difficulty}
//   GET  /api/scores?by=freed|time|attacks      the table; &limit=50&player=12
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { cleanName } from '../src/playerName.js';
import { BOARDS, Store } from './store.mjs';

const MAX_BODY = 4096;
const KEY = /^[\w-]{16,64}$/;

/** The settings, all from the environment. DEPLOY.md says what each is for. */
export function readConfig(env = process.env) {
    const number = (name, fallback) => {
        if (env[name] === undefined || env[name] === '') return fallback;
        const n = Number(env[name]);
        if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number, not "${env[name]}"`);
        return n;
    };
    return {
        host: env.HOST || '127.0.0.1',
        port: number('PORT', 8090),
        database: env.DATABASE_FILE || fileURLToPath(new URL('./data/scores.db', import.meta.url)),
        origins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
        ipHeader: (env.CLIENT_IP_HEADER || '').toLowerCase(),
        leastSeconds: number('MIN_RUN_SECONDS', 300),
        leastAttacks: number('MIN_RUN_ATTACKS', 30),
        writesPerMinute: number('WRITES_PER_MINUTE', 30),
        readsPerMinute: number('READS_PER_MINUTE', 240),
    };
}

class Refused extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

/** So many requests a minute from one address. */
class Limiter {
    constructor(perMinute) {
        this.perMinute = perMinute;
        this.seen = new Map();
        this.minute = 0;
    }

    allow(who, now = Date.now()) {
        const minute = Math.floor(now / 60000);
        if (minute !== this.minute) {
            this.minute = minute;
            this.seen.clear();
        }
        const n = (this.seen.get(who) || 0) + 1;
        this.seen.set(who, n);
        return n <= this.perMinute;
    }
}

async function readJson(req) {
    // Asking for this type also keeps other sites' pages from posting here unasked: their browser checks first.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new Refused(415, 'Send application/json');
    const parts = [];
    let size = 0;
    for await (const part of req) {
        size += part.length;
        if (size > MAX_BODY) throw new Refused(413, 'Too long');
        parts.push(part);
    }
    let body;
    try {
        body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    } catch {
        throw new Refused(400, 'Not JSON');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refused(400, 'Not an object');
    return body;
}

function readPlayer(body) {
    if (typeof body.key !== 'string' || !KEY.test(body.key)) throw new Refused(400, 'No player key');
    const name = cleanName(body.name);
    if (!name) throw new Refused(400, 'That name cannot be used');
    return { key: body.key, name };
}

/** A finished campaign, if it could be one. The game runs in the player's browser, so this stops nonsense, not a determined cheat. */
function readRun(body, config) {
    const whole = (name, min, max) => {
        const n = body[name];
        if (!Number.isInteger(n) || n < min || n > max) throw new Refused(422, `${name} is out of range`);
        return n;
    };
    if (typeof body.run !== 'string' || !KEY.test(body.run)) throw new Refused(400, 'No run id');
    if (typeof body.difficulty !== 'string' || !/^[a-z]{1,20}$/.test(body.difficulty)) throw new Refused(400, 'No difficulty');
    const captives = whole('captives', 1, 1000);
    return {
        run: body.run,
        difficulty: body.difficulty,
        captives,
        freed: whole('freed', 0, captives),
        timeMs: whole('timeMs', config.leastSeconds * 1000, 30 * 24 * 3600 * 1000),
        attacks: whole('attacks', config.leastAttacks, 10_000_000),
    };
}

/** The service, not yet listening. */
export function createService(config, store = new Store(config.database)) {
    const writes = new Limiter(config.writesPerMinute);
    const reads = new Limiter(config.readsPerMinute);

    const addressOf = (req) => {
        const header = config.ipHeader && req.headers[config.ipHeader];
        // In a list, the last address is the one our own proxy put there; the rest is whatever the caller claimed.
        return header ? String(header).split(',').pop().trim() : req.socket.remoteAddress || '';
    };

    async function answer(req, url) {
        const method = req.method === 'HEAD' ? 'GET' : req.method;
        const write = method === 'POST';
        if (!(write ? writes : reads).allow(addressOf(req))) throw new Refused(429, 'Too many requests');
        switch (`${method} ${url.pathname}`) {
            case 'GET /api/health':
                store.board('freed', 1);
                return { ok: true };
            case 'GET /api/scores': {
                const by = url.searchParams.get('by') || 'freed';
                if (!Object.hasOwn(BOARDS, by)) throw new Refused(400, 'No such table');
                const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 50));
                const player = parseInt(url.searchParams.get('player'), 10) || 0;
                return { by, rows: store.board(by, limit, player) };
            }
            case 'POST /api/players': {
                const { key, name } = readPlayer(await readJson(req));
                const player = store.savePlayer(key, name);
                return { player: player.id, name: player.name };
            }
            case 'POST /api/runs': {
                const body = await readJson(req);
                const who = readPlayer(body);
                const run = readRun(body, config);      // looked at before the player is taken in
                const player = store.savePlayer(who.key, who.name);
                store.saveRun(player.id, run);
                return { player: player.id, name: player.name, standing: store.standing(player.id) };
            }
            default:
                throw new Refused(404, 'Nothing here');
        }
    }

    const server = http.createServer(async (req, res) => {
        const send = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
            res.end(body === undefined ? undefined : JSON.stringify(body));
        };
        const origin = req.headers.origin;
        if (config.origins.length) res.setHeader('Vary', 'Origin');
        if (origin && config.origins.includes(origin)) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
            res.setHeader('Access-Control-Max-Age', '86400');
        }
        try {
            if (req.method === 'OPTIONS') return send(204);
            const url = URL.parse(req.url, 'http://service');
            if (!url) throw new Refused(400, 'Not an address');
            send(200, await answer(req, url));
        } catch (err) {
            if (!(err instanceof Refused)) console.error(`${req.method} ${req.url}:`, err);
            if (!req.complete) res.setHeader('Connection', 'close');    // the rest of what was being sent is not wanted
            send(err.status || 500, { error: err instanceof Refused ? err.message : 'Something went wrong' });
        }
    });
    server.requestTimeout = 15_000;
    return { server, store };
}
