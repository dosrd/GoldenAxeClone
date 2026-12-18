/**
 * The whole way from the game to the Windows app: windows/www, then the app in out/Battle Axe (start it with
 * "Battle Axe.exe"), then the same as one file to hand on, out/BattleAxe-Windows.zip.
 *
 *   npm run app
 *
 * It can be run on a Mac or on Windows. The first time it fetches Electron for Windows, about 130 MB.
 */
import { execFileSync } from 'node:child_process';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { WWW } from './build-www.mjs';

const WINDOWS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(WINDOWS, 'app'), OUT = path.join(WINDOWS, 'out');
const read = async (f) => JSON.parse(await readFile(f, 'utf8'));
const { productName: name, version } = await read(path.join(APP, 'package.json'));
const { version: electronVersion } = await read(path.join(WINDOWS, 'node_modules', 'electron', 'package.json'));
// Whose game it is, in the words the game itself uses at the start of its film.
const by = (/id="prologue-by"[^>]*>(.*?)<\/p>/s.exec(await readFile(path.join(WWW, 'index.html'), 'utf8'))?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

await rm(OUT, { recursive: true, force: true });
const [made] = await packager({
    dir: APP, out: OUT, name, platform: 'win32', arch: 'x64', electronVersion, appVersion: version,
    asar: true, ignore: [/icon\.ico$/], icon: path.join(APP, 'icon.ico'), extraResource: [WWW],
    appCopyright: by, win32metadata: { CompanyName: name, ProductName: name, FileDescription: name },
});
const folder = path.join(OUT, name);
await rename(made, folder);
await writeFile(path.join(folder, 'Read me.txt'), `BATTLE AXE ${version}, a test version for Windows 10 and 11
${by}

To play: double-click "${name}.exe" in this folder. Keep the folder together: the game is in it.

The first time, Windows may say "Windows protected your PC", because this test version is not signed.
Click "More info", then "Run anyway".

F11 or Alt+Enter   the whole screen, or a window
Esc                pause, settings and the list of controls
Quit               on the title screen and in the pause

Your progress is kept in %APPDATA%\\${name}. If the game does not start or runs badly, the file
log.txt in that folder says why: please send it along.
`.replace(/\n/g, '\r\n'));

const zip = path.join(OUT, 'BattleAxe-Windows.zip');
execFileSync('zip', ['-r', '-q', '-X', zip, name], { cwd: OUT, stdio: 'inherit' });
const mb = async (f) => `${Math.round((await stat(f)).size / 1e6)} MB`;
console.log(`\n${folder}\n${zip}  ${await mb(zip)}`);
