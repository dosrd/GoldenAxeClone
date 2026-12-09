# Golden Axe HD (OpenGL 3.3 Core Rebuild)

A modern GPU-accelerated rebuild of the complete 9-stage **Golden Axe** campaign using **Java + LWJGL 3 (OpenGL 3.3 Core + GLFW)**, packaged as a self-contained local Windows executable (`GoldenAxeHD.exe`).

## Modern OpenGL Features
* **Multi-Pass HDR Rendering Pipeline (`GL_RGBA16F`)**: Renders natively at full desktop HD resolution (1280×720 windowed, resizable, or borderless fullscreen).
* **Dual-Pass Gaussian HDR Bloom**: Makes fire/lightning/volcano magic spells, campfires, weapon impact sparks, and glowing accents pop cinematically.
* **Procedural Normal Mapping & Dynamic 2.5D Lighting**: Computes real-time surface normals in GLSL (`sprite_hd.frag`) illuminated by stage-synced directional sun/moon lighting plus up to 32 simultaneous dynamic point lights (campfires, spells, fireballs, impact flashes, boss auras).
* **GPU Heightmap-Projected Soft Shadows (`shadow_hd.frag`)**: Uploads each stage's terrain heightmap directly to the GPU, replacing the legacy CPU per-pixel shadow rasterizer.
* **GPU Particle Engine (`ParticleSystem.java`)**: Hardware-accelerated sparks, magic bursts, rising campfire embers, and stage-specific atmospheric particles.
* **ACES Filmic Tone Mapping, Atmospheric Fog & Radial Magic Shockwaves (`post_composite.frag`)**.
* **Crisp 4× HD Bitmap Font Atlas (`GLFontAtlas.java`)** for sharp story dialogs, menus, and HUD.

## Running Locally
Run the built standalone executable directly (no Java install required to play):
```powershell
.\dist\GoldenAxeHD\GoldenAxeHD.exe
```

## Rebuilding the `.exe`
```powershell
powershell -ExecutionPolicy Bypass -File .\build_exe.ps1
```

## Controls
* **General / Graphics**:
  * `F1` — Toggle on-screen controls & graphics HUD overlay
  * `F5` — Cycle Visual Mode (`HD-2D Modern` → `Crisp HD-2D` → `Classic Retro`)
  * `F6` — Toggle HDR Bloom
  * `F7` — Toggle Dynamic Lighting & Normal Mapping
  * `F8` — Toggle GPU Particles
  * `F11` — Toggle 4:3 Aspect Ratio / 16:9 Fill
  * `F12` — Toggle Borderless Fullscreen
  * `Space` / `Enter` — Start / Confirm / Advance Dialog
* **Player 1 (1P Mode)**:
  * **Move / Sprint**: Arrow keys (double-tap `←`/`→` to sprint)
  * **`A`** *(or `O` / `Z` / `J`)* — Attack / Combo / Grab & Throw / Mount
  * **`S`** or **`Space`** *(or `P` / `X` / `K`)* — Jump
  * **`D`** *(or `I` / `C` / `L`)* — Cast Magic Spell
  * **`F`** *(or `A + S` together)* — Special Back-Attack
* **Player 2 (2P Co-op)**: `W A S D` (move), `G` (Attack), `H` (Jump), `F` (Magic); Player 1 uses Arrows + `O`/`P`/`I` or `Z`/`X`/`C` + `Space`
