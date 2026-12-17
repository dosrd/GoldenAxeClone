"""
Makes a drawn clip twice as large with crisp lines, so that clips can be ordered at 720p and still look sharp full screen.

    python tools/film-cut/sharpen.py <clip.mp4> <out.mp4> <realesr-animevideov3.pth>

Needs numpy, opencv-python-headless and torch, and ffmpeg. The network is Real-ESRGAN's for drawn films (BSD licence):
https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-animevideov3.pth
About half a second for a picture on an M2.
"""
import subprocess
import sys

import cv2
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

LARGER = 2
OWN = 0.15      # so much of the clip as it was stays in, for the grain of the paint
HD = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']


class Compact(nn.Module):
    """SRVGGNetCompact with the sizes of animevideov3: 16 layers of 64, four times as large."""

    def __init__(self, feat=64, layers=16, up=4):
        super().__init__()
        self.up = up
        body = [nn.Conv2d(3, feat, 3, 1, 1), nn.PReLU(feat)]
        for _ in range(layers):
            body += [nn.Conv2d(feat, feat, 3, 1, 1), nn.PReLU(feat)]
        self.body = nn.ModuleList([*body, nn.Conv2d(feat, 3 * up * up, 3, 1, 1)])
        self.upsampler = nn.PixelShuffle(up)

    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        return self.upsampler(out) + F.interpolate(x, scale_factor=self.up, mode='nearest')


def probe(clip, what):
    return subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', f'stream={what}', '-of', 'csv=p=0', clip],
                          capture_output=True, text=True, check=True).stdout.strip().strip(',')


def main(clip, out, weights):
    w, h = (int(n) for n in probe(clip, 'width,height').split(','))
    rate = probe(clip, 'r_frame_rate')
    kept = torch.load(weights, map_location='cpu', weights_only=True)
    net = Compact()
    net.load_state_dict(kept.get('params', kept))
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    net.eval().to(device)
    meant = [] if probe(clip, 'color_space') != 'unknown' else ['setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv']
    read = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', clip, '-vf', ','.join([*meant, 'scale=out_range=pc']),
                             '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    size = (w * LARGER, h * LARGER)
    write = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{size[0]}x{size[1]}', '-r', rate, '-i', '-',
                              '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-tune', 'animation',
                              '-crf', '12', *HD, '-movflags', '+faststart', out], stdin=subprocess.PIPE)
    done = 0
    with torch.inference_mode():
        while len(raw := read.stdout.read(w * h * 3)) == w * h * 3:
            was = np.frombuffer(raw, np.uint8).reshape(h, w, 3)
            x = torch.from_numpy(was.copy()).to(device).float().permute(2, 0, 1)[None] / 255
            crisp = F.avg_pool2d(net(x), net.up // LARGER).clamp(0, 1)[0].permute(1, 2, 0).cpu().numpy() * 255
            plain = cv2.resize(was, size, interpolation=cv2.INTER_LANCZOS4).astype(np.float32)
            write.stdin.write((crisp * (1 - OWN) + plain * OWN + 0.5).clip(0, 255).astype(np.uint8).tobytes())
            done += 1
    write.stdin.close()
    if write.wait() or read.wait():
        sys.exit('ffmpeg failed')
    print(f'{out}: {done} pictures, {size[0]}x{size[1]}')


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
