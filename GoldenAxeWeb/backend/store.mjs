// Players and finished campaigns, kept in one SQLite file. Needs nothing but Node itself (22.13 or newer).
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
    id         INTEGER PRIMARY KEY,
    key_hash   TEXT NOT NULL UNIQUE,   -- the player's key lives in their browser; only its hash is kept
    name       TEXT NOT NULL,
    name_fixed INTEGER NOT NULL DEFAULT 0,   -- 1 once it was changed for them (admin.mjs rename): their own no longer counts
    created_at TEXT NOT NULL,
    seen_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
    id          INTEGER PRIMARY KEY,
    run         TEXT NOT NULL UNIQUE,  -- made by the game, so that a run sent twice is kept once
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    freed       INTEGER NOT NULL,
    captives    INTEGER NOT NULL,
    time_ms     INTEGER NOT NULL,
    attacks     INTEGER NOT NULL,
    difficulty  TEXT NOT NULL,
    finished_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_by_player ON runs(player_id);
`;

// The three tables, and what settles a tie in each.
export const BOARDS = {
    freed: 'freed DESC, time_ms ASC, attacks ASC',
    time: 'time_ms ASC, freed DESC, attacks ASC',
    attacks: 'attacks ASC, freed DESC, time_ms ASC',
};

const hash = (key) => createHash('sha256').update(key).digest('hex');

export class Store {
    /** @param {string} file where the database is, or ':memory:' */
    constructor(file) {
        if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
        this.db = new DatabaseSync(file);
        this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
        this.db.exec(SCHEMA);
        this.upsertPlayer = this.db.prepare(`
            INSERT INTO players (key_hash, name, created_at, seen_at) VALUES (?, ?, ?, ?)
            ON CONFLICT (key_hash) DO UPDATE SET name = CASE WHEN name_fixed THEN name ELSE excluded.name END, seen_at = excluded.seen_at
            RETURNING id, name`);
        this.insertRun = this.db.prepare(`
            INSERT INTO runs (run, player_id, freed, captives, time_ms, attacks, difficulty, finished_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run) DO NOTHING`);
        // Everybody once, with the best they have done on that table. The player asking is always
        // in the answer, however far down they stand.
        this.boards = Object.fromEntries(Object.entries(BOARDS).map(([by, order]) => [by, this.db.prepare(`
            WITH own AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY ${order}, id) AS nth FROM runs
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER (ORDER BY ${order}, id) AS rank FROM own WHERE nth = 1
            )
            SELECT ranked.rank, players.id AS player, players.name, freed, captives, time_ms AS timeMs, attacks, difficulty, finished_at AS finishedAt
            FROM ranked JOIN players ON players.id = ranked.player_id
            WHERE ranked.rank <= ? OR players.id = ?
            ORDER BY ranked.rank`)]));
    }

    /** Take a player in, or bring their name up to date. */
    savePlayer(key, name) {
        const now = new Date().toISOString();
        return this.upsertPlayer.get(hash(key), name, now, now);
    }

    /** @returns {boolean} false when this run had been kept already */
    saveRun(playerId, { run, freed, captives, timeMs, attacks, difficulty }) {
        return this.insertRun.run(run, playerId, freed, captives, timeMs, attacks, difficulty, new Date().toISOString()).changes > 0;
    }

    board(by, limit, player = 0) {
        return this.boards[by].all(limit, player);
    }

    /** Where a player stands on each table. */
    standing(player) {
        return Object.fromEntries(Object.keys(BOARDS).map((by) => [by, this.board(by, 0, player)[0]?.rank ?? null]));
    }

    // ---- For the person who looks after it (see admin.mjs) ----
    players() {
        return this.db.prepare(`
            SELECT players.id, name, created_at AS created, seen_at AS seen, COUNT(runs.id) AS runs
            FROM players LEFT JOIN runs ON runs.player_id = players.id GROUP BY players.id ORDER BY players.id`).all();
    }

    /** Give a player another name, which stays whatever they call themselves later. */
    rename(id, name) {
        return this.db.prepare('UPDATE players SET name = ?, name_fixed = 1 WHERE id = ?').run(name, id).changes > 0;
    }

    remove(id) {
        return this.db.prepare('DELETE FROM players WHERE id = ?').run(id).changes > 0;
    }

    /** A whole copy of the database as it stands, safe to take while the service is running. */
    backup(file) {
        this.db.prepare('VACUUM INTO ?').run(file);
    }

    close() {
        this.db.close();
    }
}
