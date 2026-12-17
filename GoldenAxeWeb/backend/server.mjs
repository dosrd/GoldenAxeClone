// Starts the high score service of Battle Axe 3D. How to set it up: ../DEPLOY.md
import { createService, readConfig } from './service.mjs';

const config = readConfig();
const { server, store } = createService(config);

server.listen(config.port, config.host, () => {
    console.log(`High scores on http://${config.host}:${config.port}/api, kept in ${config.database}`);
    console.log(config.origins.length
        ? `Pages allowed to call from another address: ${config.origins.join(', ')}`
        : 'Only pages on the same address may call (ALLOWED_ORIGINS is empty)');
});

// Asked to stop: finish what is being answered, then shut the database properly.
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close(() => {
        store.close();
        process.exit(0);
    }));
}
