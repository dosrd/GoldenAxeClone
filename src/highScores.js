import { cleanName } from './playerName.js';

/**
 * The player's name and the high scores: who is playing, what they finished, and the service that keeps it
 * (backend/, set up as DEPLOY.md says).
 *
 * All of it is for the live game. Played from this computer or the local network there is no service to talk
 * to: `on` is false, nobody is asked for a name and nothing is sent. To try it locally, start the service and
 * open the game with ?scores=http://127.0.0.1:8090/api
 *
 * Nothing here may ever hold up the game. A service that cannot be reached costs nothing but the table; a
 * finished run waits in the browser and is sent the next time the game is opened.
 */

const PLAYER_KEY = 'ziklag.player.v1';
const WAITING_KEY = 'ziklag.runs.v1';
const WAITING_MOST = 5;
const PATIENCE = 8000;                  // ms before the service is given up on
const REFUSED = [400, 413, 422];        // answers that will be the same however often the run is sent

/** Whether the game is being played from this computer or the local network, not from the live site. */
export function isLocal({ protocol, hostname }) {
    if (protocol === 'file:' || !hostname) return true;
    const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || /\.(localhost|local|test)$/.test(host) || host === '::1' || host === '0.0.0.0'
        || /^(127|10)\.\d+\.\d+\.\d+$/.test(host) || /^192\.168\.\d+\.\d+$/.test(host) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);
}

/**
 * Where the service is, or '' when there is none to use.
 * @param {string|null|undefined} configured what index.html says: <meta name="high-scores" content="/api">
 */
export function serviceAddress(location, configured) {
    const address = isLocal(location) ? new URLSearchParams(location.search).get('scores') : configured;
    return address && /^(https?:\/)?\//.test(address) ? address.replace(/\/+$/, '') : '';
}

/** An id nobody can guess. (crypto.randomUUID is only there on https pages.) */
export function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 754321 -> "12:34", and with hours "1:02:34" */
export function formatTime(ms) {
    const s = Math.floor(ms / 1000);
    const two = (n) => String(n).padStart(2, '0');
    const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export class HighScores {
    /** @param {{address: string, storage?: Storage|null, fetch?: typeof fetch}} from */
    constructor({ address, storage = null, fetch = (...a) => globalThis.fetch(...a) }) {
        this.address = address;
        this.storage = storage;
        this.fetch = fetch;
        this.memory = {};               // in place of a storage that cannot be used (private mode)
        this.sending = Promise.resolve(null);
        this.player = { key: newId(), name: '', id: 0, ...this.read(PLAYER_KEY) };
        this.player.name = cleanName(this.player.name);
    }

    /** Whether there are high scores at all where the game is being played. */
    get on() {
        return this.address !== '';
    }

    get name() {
        return this.player.name;
    }

    read(key) {
        try {
            return JSON.parse(this.storage.getItem(key)) ?? undefined;
        } catch {
            return this.memory[key];
        }
    }

    write(key, value) {
        this.memory[key] = value;
        try {
            this.storage.setItem(key, JSON.stringify(value));
        } catch {
            // kept for as long as the page is open
        }
    }

    async call(path, body) {
        const res = await this.fetch(this.address + path, {
            ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(PATIENCE),
        });
        if (!res.ok) throw Object.assign(new Error(`High scores answered ${res.status}`), { status: res.status });
        return res.json();
    }

    /** @returns {boolean} false when the name cannot be used */
    setName(text) {
        const name = cleanName(text);
        if (!name) return false;
        this.player.name = name;
        this.write(PLAYER_KEY, this.player);
        this.greet();
        return true;
    }

    /** Let the service know who is playing. It is told again with every run, so nothing hangs on this one. */
    async greet() {
        if (!this.on || !this.name) return;
        try {
            this.known(await this.call('/players', { key: this.player.key, name: this.name }));
        } catch (err) {
            console.warn('The player could not be saved:', err.message);
        }
    }

    known({ player }) {
        if (!player || player === this.player.id) return;
        this.player.id = player;
        this.write(PLAYER_KEY, this.player);
    }

    /**
     * A campaign is won: keep the run, and send it.
     * @param {{run: string, freed: number, captives: number, timeMs: number, attacks: number, difficulty: string}} run
     * @returns {Promise<{freed: number, time: number, attacks: number}|null>} the player's place on each table;
     *          null when the run could not be sent now
     */
    finish(run) {
        if (!this.on) return Promise.resolve(null);
        const waiting = (this.read(WAITING_KEY) || []).filter((r) => r.run !== run.run);
        this.write(WAITING_KEY, [...waiting, run].slice(-WAITING_MOST));
        return this.sendWaiting(run.run);
    }

    /** Send whatever has not got there yet, one lot at a time. Gives the standing after run `about`, if that one got there. */
    sendWaiting(about = '') {
        this.sending = this.sending.then(async () => {
            let standing = null;
            if (!this.on || !this.name) return standing;
            for (const run of this.read(WAITING_KEY) || []) {
                try {
                    const answer = await this.call('/runs', { ...run, key: this.player.key, name: this.name });
                    this.known(answer);
                    if (run.run === about) standing = answer.standing;
                } catch (err) {
                    console.warn('A finished run could not be saved:', err.message);
                    if (!REFUSED.includes(err.status)) return standing;      // it waits for the next time
                }
                this.write(WAITING_KEY, (this.read(WAITING_KEY) || []).filter((r) => r.run !== run.run));
            }
            return standing;
        });
        return this.sending;
    }

    /**
     * The table, best first.
     * @param {'freed'|'time'|'attacks'} by
     * @returns {Promise<Array<{rank: number, player: number, name: string, freed: number, captives: number, timeMs: number, attacks: number, difficulty: string}>>}
     */
    async table(by) {
        const { rows } = await this.call(`/scores?by=${by}&limit=50${this.player.id ? `&player=${this.player.id}` : ''}`);
        if (!Array.isArray(rows)) throw new Error('High scores answered something else');
        return rows;
    }
}
