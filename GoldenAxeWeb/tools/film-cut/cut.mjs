/**
 * Cuts the drawn opening together: painted pictures the camera moves over, and moving clips, each shot as long as the
 * words and sounds in src/cartoon.js need it to be. The film has no sound of its own; the game adds that.
 *
 *     node tools/film-cut/cut.mjs <cut list.json> [out.mp4]
 *
 * The cut list names for every shot of `drawnShots` one part, or a list of parts (all but the last with a `len`):
 *
 *     { "name": "opening", "pictures": "folder, as seen from the cut list",
 *       "shots": {
 *         "home": { "clip": "home.mp4", "in": 0.2 },                                   from that second on
 *         "well": { "still": "well.png", "from": [0.5, 0.5, 1], "to": [0.6, 0.5, 1.15] },  middle x, middle y, zoom
 *         "third": { "black": true },
 *         "found": [{ "still": "ash.png", "len": 4, "fadeIn": 0.6 }, { "clip": "found.mp4" }],
 *         "burned": { "alive": "burned.png", "from": [0.5, 0.5, 1], "to": [0.53, 0.47, 1.3], "fire": [{ "by": 0.005 }] } } }
 *
 * An `alive` picture is one that moves: fire, smoke, cloth, embers, eyes and mouths, and a camera that goes into its depth. All
 * that it may ask for is told in alive.py, which makes it; that needs a picture of its depth under the same name in `depth`
 * next to it, and these two, as they are on the computer at hand:
 *
 *     PYTHON    the Python that has torch (python3)
 *     SHARPEN   the network of sharpen.py, realesr-animevideov3.pth, with its whole path; without it the lines are only enlarged
 *     KEEP      a folder for what has been made, so that after a change only the parts that are different are made again
 *     ONLY      the names of some shots with commas between them: only these are cut, one after the other, for a quick look
 *
 * `from` and `to` move the camera over a clip as well; with `"ease": true` the move begins and ends gently. The game lays a
 * dark bar over the upper and the lower edge of the film; with `"bars": true` the camera over a clip or a still may look past
 * the edge of the picture by as much as the bar hides, so that a head or a sword near the edge can stand clear of it.
 * A clip that is too short for its shot is slowed down to fill it. `vf` adds an ffmpeg filter to any part.
 * The film is 1920 x 1080 unless the list gives another `"size": [w, h]`. A clip that came at 720p looks best with
 * `"sharp": true`: then it goes through sharpen.py first, which needs PYTHON and SHARPEN as well.
 * Written to assets/film/<name>.mp4 unless told otherwise; FILM in src/cartoon.js says which one the game shows.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawnShots } from '../../src/cartoon.js';

const FPS = 24;
const SLOWEST = 0.8;             // below this a clip looks slowed down
const BAR = 0.09;                // how much of the height a bar hides at least: .prologue::before in style.css has 9.5 %
// The colours of HD video, worked out that way and marked as such, so that the browser shows them as they were painted.
const HD = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

const [listFile, outFile] = process.argv.slice(2);
if (!listFile) {
    console.error('node tools/film-cut/cut.mjs <cut list.json> [out.mp4]');
    process.exit(1);
}
const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
const [W, H] = list.size || [1920, 1080];
const pictures = path.resolve(path.dirname(listFile), list.pictures || '.');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.resolve(outFile || path.join(root, 'assets/film', `${list.name}.mp4`));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'film-cut-'));
const { PYTHON = 'python3', SHARPEN = '', KEEP = work, ONLY = '' } = process.env;
const [alivePy, sharpenPy] = ['./alive.py', './sharpen.py'].map((f) => fileURLToPath(new URL(f, import.meta.url)));

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const probe = (file, what) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', what, '-of', 'csv=p=0', file]).toString().trim();

const sizeOf = (file) => probe(file, 'stream=width,height').split(',').map(Number);

/** The window (middle x, middle y, zoom) wandering over a picture, finer than a pixel so that a slow move is smooth. */
function wander({ from = [0.5, 0.5, 1], to = from, ease, bars }, frames) {
    const t = `min(on/${Math.max(1, frames - 1)},1)`;
    const k = ease ? `(${t}*${t}*(3-2*${t}))` : `(${t})`;
    const go = (i) => `(${from[i]}+(${to[i] - from[i]})*${k})`;
    const left = `min(max(${go(0)}-0.5/${go(2)},0),1-1/${go(2)})`;
    const past = bars ? BAR : 0;
    const top = `min(max(${go(1)}-0.5/${go(2)},-${past}/${go(2)}),1-${1 - past}/${go(2)})`;
    const [x0, x1, y0, y1] = [`W*(${left})`, `W*(${left}+1/${go(2)})`, `H*(${top})`, `H*(${top}+1/${go(2)})`];
    return `perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y0}':x2='${x0}':y2='${y1}':x3='${x1}':y3='${y1}':sense=source:interpolation=cubic:eval=frame`;
}

/** What takes long to make: made by `how(file)`, or taken as it was made the last time `from` the same things. */
function kept(name, from, files, how) {
    const age = files.map((f) => fs.statSync(f).mtimeMs);
    const mark = createHash('sha1').update(JSON.stringify([from, age])).digest('hex').slice(0, 12);
    const made = path.join(KEEP, `${name}-${mark}.mp4`);
    if (!fs.existsSync(made)) {
        fs.mkdirSync(KEEP, { recursive: true });
        const half = path.join(KEEP, `${mark}.part.mp4`);
        how(half);
        fs.renameSync(half, made);
    }
    return made;
}

/** A clip twice as large with crisp lines. */
function sharp(clip) {
    if (!SHARPEN) {
        console.warn(`  ${path.basename(clip)} is not sharpened: SHARPEN does not say where the network is`);
        return clip;
    }
    return kept(path.basename(clip, '.mp4'), [clip, 'sharp'], [clip, sharpenPy], (file) =>
        execFileSync(PYTHON, [sharpenPy, clip, file, SHARPEN], { stdio: ['ignore', 'ignore', 'inherit'] }));
}

/** A painted picture that moves, `at` seconds into its shot: made by alive.py. */
function living(part, frames, at) {
    const { vf, fadeIn, fadeOut, len, ...what } = part;         // these are done here, as for any other part
    const picture = path.join(pictures, part.alive);
    const job = {
        picture, depth: path.join(path.dirname(picture), 'depth', path.basename(picture)), size: [W, H], fps: FPS, frames, at,
        sharpen: SHARPEN, voices: path.join(root, 'assets/voices/v2'), part: what,
    };
    return kept(path.basename(part.alive, '.png'), job, [picture, job.depth, alivePy, sharpenPy], (file) => {
        const jobFile = path.join(work, 'job.json');
        fs.writeFileSync(jobFile, JSON.stringify({ ...job, out: file }));
        execFileSync(PYTHON, [alivePy, jobFile], { stdio: ['ignore', 'inherit', 'inherit'] });
    });
}

/** One part of a shot, as a file with exactly `frames` pictures, beginning `at` seconds into the shot. */
function render(part, frames, file, name, at) {
    const secs = frames / FPS;
    const fill = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos:out_color_matrix=bt709:out_range=tv,crop=${w}:${h}`;
    const chain = [];
    let input;
    /** The camera over a picture of w x h: it takes from as much of it as there is, up to twice the size of the film. */
    const camera = (w, h) => {
        const fine = Math.min(2, Math.max(1, Math.min(w / W, h / H)));
        const [bw, bh] = [W, H].map((n) => 2 * Math.round(n * fine / 2));
        return [`${fill(bw, bh)},format=yuv444p`, wander(part, frames), `scale=${W}:${H}:flags=lanczos`];
    };
    if (part.black) input = ['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${FPS}`];
    else if (part.still) {
        const src = path.join(pictures, part.still);
        input = ['-loop', '1', '-framerate', String(FPS), '-i', src];
        chain.push(...camera(...sizeOf(src)));
    } else {
        const src = part.alive ? living(part, frames, at) : part.sharp ? sharp(path.join(pictures, part.clip)) : path.join(pictures, part.clip);
        const start = part.in || 0;
        const have = Number(probe(src, 'format=duration')) - start;
        const slow = Math.max(1, secs / have);
        if (1 / slow < SLOWEST) console.warn(`  ${name}: ${part.clip} has ${have.toFixed(1)} s for ${secs.toFixed(1)} s, so it runs at ${(100 / slow).toFixed(0)} %`);
        input = ['-ss', String(start), '-i', src];
        // A clip that does not say how its colours are meant is taken for ordinary HD video.
        if (probe(src, 'stream=color_space').startsWith('unknown')) chain.push('setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv');
        chain.push(`setpts=(PTS-STARTPTS)*${slow.toFixed(5)}`, `fps=${FPS}`, 'tpad=stop_mode=clone:stop_duration=1',
            ...(part.from && !part.alive ? camera(...sizeOf(src)) : [fill(W, H)]));
    }
    if (part.vf) chain.push(part.vf);
    if (part.fadeIn) chain.push(`fade=t=in:st=0:d=${part.fadeIn}`);
    if (part.fadeOut) chain.push(`fade=t=out:st=${(secs - part.fadeOut).toFixed(3)}:d=${part.fadeOut}`);
    chain.push('setsar=1', 'format=yuv420p');
    ffmpeg(...input, '-an', '-vf', chain.join(','), '-frames:v', String(frames), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '8', ...HD, file);
}

try {
    const files = [];
    const cuts = [];
    let done = 0;
    for (const shot of drawnShots({}).filter((s) => s.len < Infinity && (!ONLY || ONLY.split(',').includes(s.name)))) {
        const what = list.shots[shot.name];
        if (!what) throw new Error(`Nothing is given for the shot "${shot.name}"`);
        const parts = Array.isArray(what) ? what : [what];
        const first = Math.round(shot.from * FPS);
        const all = Math.round((shot.from + shot.len) * FPS) - first;
        let left = all;
        cuts.push((Math.max(0, done - 0.5) / FPS).toFixed(4));       // half a picture early, so that rounding cannot put it one too late
        done += all;
        parts.forEach((part, i) => {
            const frames = i < parts.length - 1 ? Math.min(left, Math.round(part.len * FPS)) : left;
            const at = (all - left) / FPS;
            left -= frames;
            if (frames <= 0) return;
            const file = path.join(work, `${String(files.length).padStart(2, '0')}.mp4`);
            render(part, frames, file, shot.name, at);
            files.push(file);
        });
        console.log(`${shot.from.toFixed(1).padStart(6)} s  ${shot.name}`);
    }
    const joined = path.join(work, 'all.txt');
    fs.writeFileSync(joined, files.map((f) => `file '${f}'\n`).join(''));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    // The index goes first, so that the film can begin before all of it has come.
    ffmpeg('-f', 'concat', '-safe', '0', '-i', joined, '-an', '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-crf', String(list.crf ?? 20),
        '-pix_fmt', 'yuv420p', ...HD, '-force_key_frames', cuts.join(','), '-movflags', '+faststart', out);
    console.log(`${out}: ${Number(probe(out, 'format=duration')).toFixed(2)} s, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
