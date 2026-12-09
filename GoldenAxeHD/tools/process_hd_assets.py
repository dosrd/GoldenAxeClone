import os
from collections import deque
import numpy as np
from PIL import Image

BRAIN_DIR = r"C:\Users\dabar\.gemini\antigravity\brain\cfdd7504-e97f-4f83-8552-5229e0f174e0"
OUT_HD = r"c:\Users\dabar\GoldenAxe\GoldenAxeClone\GoldenAxeHD\assets\hd"

SKY_SRC = os.path.join(BRAIN_DIR, "raw_stage1_sky_1796762209023.jpg")
GND_SRC = os.path.join(BRAIN_DIR, "raw_stage1_ground_1796762210113.jpg")
PORTRAIT_SRC = os.path.join(BRAIN_DIR, "hd_ax_portrait_1796762209399.jpg")
AX_SRC = os.path.join(BRAIN_DIR, "raw_ax_muscular_parts_v2_1796762939587.jpg")
HEN_SRC = os.path.join(BRAIN_DIR, "raw_heninger_parts_1796762215764.jpg")


def remove_white_bg_floodfill(img_rgb: Image.Image, thresh=236, soft_band=32) -> Image.Image:
    """Border flood-fill background removal with smooth anti-aliased edge feathering
    and white-fringe color decontamination. Preserves bright interior highlights."""
    arr = np.array(img_rgb.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]

    # Distance from pure white (255, 255, 255)
    min_ch = np.min(rgb, axis=2)
    max_ch = np.max(rgb, axis=2)
    sat = max_ch - min_ch
    is_bg_candidate = (min_ch >= thresh) & (sat < 24)

    visited = np.zeros((h, w), dtype=bool)
    q = deque()

    for x in range(w):
        if is_bg_candidate[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if is_bg_candidate[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_bg_candidate[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if is_bg_candidate[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(visited, 0.0, 255.0).astype(np.float32)

    # Dilate visited mask by 2 pixels to find boundary halo pixels and feather/decontaminate them
    border = np.zeros((h, w), dtype=bool)
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, 1), (-1, 1), (1, -1)):
        shifted = np.roll(np.roll(visited, dy, axis=0), dx, axis=1)
        border |= shifted
    halo = border & (~visited)

    # Smoothly attenuate alpha of near-white halo pixels and un-premultiply white fringe
    halo_luma = np.mean(rgb, axis=2)
    halo_t = np.clip((255.0 - halo_luma) / float(soft_band + 25), 0.0, 1.0)
    alpha = np.where(halo & (halo_luma > (thresh - soft_band)) & (sat < 35), halo_t * 255.0, alpha)

    # Decontaminate white background bleed on semi-transparent boundary pixels
    a_norm = np.clip(alpha / 255.0, 0.0, 1.0)
    semi = (a_norm > 0.02) & (a_norm < 0.98)
    for c in range(3):
        ch = arr[:, :, c]
        decontam = np.clip((ch - 255.0 * (1.0 - a_norm)) / np.maximum(a_norm, 0.08), 0.0, 255.0)
        arr[:, :, c] = np.where(semi, decontam, ch)

    arr[:, :, 3] = np.clip(alpha, 0.0, 255.0)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def crop_tight(img_rgba: Image.Image, pad=4) -> Image.Image:
    arr = np.array(img_rgba)
    ys, xs = np.where(arr[:, :, 3] > 20)
    if len(xs) == 0:
        return img_rgba
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(img_rgba.width, int(xs.max()) + 1 + pad)
    y1 = min(img_rgba.height, int(ys.max()) + 1 + pad)
    return img_rgba.crop((x0, y0, x1, y1))


def slice_2x4_sheet(src_path: str, out_dir: str, mapping: list):
    os.makedirs(out_dir, exist_ok=True)
    img = Image.open(src_path).convert("RGB")
    w, h = img.size
    cw = w // 4
    ch = h // 2

    for row in range(2):
        for col in range(4):
            name = mapping[row * 4 + col]
            cell = img.crop((col * cw, row * ch, (col + 1) * cw, (row + 1) * ch))
            cut = remove_white_bg_floodfill(cell, thresh=236, soft_band=35)
            tight = crop_tight(cut, pad=4)
            # Cap max dimension to 384px for snappy GPU upload while staying ultra-crisp at 1080p/4K
            tight.thumbnail((384, 384), Image.Resampling.LANCZOS)
            out_path = os.path.join(out_dir, f"{name}.png")
            tight.save(out_path)
            print(f"Saved {out_path} ({tight.width}x{tight.height})")


def make_seamless_horizontal(img: Image.Image, target_w: int, target_h: int) -> Image.Image:
    """Resize and create a smooth horizontal mirror-seamless strip (2x width cross-faded
    or subtle edge blend) so parallax scrolling never shows a hard seam."""
    resized = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    arr = np.array(resized, dtype=np.float32)
    # Cross-fade a 12% overlap strip at the left/right edges for clean seamless wrapping
    blend_w = max(32, int(target_w * 0.12))
    out_w = target_w - blend_w
    left = arr[:, :blend_w, :]
    right = arr[:, out_w:, :]
    t = np.linspace(0.0, 1.0, blend_w, dtype=np.float32)[None, :, None]
    # Smoothstep weights
    t = t * t * (3.0 - 2.0 * t)
    blended = right * (1.0 - t) + left * t
    result = arr[:, :out_w, :].copy()
    result[:, :blend_w, :] = blended
    return Image.fromarray(np.clip(result, 0, 255).astype(np.uint8), img.mode)


def process_ground_transparency(src_path: str, out_path: str):
    img = Image.open(src_path).convert("RGB")
    # Remove the top bright sky cleanly via flood-fill from top border only
    arr = np.array(img.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]
    min_ch = np.min(rgb, axis=2)
    max_ch = np.max(rgb, axis=2)
    sat = max_ch - min_ch
    is_sky = (min_ch >= 225) & (sat < 26)

    visited = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        if is_sky[0, x]:
            visited[0, x] = True
            q.append((0, x))
    while q:
        cy, cx = q.popleft()
        if cy > int(h * 0.48):
            continue
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < int(h * 0.48) and 0 <= nx < w and not visited[ny, nx] and is_sky[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(visited, 0.0, 255.0).astype(np.float32)

    # Smooth feather along the sky/foliage boundary
    border = np.zeros((h, w), dtype=bool)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            border |= np.roll(np.roll(visited, dy, axis=0), dx, axis=1)
    halo = border & (~visited)
    luma = np.mean(rgb, axis=2)
    t = np.clip((242.0 - luma) / 55.0, 0.0, 1.0)
    alpha = np.where(halo & (luma > 185), t * 255.0, alpha)

    # Also softly fade the very top 6% edge so tree tops blend naturally into misty sky
    top_fade_h = int(h * 0.08)
    for y in range(top_fade_h):
        f = y / float(top_fade_h)
        alpha[y, :] *= (f * f)

    arr[:, :, 3] = np.clip(alpha, 0, 255)
    rgba = Image.fromarray(arr.astype(np.uint8), "RGBA")
    seamless = make_seamless_horizontal(rgba, 1400, 720)
    seamless.save(out_path)
    print(f"Saved seamless transparent ground: {out_path} ({seamless.width}x{seamless.height})")


def main():
    os.makedirs(OUT_HD, exist_ok=True)

    # 1. Stage 1 Sky (seamless wide HD backdrop)
    sky = Image.open(SKY_SRC).convert("RGBA")
    sky_seamless = make_seamless_horizontal(sky, 1400, 720)
    sky_path = os.path.join(OUT_HD, "stage1_sky.png")
    sky_seamless.save(sky_path)
    print(f"Saved {sky_path} ({sky_seamless.width}x{sky_seamless.height})")

    # 2. Stage 1 Ground/Road with transparent upper skyline
    process_ground_transparency(GND_SRC, os.path.join(OUT_HD, "stage1_ground.png"))

    # 3. Ax Battler HD Portrait
    portrait = Image.open(PORTRAIT_SRC).convert("RGBA").resize((256, 256), Image.Resampling.LANCZOS)
    p_path = os.path.join(OUT_HD, "ax_portrait.png")
    portrait.save(p_path)
    print(f"Saved {p_path} (256x256)")

    # 4. Ax Battler 8 modular skeletal parts
    # Row 0: head, torso, arm_front (gripping hand), arm_back (clenched fist)
    # Row 1: pelvis, leg_back (left-angled), leg_front (right-striding), weapon
    ax_map = [
        "head", "torso", "arm_front", "arm_back",
        "pelvis", "leg_back", "leg_front", "weapon"
    ]
    slice_2x4_sheet(AX_SRC, os.path.join(OUT_HD, "ax"), ax_map)

    # 5. Heninger 8 modular skeletal parts
    hen_map = [
        "head", "torso", "arm_front", "arm_back",
        "pelvis", "leg_back", "leg_front", "weapon"
    ]
    slice_2x4_sheet(HEN_SRC, os.path.join(OUT_HD, "heninger"), hen_map)


if __name__ == "__main__":
    main()
