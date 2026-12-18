/**
 * Puts the Android app's web folder together, in android/www: the game as it is, with the phone's assets
 * (build-assets.mjs) and the few things in android/mobile that stand in for the desktop's.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { constants, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(HERE, '..', '..'), ANDROID = path.join(HERE, '..'), WWW = path.join(ANDROID, 'www');
const ASSETS = path.join(ANDROID, '.cache', 'assets');
if (!existsSync(path.join(ASSETS, 'env'))) throw new Error('Run "npm run assets" first.');

await rm(WWW, { recursive: true, force: true });
await mkdir(WWW, { recursive: true });
const plain = { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (f) => !/\/\.[^/]*$/.test(f) || f.includes('.cache') };
for (const [from, to] of [[path.join(GAME, 'src'), 'src'], [path.join(GAME, 'vendor'), 'vendor'], [path.join(ANDROID, 'mobile'), 'mobile'], [path.join(GAME, 'style.css'), 'style.css']]) await cp(from, path.join(WWW, to), plain);
for (const f of await readdir(ASSETS)) await cp(path.join(ASSETS, f), path.join(WWW, 'assets', f), plain);

let html = await readFile(path.join(GAME, 'index.html'), 'utf8');
const swap = (from, to) => {
    if (html.split(from).length !== 2) throw new Error(`index.html has changed: "${from}" is not in it exactly once`);
    html = html.replace(from, to);
};
swap('"three/addons/": "./vendor/three/addons/"', `"three/addons/": "./vendor/three/addons/",
                "three/addons/loaders/GLTFLoader.js": "./mobile/GLTFLoader.js",
                "./src/surfaceLoader.js": "./mobile/surfaceLoader.js"`);
swap('<meta name="high-scores" content="/api" />', '<meta name="high-scores" content="off" />');
await writeFile(path.join(WWW, 'index.html'), html);
console.log(`The web folder is ready: ${path.relative(process.cwd(), WWW)}`);
