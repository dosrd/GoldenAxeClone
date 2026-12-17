// Run with node --test tools/high-scores.test.mjs
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createService, readConfig } from '../backend/service.mjs';
import { Store } from '../backend/store.mjs';
import { HighScores, formatTime, isLocal, newId, serviceAddress } from '../src/highScores.js';
import { cleanName } from '../src/playerName.js';

const warn = console.warn;
console.warn = () => {};                // the game says in the console what could not be sent
const open = [];
after(() => {
    console.warn = warn;
    open.forEach((server) => server.close());
});

/** A browser's storage. */
function storage(kept = {}) {
    return { kept, getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); } };
}

async function service() {
    const { server } = createService(readConfig({}), new Store(':memory:'));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    open.push(server);
    return `http://127.0.0.1:${server.address().port}/api`;
}

const run = (more = {}) => ({ run: newId(), freed: 70, captives: 75, timeMs: 50 * 60000, attacks: 1400, difficulty: 'warrior', ...more });
const at = (url) => new URL(url);

test('there are high scores in the live game, and none in play on this computer', () => {
    for (const url of ['http://127.0.0.1:8080/', 'http://localhost:8080/?intro=0', 'http://[::1]:8080/', 'http://192.168.1.20:8080/', 'http://macbook.local/', 'file:///game/index.html']) {
        assert.ok(isLocal(at(url)), url);
        assert.equal(serviceAddress(at(url), '/api'), '', url);
    }
    assert.equal(serviceAddress(at('https://play.example.com/'), '/api'), '/api');
    assert.equal(serviceAddress(at('https://play.example.com/'), 'https://scores.example.com/api/'), 'https://scores.example.com/api');
    for (const none of ['off', '', undefined]) assert.equal(serviceAddress(at('https://play.example.com/'), none), '');
});

test('they can be tried locally by asking for them, but a link cannot point the live game elsewhere', () => {
    assert.equal(serviceAddress(at('http://127.0.0.1:8080/?scores=http://127.0.0.1:8090/api'), '/api'), 'http://127.0.0.1:8090/api');
    assert.equal(serviceAddress(at('http://127.0.0.1:8080/?scores=javascript:alert(1)'), '/api'), '');
    assert.equal(serviceAddress(at('https://play.example.com/?scores=https://evil.example/api'), '/api'), '/api');
});

test('with none, nothing is ever sent', async () => {
    const scores = new HighScores({ address: '', storage: storage(), fetch: () => assert.fail('it called out') });
    scores.setName('Ada');
    await scores.greet();
    assert.equal(await scores.finish(run()), null);
    assert.equal(await scores.sendWaiting(), null);
});

test('a finished run goes up, and the name and the player are remembered', async () => {
    const address = await service();
    const store = storage();
    const scores = new HighScores({ address, storage: store });
    assert.equal(scores.setName('<b>'), false);
    assert.equal(scores.setName(' Ada  Lovelace '), true);
    assert.deepEqual(await scores.finish(run()), { freed: 1, time: 1, attacks: 1 });

    const later = new HighScores({ address, storage: store });
    assert.equal(later.name, 'Ada Lovelace');
    const [row] = await later.table('time');
    assert.deepEqual([row.name, row.freed, row.captives, row.timeMs, row.attacks], ['Ada Lovelace', 70, 75, 3000000, 1400]);
    assert.equal(row.player, later.player.id);
    await later.finish(run({ attacks: 900 }));
    assert.equal((await later.table('attacks')).length, 1, 'the same player, once');
});

test('a run that cannot be sent waits, and is sent the next time', async () => {
    const address = await service();
    const store = storage();
    let up = false;
    const line = (...a) => (up ? fetch(...a) : Promise.reject(new TypeError('Failed to fetch')));
    const away = new HighScores({ address, storage: store, fetch: line });
    away.setName('Ada');
    assert.equal(await away.finish(run()), null);
    up = true;
    const back = new HighScores({ address, storage: store, fetch: line });
    await back.sendWaiting();
    assert.equal((await back.table('freed')).length, 1);
    assert.deepEqual(JSON.parse(store.kept['ziklag.runs.v1']), []);
});

test('a site without the service loses no run; a run the service will never take is let go', async () => {
    for (const [status, left] of [[404, 1], [405, 1], [429, 1], [503, 1], [422, 0]]) {
        const store = storage();
        const scores = new HighScores({ address: '/api', storage: store, fetch: async () => new Response('no', { status }) });
        scores.setName('Ada');
        assert.equal(await scores.finish(run()), null);
        assert.equal(JSON.parse(store.kept['ziklag.runs.v1']).length, left, `${status}`);
    }
    // a host that answers every address with the game's own page
    const store = storage();
    const scores = new HighScores({ address: '/api', storage: store, fetch: async () => new Response('<!DOCTYPE html>', { status: 200 }) });
    scores.setName('Ada');
    assert.equal(await scores.finish(run()), null);
    assert.equal(JSON.parse(store.kept['ziklag.runs.v1']).length, 1);
    await assert.rejects(scores.table('freed'));
});

test('a browser that keeps nothing still plays and still scores', async () => {
    const scores = new HighScores({ address: await service(), storage: null });
    scores.setName('Ada');
    assert.deepEqual(await scores.finish(run()), { freed: 1, time: 1, attacks: 1 });
});

test('names', () => {
    for (const good of ['Ada', 'Olúwaṣeun', '大輔', 'Mary-Jane O’Neil', 'player_1', 'J. R.']) assert.equal(cleanName(good), good);
    for (const bad of ['', ' ', 'A', '-Ada', 'a'.repeat(17), 'Ada<', 'Ada‮', '😀😀', null, 7]) assert.equal(cleanName(bad), '', String(bad));
    assert.equal(cleanName('Ada\nLove'), 'Ada Love');
});

test('times', () => {
    assert.deepEqual([0, 59999, 754321, 3754000].map(formatTime), ['0:00', '0:59', '12:34', '1:02:34']);
});
