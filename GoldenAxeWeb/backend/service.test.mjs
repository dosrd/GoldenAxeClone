// Run with node --test backend/service.test.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { createService, readConfig } from './service.mjs';
import { Store } from './store.mjs';

const open = [];
after(() => open.forEach((server) => server.close()));

/** A service of its own, with nobody in it, and a way to talk to it. */
async function start(env = {}) {
    const { server, store } = createService(readConfig({ ...env }), new Store(':memory:'));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    open.push(server);
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const call = async (path, init) => {
        const res = await fetch(base + path, init);
        return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() };
    };
    const post = (path, body, headers = {}) => call(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { store, call, post };
}

const player = (name) => ({ key: randomUUID(), name });
const run = (who, freed, minutes, attacks, more = {}) => ({
    ...who, run: randomUUID(), freed, captives: 75, timeMs: minutes * 60000, attacks, difficulty: 'warrior', ...more,
});
const names = (res) => res.body.rows.map((r) => r.name);

test('each table puts its own first, and everybody is in it once with their best', async () => {
    const { call, post } = await start();
    const [ada, ben, cai] = ['Ada', 'Ben', 'Cai'].map(player);
    await post('/runs', run(ada, 75, 60, 2000));
    await post('/runs', run(ada, 40, 30, 1500));
    await post('/runs', run(ben, 60, 40, 900));
    const last = await post('/runs', run(cai, 60, 35, 1800));
    assert.deepEqual(last.body.standing, { freed: 2, time: 2, attacks: 3 });

    assert.deepEqual(names(await call('/scores?by=freed')), ['Ada', 'Cai', 'Ben']);     // Cai and Ben freed as many: the quicker first
    const byTime = await call('/scores?by=time');
    assert.deepEqual(names(byTime), ['Ada', 'Cai', 'Ben']);
    assert.equal(byTime.body.rows[0].freed, 40, 'the row is the run that earned the place');
    assert.deepEqual(names(await call('/scores?by=attacks')), ['Ben', 'Ada', 'Cai']);
});

test('a run sent twice is kept once, as it first came', async () => {
    const { call, post, store } = await start();
    const first = run(player('Ada'), 50, 50, 1000);
    assert.equal((await post('/runs', first)).status, 200);
    assert.equal((await post('/runs', { ...first, freed: 75 })).status, 200);
    const { rows } = (await call('/scores')).body;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].freed, 50);
    assert.equal(store.players()[0].runs, 1);
});

test('a player far down the table is still shown their own place', async () => {
    const { call, post } = await start();
    for (let i = 0; i < 5; i++) await post('/runs', run(player(`Player ${i}`), 70 - i, 50, 1000));
    const me = player('Me');
    const { player: id } = (await post('/runs', run(me, 10, 50, 1000))).body;
    const { rows } = (await call(`/scores?limit=2&player=${id}`)).body;
    assert.deepEqual(rows.map((r) => [r.rank, r.name]), [[1, 'Player 0'], [2, 'Player 1'], [6, 'Me']]);
});

test('a new name goes on everything the player has done, and no key is ever shown', async () => {
    const { call, post } = await start();
    const me = player('Old name');
    await post('/runs', run(me, 10, 50, 1000));
    const renamed = await post('/players', { key: me.key, name: '  Débora   ben-Ami ' });
    assert.equal(renamed.body.name, 'Débora ben-Ami');
    const scores = await call('/scores');
    assert.deepEqual(names(scores), ['Débora ben-Ami']);
    assert.ok(!JSON.stringify(scores.body).includes(me.key));
});

test('a name changed by the keeper stays changed', async () => {
    const { call, post, store } = await start();
    const me = player('Something rude');
    const { player: id } = (await post('/runs', run(me, 10, 50, 1000))).body;
    assert.equal(store.rename(id, 'Gazelle'), true);
    await post('/players', me);
    await post('/runs', run(me, 20, 50, 1000));
    assert.deepEqual(names(await call('/scores')), ['Gazelle']);
    assert.equal(store.remove(id), true);
    assert.deepEqual(names(await call('/scores')), []);
});

test('what could not be a finished campaign is turned away, and leaves no player behind', async () => {
    const { post, store } = await start();
    const me = player('Ada');
    const bad = [
        run(me, 76, 50, 1000), run(me, -1, 50, 1000), run(me, 1.5, 50, 1000), run(me, '40', 50, 1000),
        run(me, 40, 4, 1000), run(me, 40, 50, 3), run(me, 40, 50, 1000, { captives: 1e9 }),
        run(me, 40, 50, 1000, { run: 'x' }), run(me, 40, 50, 1000, { difficulty: '<b>' }),
        run({ key: 'short', name: 'Ada' }, 40, 50, 1000), run({ ...me, name: '<script>' }, 40, 50, 1000), run({ ...me, name: 'A' }, 40, 50, 1000),
    ];
    for (const body of bad) {
        const { status } = await post('/runs', body);
        assert.ok(status === 400 || status === 422, `${status} for ${JSON.stringify(body)}`);
    }
    assert.equal((await post('/runs', '{')).status, 400);
    assert.equal((await post('/runs', '[]')).status, 400);
    assert.equal((await post('/runs', `"${'x'.repeat(9000)}"`)).status, 413);
    assert.equal((await post('/runs', run(me, 40, 50, 1000), { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal(store.players().length, 0);
});

test('only the pages named may call from another address', async () => {
    const { call } = await start({ ALLOWED_ORIGINS: 'https://play.example.com/, https://example.com' });
    const from = (origin, method = 'GET') => call('/scores', { method, headers: { Origin: origin } });
    assert.equal((await from('https://play.example.com')).headers.get('access-control-allow-origin'), 'https://play.example.com');
    assert.equal((await from('https://play.example.com', 'OPTIONS')).status, 204);
    assert.equal((await from('https://elsewhere.example')).headers.get('access-control-allow-origin'), null);
});

test('one address can only write so often, going by the last address in the proxy’s header', async () => {
    const { post } = await start({ WRITES_PER_MINUTE: '2', CLIENT_IP_HEADER: 'X-Forwarded-For' });
    const write = (forwarded) => post('/players', player('Ada'), { 'X-Forwarded-For': forwarded }).then((r) => r.status);
    const tries = [await write('1.1.1.1'), await write('9.9.9.9, 1.1.1.1'), await write('8.8.8.8, 1.1.1.1'), await write('2.2.2.2')];
    assert.deepEqual(tries, [200, 200, 429, 200]);
});

test('the rest is refused politely', async () => {
    const { call } = await start();
    assert.equal((await call('/health')).body.ok, true);
    assert.equal((await call('/nothing')).status, 404);
    assert.equal((await call('/scores?by=constructor')).status, 400);
    assert.equal((await call('/runs')).status, 404);
    assert.throws(() => readConfig({ PORT: 'eighty' }), /PORT must be a number/);
});
