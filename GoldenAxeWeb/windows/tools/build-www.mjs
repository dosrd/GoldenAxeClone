/**
 * Puts the game together for the Windows app, in windows/www: the game as it is in the browser, without the concept
 * pictures (which it never loads) and with the high scores off.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(HERE, '..', '..');
export const WWW = path.join(HERE, '..', 'www');

await rm(WWW, { recursive: true, force: true });
await mkdir(WWW, { recursive: true });
const concepts = path.join(GAME, 'assets', 'concepts');
const wanted = (f) => !path.basename(f).startsWith('.') && f !== concepts;
for (const part of ['src', 'vendor', 'assets', 'style.css']) await cp(path.join(GAME, part), path.join(WWW, part), { recursive: true, mode: constants.COPYFILE_FICLONE, filter: wanted });

let html = await readFile(path.join(GAME, 'index.html'), 'utf8');
const scores = '<meta name="high-scores" content="/api" />';
if (html.split(scores).length !== 2) throw new Error(`index.html has changed: "${scores}" is not in it exactly once`);
html = html.replace(scores, '<meta name="high-scores" content="off" />');
await writeFile(path.join(WWW, 'index.html'), html);
console.log(`The game is ready: ${path.relative(process.cwd(), WWW)}`);
