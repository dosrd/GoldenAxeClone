// Looking after the high scores by hand. Uses the same DATABASE_FILE as the service, and can be run beside it.
import { existsSync } from 'node:fs';
import { cleanName } from '../src/playerName.js';
import { readConfig } from './service.mjs';
import { Store } from './store.mjs';

const USAGE = `node backend/admin.mjs <command>
  list                  every player: number, name, finished runs, when last seen
  rename <number> <name>   it stays, whatever the player calls themselves later
  remove <number>       the player and all their runs, for good
  backup <file>         a whole copy of the database; the file must not exist yet`;

const [command, first, ...rest] = process.argv.slice(2);
const { database } = readConfig();
const run = {
    list(store) {
        console.table(store.players());
        return true;
    },
    rename(store) {
        const name = cleanName(rest.join(' '));
        if (!name) throw new Error('That name cannot be used');
        return store.rename(Number(first), name);
    },
    remove: (store) => store.remove(Number(first)),
    backup(store) {
        if (!first) throw new Error('Say which file to write');
        store.backup(first);
        return true;
    },
}[command];

if (!run) {
    console.error(USAGE);
    process.exit(1);
}
if (!existsSync(database)) {
    console.error(`There is no database at ${database}. Set DATABASE_FILE to the one the service uses.`);
    process.exit(1);
}
const store = new Store(database);
try {
    if (!run(store)) throw new Error(`There is no player ${first}`);
    if (command !== 'list') console.log('Done.');
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
} finally {
    store.close();
}
