"""
Brings a painted picture to life for the opening film. The camera goes into the depth of the painting, fire flickers, smoke
rises, cloth and hair move in the wind, embers fly, eyes blink and mouths move with the voices. Nothing is painted anew.

    python tools/film-cut/alive.py <job.json>

cut.mjs writes the job and calls this for every part of a cut list that has an "alive" picture. The job:

    { "picture": "home.png", "depth": "depth/home.png", "out": "clip.mp4", "size": [2560, 1440], "fps": 24, "frames": 96,
      "at": 0,                                  seconds into the shot at which the part begins; all times below count from the shot
      "sharpen": "realesr-animevideov3.pth",    see sharpen.py; without it the picture is only enlarged
      "voices": "assets/voices/v2", "part": { ...what the cut list says... } }

What a part may ask for. Places are fractions of the picture, from its upper left corner. An "area" is a list of corners,
or [x, y, half width, half height] for an oval. "near": [a, b] limits a thing to what lies that near (0 far, 1 close).

    from, to, ease        the camera, [middle x, middle y, zoom]; ease is true, "out" (arrives gently) or "in"
    path                  or a list of [second, x, y, zoom], which it passes smoothly
    deep                  how much nearer things move more than those far away (0.5), or a list of [second, how much]
    drift                 [how far, seconds for once there and back]: the camera sways a little from side to side
    shake, hits           [how far, how fast]; and a list of [second, how far] for single blows
    sway                  [{ area, root, tip, by, hz, waves, phase }]  cloth and hair, held at the root, moving most at the tip
    bob                   [{ area, near, by, hz, phase, hop }]         up and down as a whole, as a rider does
    slide                 [{ area, near, by, from, to }]               from one second to another, once
    fire                  [{ area, by, hz, light }]                    flames: what is bright and yellow in the area
    coals                 [{ area, light, hz }]                        glowing spots
    smoke                 [{ area, near, to, every }]                  painted smoke, drifting "to" so far in a second; only where there
                          is nothing but sky or hills behind it, for it takes along what it is in front of
    haze                  [{ area, near, colour, much, wind, size }]   smoke that is added
    flying                [{ kind, n, area, wind, life, size, near, from, to }]   ember, ash, mote, dirt, drop, puff, bird;
                          with "burst": true all at once at `from`
    glow                  [{ at, r, colour, much, rays, near }]        the sun, behind whatever is nearer than near
    glint, sheen          [{ t, len, from, to, size }], [{ t, len, area, from, to, wide, much }]   light on a blade
    blink                 [{ eyes: [[x, y, half width, half height, slant]], t: [seconds] }]   the open eye is pressed together, or with
                          "drawn": true a lid is drawn over it, for eyes with the brow close above them
    speak                 [{ mouth: [x, y, half width, depth of the jaw, slant], open, voice, t }]   moved by the loudness of the voice;
                          "side": [x of the lips, of the corner of the mouth, of the hinge of the jaw] for a face seen from the side;
                          "line": [[x, y], ...] along the line between the lips, where a dark beard close by would be taken for it
    grade                 { light, warm, dark edges }

Needs numpy, opencv-python-headless and torch, and ffmpeg. The depth pictures were made with Depth Anything V2 (small).
"""
import json
import math
import os
import subprocess
import sys

import cv2
import numpy as np
import torch
from torch.nn import functional as F

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sharpen import HD, OWN, Compact  # noqa: E402

TAU = 2 * math.pi
DEVICE = 'mps' if torch.backends.mps.is_available() else 'cpu'
FIELD = (288, 512)      # the grid on which slow, smooth movement is worked out
FLAMES = (576, 1024)    # and the finer one for flames, which have solid things between them
EDGE = 0.1              # so much of the picture is mirrored above and below it, for a camera that looks past the edge
MARCH = 26              # steps from near to far in which the depth is searched, before it is found more closely
RIM = 9                 # how wide the rim is that goes with whatever is nearer, out of 1024
STEEP = 7               # how far around a place an edge is looked for, out of 1024
BACK = (1152, 2048)     # the size of the second layer: the painting without what stands in front, along its edges
REACH = 0.13            # how far behind an edge it goes, as a share of the width, for a thing that is nearer by 1
GAP = (0.0008, 0.0028)  # how far apart near and far must have moved for it to show, as a share of the width: from, fully from
CALM = 0.4              # how much the painting is softened where it has more detail than the film: less, and thin lines flicker


def tensor(a):
    return torch.from_numpy(np.ascontiguousarray(a, np.float32)).to(DEVICE)


def smooth(a, b, x):
    """From 0 at a to 1 at b, gently at both ends; a may be the larger one."""
    k = ((x - a) / (b - a)).clamp(0, 1) if torch.is_tensor(x) else min(max((x - a) / (b - a), 0), 1)
    return k * k * (3 - 2 * k)


# ---- The picture ------------------------------------------------------------------------------------------------------

def enlarged(file, weights):
    """The picture twice as large with crisp lines, kept next to the others of its kind so that it is made only once."""
    im = cv2.cvtColor(cv2.imread(file), cv2.COLOR_BGR2RGB)
    h, w = im.shape[:2]
    plain = cv2.resize(im, (w * 2, h * 2), interpolation=cv2.INTER_LANCZOS4)
    if not weights:
        return plain
    folder = os.path.join(os.path.dirname(weights), 'enlarged')
    kept = os.path.join(folder, f'{os.path.basename(file)}-{int(os.path.getmtime(file))}.png')
    if os.path.exists(kept):
        return cv2.cvtColor(cv2.imread(kept), cv2.COLOR_BGR2RGB)
    net = Compact()
    saved = torch.load(weights, map_location='cpu', weights_only=True)
    net.load_state_dict(saved.get('params', saved))
    net.eval().to(DEVICE)
    out = np.zeros((h * 2, w * 2, 3), np.float32)
    tile, lap = 512, 16
    x = tensor(im).permute(2, 0, 1)[None] / 255
    with torch.inference_mode():
        for y0 in range(0, h, tile):
            for x0 in range(0, w, tile):
                a, b = max(y0 - lap, 0), max(x0 - lap, 0)
                part = F.avg_pool2d(net(x[:, :, a:y0 + tile + lap, b:x0 + tile + lap]), 2).clamp(0, 1)[0].permute(1, 2, 0).cpu().numpy()
                part = part[(y0 - a) * 2:(y0 - a + tile) * 2, (x0 - b) * 2:(x0 - b + tile) * 2]
                out[y0 * 2:y0 * 2 + part.shape[0], x0 * 2:x0 * 2 + part.shape[1]] = part
    out = (out * 255 * (1 - OWN) + plain.astype(np.float32) * OWN + 0.5).clip(0, 255).astype(np.uint8)
    os.makedirs(folder, exist_ok=True)
    cv2.imwrite(kept, cv2.cvtColor(out, cv2.COLOR_RGB2BGR))
    return out


def mask(area, size, soft=0.012, hard=None):
    """An area as a picture of `size` (h, w), soft at its border."""
    h, w = size
    m = np.zeros((h, w), np.float32)
    if area is None:
        m[:] = 1
        return m
    if not isinstance(area[0], (list, tuple)):
        x, y, rx, ry = area
        u = (np.arange(w) + 0.5) / w
        v = (np.arange(h) + 0.5) / h
        r = np.sqrt(((u[None] - x) / rx) ** 2 + ((v[:, None] - y) / ry) ** 2)
        k = np.clip((1.25 - r) / 0.5, 0, 1)
        return (k * k * (3 - 2 * k)).astype(np.float32)
    if not isinstance(area[0][0], (list, tuple)):
        area = [area]                       # several pieces are given as a list of lists of corners
    for piece in area:
        cv2.fillPoly(m, [np.array([[x * w * 16, y * h * 16] for x, y in piece], np.int32)], 1, cv2.LINE_8, 4)
    if soft > 0:
        s = soft * w
        m = cv2.GaussianBlur(m, (0, 0), s)
    return m


class Noise:
    """Soft clouds that repeat, to be read at any place and time."""

    def __init__(self, seed, n=256, octaves=((4, 1), (8, 0.6), (16, 0.36), (32, 0.2))):
        rng = np.random.default_rng(seed)
        out = np.zeros((4, n, n), np.float32)
        for c in range(4):
            for octave, much in octaves:
                g = rng.standard_normal((octave, octave)).astype(np.float32)
                g = np.pad(g, 2, mode='wrap')
                big = cv2.resize(g, None, fx=n / octave, fy=n / octave, interpolation=cv2.INTER_CUBIC)
                pad = 2 * n // octave
                out[c] += much * big[pad:pad + n, pad:pad + n]
            out[c] /= out[c].std()
        out = np.pad(out, ((0, 0), (0, 1), (0, 1)), mode='wrap')
        self.tile = tensor(out)[None]
        self.n = n

    def __call__(self, u, v):
        """Four clouds at the places (u, v), one repeat for every whole number: about -2 to 2."""
        g = torch.stack(((u % 1) * 2 - 1, (v % 1) * 2 - 1), -1)
        return F.grid_sample(self.tile, g[None], mode='bilinear', align_corners=True)[0]


# ---- The camera ---------------------------------------------------------------------------------------------------------

class Camera:
    def __init__(self, part, secs, at):
        keys = part.get('path')
        ease = part.get('ease')
        if not keys:
            a = part.get('from', [0.5, 0.5, 1])
            keys = [[at, *a], [at + secs, *part.get('to', a)]]
        elif ease is None:
            ease = True
        self.keys = keys
        self.ease = ease
        # Where it sees most of the painting, it sees it just as it was painted.
        least = min(k[3] for k in keys)
        widest = [k[1:3] for k in keys if k[3] < least * 1.02]
        self.rest = part.get('rest') or [(min(c) + max(c)) / 2 for c in zip(*widest)] + [least]
        self.deep = part.get('deep', 0.5)
        if not isinstance(self.deep, list):
            self.deep = [[at, self.deep]]
        self.level = part.get('level', 0.35)      # what lies this near keeps to the path
        self.drift = part.get('drift')
        self.shake = part.get('shake')
        self.hits = part.get('hits', [])
        self.at = at
        self.rng = np.random.default_rng(5)
        self.seeds = self.rng.uniform(0, TAU, 12)

    def eased(self, k):
        if self.ease == 'out':
            return 1 - (1 - k) ** 3
        if self.ease == 'in':
            return k ** 3
        return k * k * (3 - 2 * k) if self.ease else k

    def where(self, t):
        keys = self.keys
        i = 0
        while i < len(keys) - 2 and t >= keys[i + 1][0]:
            i += 1
        a, b = keys[i], keys[min(i + 1, len(keys) - 1)]
        k = self.eased(min(max((t - a[0]) / max(b[0] - a[0], 1e-6), 0), 1))
        x, y = (a[j] + (b[j] - a[j]) * k for j in (1, 2))
        z = math.exp(math.log(a[3]) + (math.log(b[3]) - math.log(a[3])) * k)
        if self.shake:
            much, hz = self.shake
            f = [math.sin(TAU * hz * r * (t + 3) + p) for r, p in zip((1, 0.63, 1.37, 1, 0.57, 1.41), self.seeds)]
            x += much * (f[0] + f[1] + 0.5 * f[2]) / 2.5
            y += much * 1.4 * (f[3] + f[4] + 0.5 * f[5]) / 2.5
        for when, much in self.hits:
            if t >= when:
                y += much * math.exp(-(t - when) * 9) * math.cos(TAU * 7 * (t - when))
        return x, y, z

    def state(self, t):
        """What the middle and the width of the view are, for a depth q: both straight lines in it."""
        x, y, z = self.where(t)
        xr, yr, zr = self.rest
        side = 0
        if self.drift:
            far, secs = self.drift
            side = far * math.sin(TAU * (t - self.at) / secs - math.pi / 2)
        deep = float(np.interp(t, *zip(*self.deep)))
        return x, y, math.log(zr / z), xr, yr, 1 / zr, side, deep

    def over(self, t):
        """By how much the camera looks past the picture: sideways, and up or down beyond what is mirrored there."""
        st, worst = self.state(t), [0, 0]
        for q in (0, self.level, 1):
            x, y, wide = self.see(st, q)
            worst = [max(worst[0], wide / 2 - x, x + wide / 2 - 1), max(worst[1], wide / 2 - y - EDGE, y + wide / 2 - 1 - EDGE)]
        return worst

    def see(self, st, q):
        """Middle x, middle y and width of what is seen at depth q."""
        x, y, lz, xr, yr, wr, side, deep = st
        m = 1 + deep * (q - self.level)
        wide = wr * (torch.exp(lz * m) if torch.is_tensor(q) else math.exp(lz * m))
        return xr + (x - xr) * m + side * (q - self.level), yr + (y - yr) * m, wide

    def project(self, st, u, v, q):
        """A place in the picture at depth q, as a fraction of the film's picture."""
        x, y, wide = self.see(st, q)
        return (u - x) / wide + 0.5, (v - y) / wide + 0.5, 1 / wide


# ---- What flies through the air -----------------------------------------------------------------------------------------

KINDS = {               # colour, seconds of life, size in pixels of a picture 1440 high
    'ember': ((255, 104, 24), (1.6, 3.4), (1.2, 3.2)),
    'ash': ((168, 158, 160), (4, 7), (1.6, 4.5)),
    'mote': ((255, 224, 150), (3, 6), (1.2, 3.4)),
    'dirt': ((74, 46, 30), (0.45, 0.9), (1.5, 6)),
    'drop': ((214, 238, 255), (0.3, 0.42), (1.4, 2.6)),
    'puff': ((236, 160, 96), (0.9, 1.8), (90, 220)),
    'bird': ((58, 44, 48), (14, 18), (9, 15)),
}


class Flying:
    """One swarm. Every one of them has its own clock, and starts somewhere else each time that runs out."""

    def __init__(self, what, i, at, aspect):
        self.kind = what['kind']
        colour, life, size = KINDS[self.kind]
        self.colour = what.get('colour', colour)
        self.n = what.get('n', 40)
        self.area = what.get('area', [0, 0, 1, 1])
        self.wind = what.get('wind', [0.02, -0.06])
        self.life = what.get('life', life)
        self.size = what.get('size', size)
        self.near = what.get('near', [0.3, 1.2])
        self.much = what.get('much', 1)
        self.fall = what.get('fall', {'dirt': 0.9, 'drop': 0.5}.get(self.kind, 0))      # heights in a second, every second
        self.begin, self.end = what.get('from', -99), what.get('to', 1e9)
        self.burst = 'burst' in what                    # all at once at `from`, and never again
        self.aspect = aspect
        rng = np.random.default_rng(100 + i)
        self.r = rng.random((self.n, 12))
        self.seed = 1000 * (i + 1)

    def each(self, t):
        a0, a1 = self.life
        for i in range(self.n):
            r = self.r[i]
            life = a0 + (a1 - a0) * r[0]
            if self.burst:
                clock = t - self.begin - r[1] * 0.12
                turn, age = 0, clock
                if clock < 0 or clock > life:
                    continue
            else:
                clock = t + r[1] * life + 50
                turn, age = divmod(clock, life)
                born = t - age
                if born < self.begin or born > self.end:
                    continue
            p = np.random.default_rng(self.seed + i * 7919 + int(turn)).random(6)
            yield r, p, age, life

    def draw(self, light, cover, shade, t, cam, st, scale, reach):
        """Embers, motes and drops are added as light; ash, dirt and puffs cover what is behind them."""
        H, W = light.shape[:2]
        x0, y0, x1, y1 = self.area
        glowing = self.kind in ('ember', 'mote', 'drop')
        for r, p, age, life in self.each(t):
            k = age / life
            q = self.near[0] + (self.near[1] - self.near[0]) * r[2]
            u, v = x0 + (x1 - x0) * p[0], y0 + (y1 - y0) * p[1]
            wx, wy = self.wind
            # Sizes grow with nearness, as they would in front of a camera.
            size = (self.size[0] + (self.size[1] - self.size[0]) * r[3] ** 2.2) * (0.6 + 0.7 * q)

            def place(a):
                if self.fall:
                    return u + (p[2] - 0.5) * 2 * wx * a, v + wy * (0.5 + 0.8 * p[3]) * a + self.fall * a * a
                if self.kind == 'bird':
                    return u + wx * (0.9 + 0.2 * r[6]) * a, v + wy * a + 0.006 * math.sin(TAU * (0.11 * a + r[7]))
                swing = 0.004 + 0.01 * r[4]
                hz = 0.25 + 0.5 * r[5]
                go = 0.6 + 0.8 * r[6]
                return (u + wx * go * a + swing * math.sin(TAU * (hz * a + r[7])) + 0.4 * swing * math.sin(TAU * (2.3 * hz * a + r[8])),
                        v + wy * go * a + self.aspect * 0.6 * swing * math.sin(TAU * (0.8 * hz * a + r[9])))

            now, was = place(age), place(max(age - 1 / 40, 0))
            (ax, ay, z), (bx, by, _) = cam.project(st, *now, q), cam.project(st, *was, q)
            if not (-0.1 < ax < 1.1 and -0.1 < ay < 1.1):
                continue
            size *= scale * min(z, 2.2) ** 0.7
            fade = min(1, k / 0.12) * min(1, (1 - k) / 0.35) * self.much
            if self.kind == 'ember':
                fade *= 0.65 + 0.35 * math.sin(TAU * (3 + 4 * r[10]) * t + TAU * r[11])
            if self.kind == 'mote':
                fade *= 0.4 + 0.3 * math.sin(TAU * (0.3 + 0.5 * r[10]) * t + TAU * r[11])
            if fade <= 0.02:
                continue
            a, b = [(int(x * W * 16), int(y * H * 16)) for x, y in ((ax, ay), (bx, by))]
            if self.kind == 'puff':
                # Puffs go on a coarse sheet that is made soft afterwards.
                s = reach.shape[1] / W
                rad = size * (0.35 + 0.9 * math.sqrt(k))
                fade = min(1, k / 0.1) * (1 - k) * self.much
                sheet = np.zeros_like(reach)
                cv2.circle(sheet, (int(ax * reach.shape[1]), int(ay * reach.shape[0])), max(1, int(rad * s)), fade, -1, cv2.LINE_AA)
                np.maximum(reach, cv2.GaussianBlur(sheet, (0, 0), max(1, rad * s * 0.35)), out=reach)
                continue
            if self.kind == 'bird':
                beat = math.sin(TAU * (2.2 + 1.2 * r[8]) * t + TAU * r[9]) * (1 if math.sin(TAU * (0.16 * t + r[10])) > -0.45 else 0.12)
                wings = np.array([(-1, -0.15 - 0.55 * beat), (-0.5, -0.32 - 0.2 * beat), (0, 0.06), (0.5, -0.32 - 0.2 * beat), (1, -0.15 - 0.55 * beat)])
                wings = ((wings * size + (ax * W, ay * H)) * 16).astype(np.int32)
                thick = max(1, int(round(size * 0.2)))
                cv2.polylines(cover, [wings], False, int(255 * min(1, k / 0.04) * min(1, (1 - k) / 0.04) * 0.85 * self.much), thick, cv2.LINE_AA, 4)
                cv2.polylines(shade, [wings], False, self.colour, thick + 2, cv2.LINE_8, 4)
                continue
            if glowing:
                c = [int(v_ * fade) for v_ in self.colour]
                if size > 1.6:
                    cv2.line(light, a, b, c, max(1, int(round(size * 1.4))), cv2.LINE_AA, 4)
                    cv2.circle(light, a, int(size * 0.8 * 16), c, -1, cv2.LINE_AA, 4)
                else:
                    cv2.line(light, a, b, c, max(1, int(round(size))), cv2.LINE_AA, 4)
                continue
            # Flakes of ash and crumbs of earth: ragged bits that tumble.
            turn = math.pi * (r[10] + age * (0.4 + 1.6 * r[11]))
            flat = abs(math.cos(turn * 1.7)) * 0.75 + 0.25
            around = TAU * (np.arange(6) + 0.7 * r[:6]) / 6
            out = size * 1.15 * (0.45 + 0.75 * r[5:11])
            x_, y_ = out * np.cos(around), out * np.sin(around) * flat
            bit = np.stack((x_ * math.cos(turn) - y_ * math.sin(turn), x_ * math.sin(turn) + y_ * math.cos(turn)), 1)
            tone = 0.35 if self.kind == 'ash' and r[8] < 0.3 else 1
            cv2.fillPoly(cover, [((bit + (ax * W, ay * H)) * 16).astype(np.int32)], int(255 * min(1, fade)), cv2.LINE_AA, 4)
            cv2.fillPoly(shade, [((bit * 1.5 + (ax * W, ay * H)) * 16).astype(np.int32)], [int(v_ * tone) for v_ in self.colour], cv2.LINE_8, 4)


# ---- The living picture --------------------------------------------------------------------------------------------------

def loudness(file, fps):
    """How loud a voice is, picture by picture, from 0 to 1."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', file, '-ac', '1', '-ar', '24000', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32)
    n = int(24000 / fps)
    a = a[:len(a) // n * n].reshape(-1, n)
    e = np.sqrt((a * a).mean(1))
    e = e / max(np.percentile(e, 95), 1e-6)
    return np.clip(e, 0, 1) ** 0.7


class Alive:
    def __init__(self, job):
        self.job = job
        part = self.part = job['part']
        self.W, self.H = job['size']
        self.fps, self.frames = job['fps'], job['frames']
        self.at = job.get('at', 0)
        W, H = self.W, self.H
        im = enlarged(job['picture'], job.get('sharpen'))
        h, w = im.shape[:2]
        self.aspect = w / h
        pad = int(h * EDGE)
        self.stretch = (h + 2 * pad) / h
        im = cv2.copyMakeBorder(im, pad, pad, 0, 0, cv2.BORDER_REFLECT_101)
        self.tex = tensor(im).permute(2, 0, 1)[None] / 255
        self.whole = self.tex

        d = cv2.imread(job['depth'], cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
        # The outline of a thing belongs to the thing, and so does a little of what is around it: there the cut is not seen.
        d = cv2.dilate(d, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (RIM, RIM)))
        # Edges are made steep: what lies half-way up one is neither the thing nor what is behind it. Only the closest
        # surroundings count, or an arm held before a wall and beside a jar would be taken for the edge of the jar.
        around = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (STEEP, STEEP))
        far, close = cv2.erode(d, around), cv2.dilate(d, around)
        k = np.clip(((d - far) / np.maximum(close - far, 1e-6) - 0.5) * 5 + 0.5, 0, 1)
        k = k * np.clip((close - far - 0.03) / 0.03, 0, 1) + (d - far) / np.maximum(close - far, 1e-6) * (1 - np.clip((close - far - 0.03) / 0.03, 0, 1))
        d = cv2.GaussianBlur(far + (close - far) * k, (0, 0), 0.6)
        self.deepness = d
        back, behind = self.backdrop(im[pad:pad + h], d)
        pad = int(BACK[0] * EDGE)
        self.back = tensor(cv2.copyMakeBorder(back, pad, pad, 0, 0, cv2.BORDER_REFLECT_101)).permute(2, 0, 1)[None] / 255
        self.small = cv2.resize(d, FIELD[::-1], interpolation=cv2.INTER_AREA)
        pad = int(round(d.shape[0] * EDGE))
        # How near a place is, and the farthest and the nearest around it: between them lies an edge one can look behind.
        # And how near the second layer is.
        self.q = tensor(np.stack([cv2.copyMakeBorder(x, pad, pad, 0, 0, cv2.BORDER_REFLECT_101) for x in (d, cv2.erode(d, around), cv2.dilate(d, around), behind)]))[None]

        ys, xs = torch.meshgrid((torch.arange(H, device=DEVICE) + 0.5) / H - 0.5, (torch.arange(W, device=DEVICE) + 0.5) / W - 0.5, indexing='ij')
        self.ox, self.oy = xs, ys
        # The depth is searched on a coarser grid that reaches a little over the edge.
        gh, gw = H // 2 + 2, W // 2 + 2
        self.gy, self.gx = torch.meshgrid((torch.arange(gh, device=DEVICE) * 2 - 1) / H - 0.5, (torch.arange(gw, device=DEVICE) * 2 - 1) / W - 0.5, indexing='ij')
        grid = lambda h, w: torch.meshgrid((torch.arange(h, device=DEVICE) + 0.5) / h, (torch.arange(w, device=DEVICE) + 0.5) / w, indexing='ij')[::-1]
        self.fu, self.fv = grid(*FIELD)
        self.flu, self.flv = grid(*FLAMES)
        self.noise = Noise(3)
        self.calm = Noise(4, 64, ((4, 1),))
        self.cam = Camera(part, self.frames / self.fps, self.at)
        self.swarms = [Flying(f, i, self.at, self.aspect) for i, f in enumerate(part.get('flying', []))]
        self.prepare(im)

    @staticmethod
    def backdrop(im, deepness):
        """
        The second layer, and how near it is: the painting, but along the edges of whatever stands in front, the background
        goes on behind it. Nothing is known of what is there, so it is the background next to it as in a mirror, a little
        stretched, and never a piece of something else that stands in front as well.
        """
        h, w = BACK
        im = cv2.resize(im, (w, h), interpolation=cv2.INTER_AREA)
        d = cv2.resize(deepness, (w, h), interpolation=cv2.INTER_LINEAR)
        xs, ys = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
        mx, my, behind = xs.copy(), ys.copy(), d.copy()
        into = np.zeros((h, w), np.float32)
        todo = np.ones((h, w), bool)
        for level in np.arange(0.94, 0.02, -0.04):
            # From near to far: the first background that is close enough is the one next to the thing.
            front = (d > level).astype(np.uint8)
            if front.all() or not front.any():
                continue
            dist, label = cv2.distanceTransformWithLabels(front, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
            zy, zx = np.nonzero(front == 0)
            at = np.zeros((label.max() + 1, 2), np.int32)
            at[label[zy, zx]] = np.stack((zx, zy), 1)
            bx, by = at[label, 0], at[label, 1]
            rise = d - d[by, bx]
            new = todo & (front > 0) & (rise > 0.045) & (dist < REACH * w * rise + 8)
            left = new.copy()
            for f in (0.6, 0.35, 0.15, 0):
                tx, ty = np.clip(bx + f * (bx - xs), 0, w - 1), np.clip(by + f * (by - ys), 0, h - 1)
                ok = left & (d[ty.astype(np.int32), tx.astype(np.int32)] <= level)
                mx[ok], my[ok] = tx[ok], ty[ok]
                left &= ~ok
            behind[new] = d[by, bx][new]
            into[new] = dist[new]
            todo &= ~new
        out = cv2.remap(im, mx, my, cv2.INTER_LINEAR).astype(np.float32)
        # The farther in, the softer, so that no seams show where two sides meet.
        k = np.clip(into / 26, 0, 1)[..., None] * 0.85
        out = out * (1 - k) + cv2.GaussianBlur(out, (0, 0), 5) * k
        return out, cv2.GaussianBlur(cv2.resize(behind, deepness.shape[::-1], interpolation=cv2.INTER_AREA), (0, 0), 1)

    def where(self, what, soft=None):
        """The area of a thing on the coarse grid, cut down to the depth it is meant for."""
        m = mask(what.get('area'), FIELD, what.get('soft', 0.012) if soft is None else soft)
        if 'near' in what:
            a, b = what['near']
            m = m * np.clip((self.small - a + 0.04) / 0.08, 0, 1) * np.clip((b + 0.04 - self.small) / 0.08, 0, 1)
        return tensor(cv2.GaussianBlur(m, (0, 0), 1))

    def prepare(self, im):
        part = self.part
        self.sway = []
        for s in part.get('sway', []):
            (rx, ry), (tx, ty) = s['root'], s['tip']
            dx, dy = (tx - rx) * self.aspect, ty - ry
            along = (((self.fu - rx) * self.aspect * dx + (self.fv - ry) * dy) / (dx * dx + dy * dy)).clamp(0, 1.25)
            self.sway.append((self.where(s) * along ** 1.2, along, s['by'], s.get('hz', 0.6), s.get('waves', 0.8), s.get('phase', 0) * TAU))
        self.bob = [(self.where(b), b['by'], b.get('hz', 2), b.get('phase', 0) * TAU, b.get('hop')) for b in part.get('bob', [])]
        self.slide = [(self.where(s), s['by'], s.get('from', self.at), s.get('to', self.at + self.frames / self.fps)) for s in part.get('slide', [])]
        pad = int(im.shape[0] / self.stretch * EDGE)
        own = im[pad:im.shape[0] - pad]
        fh, fw = FLAMES
        c = cv2.resize(own, (fw, fh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        r, g, b = c[..., 0], c[..., 1], c[..., 2]
        ramp = lambda x, lo, hi: np.clip((x - lo) / (hi - lo), 0, 1)
        flame = ramp(r, 0.72, 0.92) * ramp(g, 0.32, 0.55) * ramp(r - b, 0.35, 0.6)
        q = cv2.resize(self.deepness, (fw, fh), interpolation=cv2.INTER_AREA)
        self.fire, self.lit = [], []
        for f in part.get('fire', []):
            m = mask(f.get('area'), FLAMES, f.get('soft', 0.01)) * flame
            if 'near' in f:
                m = m * np.clip((q - f['near'][0] + 0.04) / 0.08, 0, 1) * np.clip((f['near'][1] + 0.04 - q) / 0.08, 0, 1)
            by = f.get('by', 0.005)
            # What is solid stays as it is, and no flame reaches over to it.
            solid = (((q > f.get('solid', 0.1)) & (flame < 0.25)) | (q > f.get('near', [0, 2])[1] + 0.04)).astype(np.uint8)
            solid = cv2.morphologyEx(solid, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
            room = cv2.distanceTransform(1 - solid, cv2.DIST_L2, 5) / (1.7 * by * fw)
            lively = cv2.GaussianBlur(cv2.dilate(m, np.ones((9, 9))), (0, 0), 5) * np.clip(room, 0, 1)
            self.fire.append((tensor(lively), by, f.get('hz', 1.4)))
            spread = cv2.GaussianBlur(m, (0, 0), 26) * 1.5 + m * 0.5
            self.lit.append((tensor(spread.clip(0, 1))[None, None], f.get('light', 0.22), 5.5))
        self.coals = [(tensor(mask(f.get('area'), (576, 1024), 0.01))[None, None], f.get('light', 0.5), f.get('hz', 0.45)) for f in part.get('coals', [])]
        self.smoke = []
        for s in part.get('smoke', []):
            self.smoke.append((self.where(s), s.get('to', [0.004, -0.03])))
        self.every = max([s.get('every', 2.4) for s in part.get('smoke', [])], default=1)      # one clock for all of it
        self.haze = [(self.where(z, 0.05)[None, None], z.get('colour', [0.45, 0.4, 0.42]), z.get('much', 0.25), z.get('wind', [0.02, -0.03]), z.get('size', 0.6), i)
                     for i, z in enumerate(part.get('haze', []))]
        self.sheen = [(tensor(mask(s['area'], (1152, 2048), 0.0006))[None, None], s) for s in part.get('sheen', [])]
        self.drawn = []
        for b in part.get('blink', []):
            if b.get('drawn'):
                skins = []
                for x, y, rx, ry, *slant in b['eyes']:
                    h, w = own.shape[:2]
                    under = own[int((y + 1.5 * ry) * h):int((y + 2.5 * ry) * h), int((x - 0.5 * rx) * w):int((x + 0.5 * rx) * w)]
                    skins.append(tensor(np.median(under.reshape(-1, 3), 0) / 255 * 0.94))
                self.drawn.append((b, skins))
        self.voice = []
        for s in part.get('speak', []):
            self.voice.append((loudness(os.path.join(self.job['voices'], s['voice']), self.fps), s, self.lips(own, s)))

    # -- one picture of the film

    def read(self, tex, u, v, stretched=False, mode='bilinear'):
        """A texture at the places (u, v) of the picture; `stretched` for the ones with a mirrored edge."""
        y = (v - 0.5) / (self.stretch if stretched else 1) * 2
        g = torch.stack((u * 2 - 1, y), -1)[None]
        return F.grid_sample(tex, g, mode=mode, padding_mode='border', align_corners=False)[0]

    def soften(self, wide):
        """Takes out of the painting what is too fine for the film when so much of its width is seen."""
        fine = self.whole.shape[3] * wide / self.W              # places in the painting for one in the film
        s = CALM * math.sqrt(max(fine * fine - 1, 0))
        if s < 0.12:
            self.tex = self.whole
            return
        n = math.ceil(2.5 * s)
        k = torch.exp(-0.5 * (torch.arange(-n, n + 1, device=DEVICE) / s) ** 2)
        k = (k / k.sum()).expand(3, 1, 1, 2 * n + 1)
        x = F.conv2d(F.pad(self.whole, (n, n, 0, 0), mode='replicate'), k, groups=3)
        self.tex = F.conv2d(F.pad(x, (0, 0, n, n), mode='replicate'), k.transpose(2, 3), groups=3)

    def crisp(self, u, v, tex=None):
        """The painting itself, read so that its lines stay sharp: Catmull-Rom in five steps."""
        tex = self.tex if tex is None else tex
        h, w = tex.shape[2:]
        x, y = u * w - 0.5, ((v - 0.5) / self.stretch + 0.5) * h - 0.5
        fx, fy = x - x.floor(), y - y.floor()
        x, y = x.floor(), y.floor()

        def weights(f):
            w0 = f * (-0.5 + f * (1 - 0.5 * f))
            w1 = 1 + f * f * (-2.5 + 1.5 * f)
            w2 = f * (0.5 + f * (2 - 1.5 * f))
            w3 = f * f * (-0.5 + 0.5 * f)
            return w0, w1 + w2, w3, w2 / (w1 + w2)

        ax, bx, cx, mx = weights(fx)
        ay, by, cy, my = weights(fy)

        def tap(px, py):
            g = torch.stack(((px + 0.5) / w * 2 - 1, (py + 0.5) / h * 2 - 1), -1)[None]
            return F.grid_sample(tex, g, mode='bilinear', padding_mode='border', align_corners=False)[0]

        parts = [(bx * ay, x + mx, y - 1), (ax * by, x - 1, y + my), (bx * by, x + mx, y + my), (cx * by, x + 2, y + my), (bx * cy, x + mx, y + 2)]
        total = sum(p[0] for p in parts)
        return (sum(k * tap(px, py) for k, px, py in parts) / total).clamp(0, 1)

    def view(self, st):
        """
        Which place of the painting is seen in every pixel: looked for from near to far, so that what is near covers the rest.
        And what is seen past the edges of things: the place in the painting and the one in the second layer, how near it is,
        how much one sees past the edge there, and how much of that is in the painting itself.
        """
        cam = self.cam
        if st[-1] == 0 and not cam.drift:
            x, y, wide = cam.see(st, cam.level)
            return x + self.ox * wide, y + self.oy * wide, None

        def there(q):
            x, y, wide = cam.see(st, q)
            return self.read(self.q[:, :1], x + self.gx * wide, y + self.gy * wide, True)[0] >= q

        step = 1.04 / MARCH
        hit = torch.full_like(self.gx, -1.0)
        for i in range(1, MARCH + 1):
            q = 1.04 - i * step
            hit = torch.where((hit < 0) & there(q), q, hit)
        hit = hit.clamp(min=0)
        for i in range(1, 6):                               # it lies within one step above: halved five times
            nearer = hit + step / 2 ** i
            hit = torch.where(there(nearer), nearer, hit)
        x, y, wide = cam.see(st, hit)
        u, v = x + self.gx * wide, y + self.gy * wide
        # Half-way up an edge there is no thing: there one sees past it, on to the second layer.
        _, far, close, _ = self.read(self.q, u, v, True)
        high = (close - far).clamp(min=1e-3)
        past = smooth(0.97, 0.8, (hit - far) / high) * smooth(0.04, 0.07, high)
        x, y, wide = cam.see(st, far)
        pu, pv = x + self.gx * wide, y + self.gy * wide
        # Where the two have hardly moved against each other, nothing is missing: the painting is the best there is.
        past = past * smooth(*GAP, torch.hypot(u - pu, (v - pv) / self.aspect) / cam.see(st, 0.5)[2])
        # And what is behind may be in the painting itself: a shoulder behind a hand, a tent behind a shoulder.
        painted = smooth(0.5, 0.3, (self.read(self.q[:, :1], pu, pv, True)[0] - far) / high)
        bu, bv = pu, pv
        for _ in range(2):
            q = self.read(self.q[:, 3:], bu, bv, True)[0]
            x, y, wide = cam.see(st, q)
            bu, bv = x + self.gx * wide, y + self.gy * wide
        seen = torch.stack((u, v, pu, pv, bu, bv, q + (far - q) * painted, past, painted))[None]
        W, H = self.W, self.H
        g = torch.stack((((self.ox + 0.5) * W + 1) / 2 / (self.gx.shape[1] - 1) * 2 - 1, ((self.oy + 0.5) * H + 1) / 2 / (self.gx.shape[0] - 1) * 2 - 1), -1)[None]
        seen = F.grid_sample(seen, g, mode='bilinear', align_corners=True)[0]
        return seen[0], seen[1], seen[2:]

    def moved(self, t):
        """How far everything that moves by itself is from where it was painted, on the coarse grid."""
        dx, dy = torch.zeros(FIELD, device=DEVICE), torch.zeros(FIELD, device=DEVICE)
        for m, along, by, hz, waves, phase in self.sway:
            k = torch.sin(TAU * (hz * t - waves * along) + phase) + 0.4 * torch.sin(TAU * (1.7 * hz * t - 1.8 * waves * along) + phase + 1.3)
            dx, dy = dx - m * k * by[0], dy - m * k * by[1]
        for m, by, hz, phase, hop in self.bob:
            k = math.sin(TAU * hz * t + phase)
            if hop:
                k = abs(math.sin(math.pi * hz * t + phase / 2)) * 2 - 1
            dx, dy = dx - m * by[0] * k, dy - m * by[1] * k
        for m, by, a, b in self.slide:
            k = smooth(a, b, t)
            dx, dy = dx - m * by[0] * k, dy - m * by[1] * k
        return torch.stack((dx, dy))

    def flicker(self, t):
        """The same for flames: they lick upwards, so what bends them runs up through them."""
        out = torch.zeros(2, *FLAMES, device=DEVICE)
        for i, (m, by, hz) in enumerate(self.fire):
            n = self.noise(self.flu * 4, self.flv * 2 + t * hz * 0.5 + 0.3 * i)
            f = self.noise(self.flu * 9, self.flv * 4.5 + t * hz * 1.3)
            out[0] += m * by * (0.8 * n[0] + 0.6 * f[1]).clamp(-1.6, 1.6)
            out[1] += m * by * self.aspect * (0.9 * n[2] + 0.6 * f[3]).clamp(-1.6, 1.6)
        return out

    def lips(self, own, s):
        """The dark line between the lips, as a curve through its darkest places: y for x, both from the middle of the mouth."""
        x, y, rx, _, *slant = s['mouth']
        if 'line' in s:
            return np.polyfit([a - x for a, _ in s['line']], [b - y for _, b in s['line']], 2)
        h, w = own.shape[:2]
        grey = cv2.GaussianBlur(cv2.cvtColor(own, cv2.COLOR_RGB2GRAY), (0, 0), 1.5).astype(np.float32)
        lo, hi = (s['side'][0], s['side'][1]) if 'side' in s else (x - rx, x + rx)
        lo, hi = lo + 0.15 * (hi - lo), hi - 0.1 * (hi - lo)
        xs, ys, sure = [], [], []
        for c in np.linspace(lo, hi, 40):
            line = y + (slant[0] if slant else 0) * (c - x)
            near = np.arange(int((line - 0.007) * h), int((line + 0.007) * h))
            col = grey[near, int(c * w)] + 25 * ((near / h - line) / 0.007) ** 2
            i = int(col.argmin())
            xs.append(c - x)
            ys.append(near[i] / h - y)
            sure.append(max(1, float(np.median(col) - col[i])))
        return np.polyfit(xs, ys, 2, w=sure)

    def faces(self, u, v, t):
        """Eyes that close for a moment, and jaws that go with the voice."""
        for b in self.part.get('blink', []):
            shut = max((self.lid(t - when) for when in b['t']), default=0)
            if shut <= 0 or b.get('drawn'):
                continue
            for x, y, rx, ry, *slant in b['eyes']:
                lean = slant[0] if slant else 0
                du = (u - x) / rx
                side = 1 - smooth(0.85, 1.6, du.abs())
                # What was open closes to a line, a little below its middle; the skin above and below follows.
                line = y + lean * (u - x) + ry * 0.4
                dv = v - line
                for sign, open_, reach in ((-1, 1.6 * ry, 3.1 * ry), (1, 0.85 * ry, 2.2 * ry)):
                    a = dv * sign
                    inner = open_ * (1 - 0.9 * shut * side)
                    src = torch.where(a < inner, a * open_ / inner, open_ + (a - inner) / (reach - inner) * (reach - open_))
                    v = torch.where((a > 0) & (a < reach) & (du.abs() < 1.6), line + sign * src, v)
        for loud, s, curve in self.voice:
            i = int((t - s['t']) * self.fps)
            if not 0 <= i < len(loud):
                continue
            open_ = s.get('open', 0.006) * float(loud[max(i - 1, 0):i + 2].mean())
            x, y, rx, deep, *_ = s['mouth']
            du = u - x
            lo, hi = sorted(s['side'][:2]) if 'side' in s else (x - rx, x + rx)
            on = u.clamp(lo, hi) - x                        # beyond the mouth the line goes on level
            line = y + curve[0] * on * on + curve[1] * on + curve[2]
            below = v - line
            shown = 1
            if 'side' in s:
                lips, corner, hinge = s['side']
                mouth = ((u - corner) / (lips - corner)).clamp(0, 1) ** 0.7
                shown = smooth(-0.0002, 0.0006, (u - lips) * (1 if hinge > lips else -1))
                jaw = ((u - hinge) / (lips - hinge)).clamp(0, 1)
                jaw = jaw * (1 - smooth(0.02, 0.06, (lips - u) * (1 if hinge > lips else -1)))
            else:
                mouth = (1 - (du / rx) ** 4).clamp(min=0) ** 0.5            # flat in the middle: a deep bow would be a smile
                jaw = 1 - smooth(0.7, 2.4, (du / rx).abs())
            # The lower lip goes down in a bow, the chin as a whole; between the lips the dark line grows wide.
            k = smooth(0.15 * deep, 0.8 * deep, below)
            down = open_ * (mouth * (1 - k) + jaw * k) * (1 - smooth(deep, deep * 2, below))
            v = torch.where(below > 0, v - torch.minimum(down, below * 0.94), v)
            # What is dark in it: widest in the middle, and gone where the lips meet.
            gap = open_ * mouth
            soft = 0.0009
            dark = smooth(-soft, soft, below) * (1 - smooth(-soft, soft, below - gap)) * smooth(0.0005, 0.0025, gap) * shown
            self.inside = dark if self.inside is None else torch.maximum(self.inside, dark)
        return u, v

    def lids(self, c, u, v, t, pixel):
        """Lids drawn over the eyes, in the colour of the skin below them, with the dark line of the lashes at their edge."""
        for b, skins in self.drawn:
            shut = max((self.lid(t - when) for when in b['t']), default=0)
            if shut <= 0:
                continue
            for (x, y, rx, ry, *slant), skin in zip(b['eyes'], skins):
                lean = slant[0] if slant else 0
                a = (u - x) / rx
                h = (v - y - lean * (u - x)) / ry
                px = pixel / ry
                bow = (1 - a * a).clamp(min=0) ** 0.5
                top, low = -1.15 * bow, 0.95 * bow
                edge = top + (low - top) * shut
                within = smooth(1.04, 0.94, a.abs())
                lid = smooth(top * 1.12 - 0.3, top * 1.12 + 0.05, h) * smooth(-px, px, edge - h) * within
                c = c + (skin[:, None, None] - c) * lid
                line = max(0.17, 1.1 * px)
                lash = (1 - smooth(line - px, line + px, (h - edge).abs())) * smooth(1.12, 0.98, a.abs())
                c = c + (torch.tensor([0.09, 0.05, 0.045], device=DEVICE)[:, None, None] - c) * (0.92 * lash)
        return c

    @staticmethod
    def lid(a):
        """Shut quickly, open a little slower: a third of a second in all."""
        if a < 0 or a > 0.36:
            return 0
        return smooth(0, 0.1, a) if a < 0.14 else 1 - smooth(0.17, 0.36, a)

    def picture(self, n):
        t = self.at + n / self.fps
        st = self.cam.state(t)
        self.soften(self.cam.see(st, 0.5)[2])
        u, v, beyond = self.view(st)
        near = self.read(self.q, u, v, True)[0]
        go = [self.moved(t)[None]] + ([self.flicker(t)[None]] if self.fire else [])
        d = sum(self.read(g, u, v) for g in go)
        self.inside = None
        u0, v0 = u + d[0], v + d[1]
        u1, v1 = self.faces(u0, v0, t)
        if self.smoke:
            # Painted smoke moves on for a while and begins again, two turns at a time, each unseen when it begins.
            flow = torch.zeros(2, *FIELD, device=DEVICE)
            for m, to in self.smoke:
                flow[0] += m * to[0] * self.every
                flow[1] += m * to[1] * self.every
            f = self.read(flow[None], u, v)
            turn = (t / self.every + self.noise(u * 1.5, v)[0] * 0.2) % 1
            first = self.crisp(u1 - f[0] * (turn - 0.5), v1 - f[1] * (turn - 0.5))
            other = (turn + 0.5) % 1
            second = self.crisp(u1 - f[0] * (other - 0.5), v1 - f[1] * (other - 0.5))
            k = 1 - (2 * turn - 1).abs()
            c = first * k + second * (1 - k)
        else:
            c = self.crisp(u1, v1)
        if self.inside is not None:
            c = c + (torch.tensor([0.16, 0.045, 0.045], device=DEVICE)[:, None, None] - c) * (0.92 * self.inside)
        if self.drawn:
            c = self.lids(c, u0, v0, t, self.cam.see(st, 0.8)[2] / self.H)
        if beyond is not None:
            self.beneath(c, near, beyond, go)
        return self.lights(c, u, v, near, t, st)

    def beneath(self, c, near, beyond, go):
        """Puts what is seen past the edges of things into the picture. It is little of it, so only those places are worked out."""
        at = torch.nonzero(beyond[5].flatten() > 0.004)[:, 0]
        if not len(at):
            return
        at = torch.cat((at, at[:1].expand(-len(at) % 65536)))       # few different lengths: each new one costs time
        pu, pv, bu, bv, behind, past, painted = beyond.flatten(1)[:, at][:, None]
        d = sum(self.read(g, bu, bv) for g in go)
        back = self.crisp(bu + d[0], bv + d[1], self.back)
        d = sum(self.read(g, pu, pv) for g in go)
        back = back + (self.crisp(pu + d[0], pv + d[1]) - back) * painted
        c, near = c.flatten(1), near.flatten()
        c[:, at] += ((back - c[:, at][:, None]) * past)[:, 0]
        near[at] += ((behind - near[at]) * past)[0]

    def lights(self, c, u, v, near, t, st):
        r, g, b = c[0], c[1], c[2]
        for i, (m, much, hz) in enumerate(self.lit):
            k = self.read(m, u, v)[0]
            n = self.noise(u * 1.3 + 0.13 * i, v * 1.1 + t * 0.9)[1] * 0.5
            beat = 0.5 * math.sin(TAU * hz * t) * math.sin(TAU * 1.7 * t + i) + 0.3 * math.sin(TAU * hz * 1.9 * t + 1)
            c = c * (1 + much * (k * (n + beat))[None] * torch.tensor([0.15, 0.8, 1.2], device=DEVICE)[:, None, None])
        for m, much, hz in self.coals:
            hot = ((r - b - 0.28) / 0.3).clamp(0, 1) * ((r - 0.45) / 0.3).clamp(0, 1) * self.read(m, u, v)[0]
            # Every patch of embers breathes in its own time.
            n = self.calm(u * 5, v * 3)
            beat = 0.65 * torch.sin(TAU * hz * t + 2.5 * n[0]) + 0.35 * torch.sin(TAU * 2.3 * hz * t + 2.5 * n[1])
            c = c * (1 + much * (hot * beat)[None] * torch.tensor([0.7, 1, 1], device=DEVICE)[:, None, None])
        for m, colour, much, wind, size, i in self.haze:
            k = self.read(m, u, v)[0]
            n = self.noise(u / size - wind[0] * t / size + 0.37 * i, v / size / self.aspect - wind[1] * t / size / self.aspect)
            f = self.noise(u / size * 2.3 - wind[0] * 1.6 * t / size, v / size / self.aspect * 2.3 - wind[1] * 1.5 * t / size)
            a = (k * much * ((n[0] + 0.5 * f[1]) * 0.5 + 0.55).clamp(0, 1.4)).clamp(0, 0.9)
            c = c * (1 - a) + a * torch.tensor(colour, device=DEVICE)[:, None, None]
        for g_ in self.part.get('glow', []):
            at = g_.get('depth', 0)
            x, y, z = self.cam.project(st, *g_['at'], at)
            dx, dy = (self.ox + 0.5 - x) * self.aspect, self.oy + 0.5 - y
            far = torch.sqrt(dx * dx + dy * dy) / (g_.get('r', 0.3) * z)
            behind = 1 - smooth(g_.get('near', 0.2) - 0.06, g_.get('near', 0.2) + 0.06, near)
            shine = torch.exp(-far * 3.2)
            if g_.get('rays'):
                a = torch.atan2(dy, dx)
                w = sum(k * torch.sin(a * n_ + p + s * t) for n_, p, s, k in ((7, 0.3, 0.21, 1), (13, 1.1, -0.33, 0.8), (23, 2.2, 0.27, 0.6), (5, 4.0, -0.12, 0.8)))
                shine = shine * 0.55 + g_['rays'] * (w / 2).clamp(min=0) * torch.exp(-far * 1.5) * smooth(0.04, 0.2, far)
            pulse = 1 + 0.1 * math.sin(TAU * 0.31 * t) + 0.05 * math.sin(TAU * 0.83 * t)
            add = (g_.get('much', 0.4) * pulse * shine * (0.25 + 0.75 * behind))[None] * torch.tensor(g_.get('colour', [1, 0.72, 0.32]), device=DEVICE)[:, None, None]
            c = 1 - (1 - c) * (1 - add.clamp(0, 1))
        for m, s in self.sheen:
            k = (t - s['t']) / s['len']
            if not -0.2 < k < 1.2:
                continue
            (ax, ay), (bx, by) = s['from'], s['to']
            ex, ey = (bx - ax) * self.aspect, by - ay
            along = ((u - ax) * self.aspect * ex + (v - ay) * ey) / (ex * ex + ey * ey)
            band = torch.exp(-((along - (-0.15 + 1.3 * k)) / s.get('wide', 0.12)) ** 2)
            add = (band * self.read(m, u, v)[0] * s.get('much', 0.7))[None] * torch.tensor([1, 0.95, 0.85], device=DEVICE)[:, None, None]
            c = 1 - (1 - c) * (1 - add.clamp(0, 1))
        for s in self.part.get('glint', []):
            k = (t - s['t']) / s['len']
            if not 0 < k < 1:
                continue
            e = smooth(0, 0.25, k) * (1 - smooth(0.35, 1, k))
            f, to = s['from'], s.get('to', s['from'])
            x, y, z = self.cam.project(st, f[0] + (to[0] - f[0]) * k, f[1] + (to[1] - f[1]) * k, s.get('depth', 0.6))
            dx, dy = (self.ox + 0.5 - x) * self.aspect, self.oy + 0.5 - y
            turn = 0.5 * k + 0.2
            px, py = dx * math.cos(turn) + dy * math.sin(turn), dy * math.cos(turn) - dx * math.sin(turn)
            size = s.get('size', 0.12) * (0.4 + 0.6 * e)
            star = sum(torch.exp(-(p_.abs() / size * 4.5)) * torch.exp(-(o_ / (size * 0.022)) ** 2) for p_, o_ in ((px, py), (py, px)))
            star = star + 0.9 * torch.exp(-(dx * dx + dy * dy) / (size * 0.09) ** 2) + 0.25 * torch.exp(-torch.sqrt(dx * dx + dy * dy) / (size * 0.35))
            add = (star * e * s.get('much', 1))[None] * torch.tensor([1, 0.96, 0.86], device=DEVICE)[:, None, None]
            c = 1 - (1 - c) * (1 - add.clamp(0, 1))
        return c

    def air(self, c, t, st):
        """What flies, drawn on sheets of their own and laid over the picture."""
        if not self.swarms:
            return c
        W, H = self.W, self.H
        light = np.zeros((H, W, 3), np.uint8)
        cover = np.zeros((H, W), np.uint8)
        shade = np.zeros((H, W, 3), np.uint8)
        for s in self.swarms:
            reach = np.zeros((H // 8, W // 8), np.float32)
            s.draw(light, cover, shade, t, self.cam, st, H / 1440, reach)
            if s.kind == 'puff':
                a = F.interpolate(tensor(reach)[None, None], size=(H, W), mode='bilinear')[0, 0]
                n = self.noise(self.ox * 2.2 + t * 0.05, self.oy * 1.6 + t * 0.12)
                a = (a * (0.75 + 0.35 * n[0] + 0.2 * n[2])).clamp(0, 0.85)
                c = c * (1 - a) + a * (torch.tensor(s.colour, device=DEVICE) / 255)[:, None, None]
        if cover.any():
            a = tensor(cover) / 255
            c = c * (1 - a) + a * tensor(shade).permute(2, 0, 1) / 255
        if light.any():
            soft = cv2.resize(light, (W // 4, H // 4), interpolation=cv2.INTER_AREA).astype(np.float32)
            soft = cv2.GaussianBlur(soft, (0, 0), 2.2 * H / 1440) * 2.6 + cv2.GaussianBlur(soft, (0, 0), 9 * H / 1440) * 2.2
            glow = F.interpolate(tensor(soft).permute(2, 0, 1)[None], size=(H, W), mode='bilinear')[0]
            add = ((tensor(light).permute(2, 0, 1) * 1.25 + glow) / 255).clamp(0, 1)
            c = 1 - (1 - c) * (1 - add)
        return c

    def run(self, out):
        W, H = self.W, self.H
        g = self.part.get('grade', {})
        edges = None
        if g.get('edges'):
            edges = 1 - g['edges'] * smooth(0.45, 1.05, torch.sqrt((self.ox * 1.25) ** 2 + (self.oy * 1.15) ** 2) * 1.35)
        tone = torch.tensor([1 + g.get('warm', 0), 1, 1 - g.get('warm', 0)], device=DEVICE)[:, None, None] * g.get('light', 1)
        write = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(self.fps), '-i', '-',
                                  '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast',
                                  '-crf', '8', *HD, out], stdin=subprocess.PIPE)
        past = np.max([self.cam.over(self.at + n / self.fps) for n in range(self.frames)], axis=0)
        if past.max() > 0.001:
            print(f'  the camera looks past the edge of {os.path.basename(self.job["picture"])}: {past[0]:.3f} sideways, {past[1]:.3f} up or down')
        with torch.inference_mode():
            for n in range(self.frames):
                t = self.at + n / self.fps
                c = self.picture(n)
                c = self.air(c, t, self.cam.state(t))
                if g:
                    c = c * tone
                if edges is not None:
                    c = c * edges
                raw = (c.clamp(0, 1) * 255 + 0.5).to(torch.uint8).permute(1, 2, 0).cpu().numpy()
                write.stdin.write(raw.tobytes())
        write.stdin.close()
        if write.wait():
            sys.exit('ffmpeg failed')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with open(sys.argv[1], encoding='utf8') as f:
        todo = json.load(f)
    Alive(todo).run(todo['out'])
