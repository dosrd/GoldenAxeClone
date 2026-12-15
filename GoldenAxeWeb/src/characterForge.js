import * as THREE from 'three';
import { VirtualLight } from './render/lights.js';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { makeFlame, firePalette } from './fireFx.js';
import { forgeKnightHarness } from './knightArmor.js';
import { dressWarlord, paintWarlord } from './warlords.js';

/**
 * 3D Character Equipment & Refinement Forge:
 * - Calibrates every loaded GLB mesh with crisp sRGB mipmaps, max anisotropic filtering,
 *   anti-aliased alphaToCoverage for hair/eyelashes, and surface-aware PBR response
 *   (glossy lifelike eyes, smooth satin skin, gleaming forged steel/gold, rich matte leather/cloth).
 * - Applies cached runtime canvas texture refinement per hero preset:
 *     * Hero 1 (Kael): cleans patchy brute scruff & tribal tattoos, refines brows/jawline,
 *       deepens drab trousers and boots into dark battle-leather. His plate harness over
 *       mail is built in knightArmor.js.
 *     * Hero 2 (Tirza): replaces sci-fi SpacePirate skull-and-crossbones badges with royal
 *       crimson-gold sunburst crests, softens harsh under-eye rings, warms hair highlights.
 *     * Hero 4 (Lyra Flamebow): remaps crimson kimono cloth to woodland forest-emerald & antique gold
 *       while preserving natural warm skin tones and fixing metallic skin shading.
 * - Forges smooth high-segment sculpted PBR gear (tapered curved horns, contoured draped cloaks,
 *   beveled Damascus broadswords & twin battleaxes, sculpted recurve bows with 3-vane arrows,
 *   hair locks, circlets, harnesses, pauldrons, war-belts, & oval heraldic shields).
 */

const retouchedTexCache = new Map();

function createRetouchedTexture(origTex, cacheKey, paintFn) {
    if (!origTex || !origTex.image) return origTex;
    const key = `${cacheKey}::${origTex.uuid}`;
    if (retouchedTexCache.has(key)) return retouchedTexCache.get(key);

    const img = origTex.image;
    const w = img.naturalWidth || img.videoWidth || img.width;
    const h = img.naturalHeight || img.videoHeight || img.height;
    if (!w || !h) return origTex;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);

    try {
        paintFn(ctx, w, h);
    } catch (err) {
        console.warn('Texture refinement skipped for', cacheKey, err);
        return origTex;
    }

    const newTex = new THREE.CanvasTexture(canvas);
    newTex.flipY = origTex.flipY;
    newTex.colorSpace = origTex.colorSpace; // normal maps stay linear, colour maps stay sRGB
    newTex.wrapS = origTex.wrapS;
    newTex.wrapT = origTex.wrapT;
    newTex.repeat.copy(origTex.repeat);
    newTex.offset.copy(origTex.offset);
    newTex.rotation = origTex.rotation;
    newTex.center.copy(origTex.center);
    newTex.generateMipmaps = true;
    newTex.minFilter = THREE.LinearMipmapLinearFilter;
    newTex.magFilter = THREE.LinearFilter;
    newTex.needsUpdate = true;

    retouchedTexCache.set(key, newTex);
    return newTex;
}

/**
 * Runtime canvas texture retouching tailored to each hero's UV layout.
 */
function retouchHeroDiffuse(origTex, gearPreset, mName) {
    if (!origTex || !gearPreset) return origTex;

    // --- THE WARLORDS (Warlord.glb): one body, a skin for each of them ---
    if (gearPreset.startsWith('warlord_')) return paintWarlord(origTex, gearPreset, mName, createRetouchedTexture);

    // --- HERO 1: KAEL (Brute.glb) ---
    if (gearPreset === 'hero_vanguard') {
        // 1. Face & Upper Body Skin: clean patchy scruff, brighten eyes/cheeks, remove crude tribal tattoos!
        if (mName.includes('body_mat')) {
            return createRetouchedTexture(origTex, 'hero_vanguard_body', (ctx, w, h) => {
                // Soft warm radial skin airbrush helper (blends cleanly without flat stickers!)
                const softWash = (cx, cy, rx, ry, r, g, b, alpha) => {
                    ctx.save();
                    ctx.translate(cx * w, cy * h);
                    ctx.scale(rx * w, ry * h);
                    const grad = ctx.createRadialGradient(0, 0, 0.12, 0, 0, 1.0);
                    grad.addColorStop(0, `rgba(${r},${g},${b},${alpha})`);
                    grad.addColorStop(0.65, `rgba(${r},${g},${b},${alpha * 0.55})`);
                    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
                    ctx.fillStyle = grad;
                    ctx.beginPath();
                    ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                };

                // --- A young face: even skin, no moustache shadow, slim brows, defined eyes and lips ---
                const SKIN = [206, 156, 126];
                const ellipse = (cx, cy, rx, ry) => { ctx.beginPath(); ctx.ellipse(cx * w, cy * h, rx * w, ry * h, 0, 0, Math.PI * 2); };

                // The scalp and temples are dark under the long hair, never stubbled skin.
                // Paint everything outside the face oval hair-dark, sparing the ears.
                ctx.save();
                const hair = ctx.createRadialGradient(0.25 * w, 0.2 * h, 0.13 * w, 0.25 * w, 0.2 * h, 0.2 * w);
                hair.addColorStop(0, 'rgba(30,19,13,0)');
                hair.addColorStop(0.55, 'rgba(30,19,13,0.92)');
                hair.addColorStop(1, 'rgba(26,16,11,1)');
                ctx.beginPath();
                ctx.rect(0, 0, 0.5 * w, 0.262 * h);
                ellipse(0.25, 0.215, 0.162, 0.138);          // face
                ellipse(0.083, 0.168, 0.024, 0.05);          // ears
                ellipse(0.417, 0.168, 0.024, 0.05);
                ctx.clip('evenodd');
                ctx.fillStyle = hair;
                ctx.translate(0, 0); ctx.scale(1, 0.72);     // squash the falloff into a hairline arch
                ctx.fillRect(0, 0, 0.5 * w, 0.262 * h / 0.72);
                ctx.restore();

                // Even out the skin: this hides the old brows, the moustache shadow and the heavy folds.
                softWash(0.250, 0.200, 0.150, 0.120, ...SKIN, 0.62);
                softWash(0.250, 0.110, 0.115, 0.034, ...SKIN, 0.95);   // old brows
                softWash(0.190, 0.112, 0.050, 0.022, ...SKIN, 0.95);
                softWash(0.310, 0.112, 0.050, 0.022, ...SKIN, 0.95);
                softWash(0.250, 0.200, 0.060, 0.016, ...SKIN, 0.95);   // moustache shadow
                softWash(0.210, 0.190, 0.022, 0.030, ...SKIN, 0.55);   // folds beside the nose
                softWash(0.290, 0.190, 0.022, 0.030, ...SKIN, 0.55);
                softWash(0.250, 0.262, 0.090, 0.040, ...SKIN, 0.6);    // chin and jaw
                // Light and colour: bright forehead and nose line, a little warmth in the cheeks.
                softWash(0.250, 0.150, 0.016, 0.050, 232, 186, 156, 0.36);
                softWash(0.250, 0.092, 0.080, 0.022, 222, 174, 144, 0.3);
                softWash(0.168, 0.186, 0.040, 0.026, 214, 140, 120, 0.2);
                softWash(0.332, 0.186, 0.040, 0.026, 214, 140, 120, 0.2);

                // Brows: slim, tapered, a slight arch; built from fine strokes so they read as hair.
                ctx.save();
                ctx.lineCap = 'round';
                for (const side of [-1, 1]) {
                    const X = (u) => (0.25 + side * u) * w;
                    for (let i = 0; i < 26; i++) {
                        const t = i / 25;                                  // inner end to tail
                        const x0 = 0.026 + t * 0.070;
                        const y0 = 0.1165 - Math.sin(t * Math.PI * 0.8) * 0.0035 + t * 0.0055;
                        const len = 0.012 * (1 - t * 0.55);
                        ctx.strokeStyle = `rgba(34, 21, 14, ${0.5 - t * 0.2})`;
                        ctx.lineWidth = Math.max(1, w * 0.0032 * (1 - t * 0.55));
                        ctx.beginPath();
                        ctx.moveTo(X(x0), y0 * h);
                        ctx.lineTo(X(x0 + len), (y0 - 0.0035 + t * 0.003) * h);
                        ctx.stroke();
                    }
                    // Lash line and a faint crease so the eyes read clearly at a distance.
                    ctx.strokeStyle = 'rgba(28, 16, 12, 0.7)';
                    ctx.lineWidth = Math.max(1, w * 0.0022);
                    ctx.beginPath();
                    ctx.moveTo(X(0.036), 0.1395 * h);
                    ctx.quadraticCurveTo(X(0.062), 0.1335 * h, X(0.092), 0.1385 * h);
                    ctx.stroke();
                    ctx.strokeStyle = 'rgba(120, 78, 60, 0.3)';
                    ctx.lineWidth = Math.max(1, w * 0.0016);
                    ctx.beginPath();
                    ctx.moveTo(X(0.038), 0.132 * h);
                    ctx.quadraticCurveTo(X(0.062), 0.126 * h, X(0.09), 0.131 * h);
                    ctx.stroke();
                }
                ctx.restore();

                // Lips: natural colour, a defined line between them.
                ctx.save();
                ellipse(0.25, 0.2215, 0.040, 0.0125);
                ctx.fillStyle = 'rgba(176, 102, 94, 0.5)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(104, 54, 50, 0.6)';
                ctx.lineWidth = Math.max(1, w * 0.002);
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(0.212 * w, 0.2205 * h);
                ctx.quadraticCurveTo(0.25 * w, 0.2235 * h, 0.288 * w, 0.2205 * h);
                ctx.stroke();
                ctx.restore();
                softWash(0.250, 0.2275, 0.020, 0.005, 226, 160, 150, 0.3);  // lower-lip highlight

                // Clean off crude tribal tattoo patches on neck/traps, chest, and forearm
                softWash(0.055, 0.355, 0.058, 0.062, 186, 134, 106, 0.92);
                softWash(0.445, 0.355, 0.058, 0.062, 186, 134, 106, 0.92);
                softWash(0.120, 0.650, 0.060, 0.055, 188, 138, 110, 0.92);
                softWash(0.242, 0.672, 0.055, 0.052, 188, 138, 110, 0.92);
                softWash(0.095, 0.575, 0.055, 0.040, 188, 138, 110, 0.85);
                softWash(0.405, 0.575, 0.055, 0.040, 188, 138, 110, 0.85);
                softWash(0.655, 0.392, 0.068, 0.058, 182, 130, 102, 0.90);

                // Subtle healthy sunlit warmth across the whole body skin (never muddy/ashen)
                ctx.globalCompositeOperation = 'soft-light';
                ctx.fillStyle = 'rgba(235, 168, 118, 0.22)';
                ctx.fillRect(0, 0, w * 0.5, h);
                ctx.globalCompositeOperation = 'source-over';
            });
        }

        // 2. Trousers & Leg Wraps: deepen drab gray-brown pants into noble dark warrior leather & warm bronze wraps
        if (mName.includes('bottom')) {
            return createRetouchedTexture(origTex, 'hero_vanguard_bottoms', (ctx, w, h) => {
                // Deep rich charcoal-espresso leather on upper trousers (y: 0..0.63)
                ctx.globalCompositeOperation = 'multiply';
                ctx.fillStyle = 'rgb(112, 92, 82)';
                ctx.fillRect(0, 0, w * 0.86, h * 0.63);
                // Warm antique-bronze tanned leather wraps on lower shins (y: 0.63..1.0)
                ctx.fillStyle = 'rgb(154, 112, 74)';
                ctx.fillRect(0, h * 0.63, w * 0.86, h * 0.37);
                ctx.globalCompositeOperation = 'source-over';
            });
        }

        // 3. Boots: tan hide darkened to oiled black-brown leather under the greaves and sabatons
        if (mName.includes('shoes')) {
            return createRetouchedTexture(origTex, 'hero_vanguard_boots', (ctx, w, h) => {
                ctx.globalCompositeOperation = 'multiply';
                ctx.fillStyle = 'rgb(92, 76, 70)';
                ctx.fillRect(0, 0, w, h);
                ctx.globalCompositeOperation = 'source-over';
            });
        }
    }

    // --- HERO 2: TIRZA (Eve_By_J.Gonzales.glb) ---
    if (gearPreset === 'hero_blade' && mName.includes('spacepirate')) {
        return createRetouchedTexture(origTex, 'hero_blade_armor', (ctx, w, h) => {
            // 1. Replace BOTH yellow/black SpacePirate skull-and-crossbones shoulder badges
            //    with sculpted royal crimson & burnished gold dragonfire sunburst crests!
            const drawCrest = (cx, cy, rx, ry) => {
                ctx.save();
                ctx.translate(cx * w, cy * h);
                ctx.scale(rx * w, ry * h);

                // Outer forged antique gold rim
                const rimGrad = ctx.createRadialGradient(0, -0.15, 0.1, 0, 0, 1.0);
                rimGrad.addColorStop(0, '#ffe27a');
                rimGrad.addColorStop(0.75, '#d69c2c');
                rimGrad.addColorStop(1, '#6e4610');
                ctx.fillStyle = rimGrad;
                ctx.beginPath();
                ctx.ellipse(0, 0, 1.0, 1.0, 0, 0, Math.PI * 2);
                ctx.fill();

                // Deep royal crimson enamel shield face
                const faceGrad = ctx.createRadialGradient(0, -0.2, 0.05, 0, 0, 0.82);
                faceGrad.addColorStop(0, '#c8202c');
                faceGrad.addColorStop(0.75, '#7c1018');
                faceGrad.addColorStop(1, '#3d080c');
                ctx.fillStyle = faceGrad;
                ctx.beginPath();
                ctx.ellipse(0, 0, 0.78, 0.80, 0, 0, Math.PI * 2);
                ctx.fill();

                // Engraved golden 8-ray sunburst emblem in center
                ctx.fillStyle = '#f8cf58';
                ctx.beginPath();
                for (let i = 0; i < 16; i++) {
                    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
                    const rad = i % 2 === 0 ? 0.56 : 0.22;
                    if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
                    else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
                }
                ctx.closePath();
                ctx.fill();
                ctx.restore();
            };
            drawCrest(0.522, 0.095, 0.044, 0.068);
            drawCrest(0.614, 0.095, 0.044, 0.068);

            // 2. Soften harsh crimson/dark shadow rings around Tirza's eye sockets
            const softenEye = (cx, cy) => {
                ctx.save();
                ctx.translate(cx * w, cy * h);
                ctx.scale(0.028 * w, 0.020 * h);
                const g = ctx.createRadialGradient(0, 0, 0.25, 0, 0, 1.0);
                g.addColorStop(0, 'rgba(214, 158, 128, 0.45)');
                g.addColorStop(1, 'rgba(214, 158, 128, 0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(0, 0, 1, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            };
            softenEye(0.180, 0.138);
            softenEye(0.242, 0.138);

            // 3. Enrich vest purple trim toward royal crimson & antique gold (bottom-left armor region)
            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;
            for (let y = 0; y < h; y++) {
                const ny = y / h;
                for (let x = 0; x < w; x++) {
                    const nx = x / w;
                    const i = (y * w + x) * 4;
                    const r = d[i], g = d[i + 1], b = d[i + 2];

                    // Warm golden-amber highlights on her hair regions (top-left & hair bun)
                    const inHair = (nx < 0.46 && ny < 0.115 && !(nx > 0.13 && nx < 0.29 && ny > 0.075))
                        || (nx >= 0.45 && nx < 0.58 && ny < 0.065)
                        || (nx >= 0.40 && nx < 0.48 && ny >= 0.06 && ny < 0.23);
                    if (inHair && r < 150 && g < 130) {
                        d[i] = Math.min(255, Math.round(r * 1.42 + 24));
                        d[i + 1] = Math.min(255, Math.round(g * 1.24 + 14));
                        d[i + 2] = Math.min(255, Math.round(b * 0.85));
                        continue;
                    }

                    // Shift cool purple armor piping/tights into rich crimson-wine & dark steel
                    if (ny > 0.42 && b > r * 1.08 && b > g * 1.18) {
                        d[i] = Math.min(255, Math.round(b * 1.15 + r * 0.25));
                        d[i + 1] = Math.round(g * 0.72);
                        d[i + 2] = Math.round(r * 0.55);
                    }
                }
            }
            ctx.putImageData(imgData, 0, 0);
        });
    }

    // --- HERO 3: BORAN (Paladin_WProp_J_Nordstrom.glb) ---
    // Warm his exposed weathered face UV region (bottom-left of Paladin_diffuse.png) now that the knight visor is removed!
    if (gearPreset === 'hero_axe' && mName.includes('paladin')) {
        return createRetouchedTexture(origTex, 'hero_axe_face', (ctx, w, h) => {
            ctx.save();
            ctx.globalCompositeOperation = 'soft-light';
            ctx.fillStyle = 'rgba(255, 198, 152, 0.45)';
            ctx.fillRect(0.0, 0.65 * h, 0.175 * w, 0.17 * h);
            ctx.globalCompositeOperation = 'source-over';
            ctx.restore();
        });
    }

    // --- HERO 4: LYRA FLAMEBOW (Kachujin_G_Rosales.glb) ---
    // Remap crimson-red kimono cloth into deep woodland emerald-green & gold while 100% protecting skin!
    if (gearPreset === 'hero_archer' && mName.includes('kachujin')) {
        return createRetouchedTexture(origTex, 'hero_lyra_emerald', (ctx, w, h) => {
            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;

            for (let y = 0; y < h; y++) {
                const ny = y / h;
                for (let x = 0; x < w; x++) {
                    const nx = x / w;

                    // Strictly protect all skin UV islands (face, hands, midriff, thighs, calf patch)
                    const inFace = nx < 0.37 && ny < 0.245;
                    const inHands = nx >= 0.25 && nx < 0.44 && ny < 0.16;
                    const inTorsoSkin = nx >= 0.30 && nx < 0.58 && ny >= 0.33 && ny < 0.65;
                    const inThighSkin = nx >= 0.59 && ny < 0.22;
                    const inRightThigh = nx >= 0.81 && ny >= 0.21 && ny < 0.35;
                    const inSmallSkin = nx >= 0.64 && nx < 0.76 && ny >= 0.63 && ny < 0.79;
                    if (inFace || inHands || inTorsoSkin || inThighSkin || inRightThigh || inSmallSkin) {
                        continue;
                    }

                    const i = (y * w + x) * 4;
                    const r = d[i], g = d[i + 1], b = d[i + 2];

                    // Remap crimson kimono / red sashes -> deep forest emerald woodland ranger green
                    if (r > 42 && r > g * 1.38 && r > b * 1.35) {
                        const nr = Math.round(g * 0.58 + r * 0.10);
                        const ng = Math.min(255, Math.round(r * 0.74 + g * 0.26));
                        const nb = Math.min(255, Math.round(b * 0.65 + r * 0.28));
                        d[i] = nr;
                        d[i + 1] = ng;
                        d[i + 2] = nb;
                    }
                    // Remap navy-blue thigh wrap & scarf -> deep moss-emerald leather
                    else if (b > 48 && b > r * 1.18 && b > g * 1.05) {
                        const nr = Math.round(r * 0.62);
                        const ng = Math.min(255, Math.round(b * 0.76 + g * 0.20));
                        const nb = Math.round(b * 0.56);
                        d[i] = nr;
                        d[i + 1] = ng;
                        d[i + 2] = nb;
                    }
                }
            }
            ctx.putImageData(imgData, 0, 0);
        });
    }

    return origTex;
}

export function refineModelMaterials(modelRoot, renderer, tintHex = null, gearPreset = null) {
    const maxAniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
    const isWebGL2 = Boolean(renderer && renderer.capabilities && renderer.capabilities.isWebGL2);
    const mats = [];

    modelRoot.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;

        // Ensure smooth vertex normals if geometry lacks them
        if (obj.geometry && !obj.geometry.attributes.normal) {
            obj.geometry.computeVertexNormals();
        }

        const meshName = (obj.name || '').toLowerCase();
        const applyOne = (origMat) => {
            const mat = origMat.clone();
            const mName = `${meshName} ${(mat.name || '').toLowerCase()}`;

            // Runtime canvas texture enhancement for hero visual harmony & handsome facial polish
            if (gearPreset && mat.map) {
                mat.map = retouchHeroDiffuse(mat.map, gearPreset, mName);
            }
            // Kael's skin normal map has an older man's folds and frown baked in; flatten them on the face.
            if (gearPreset === 'hero_vanguard' && mat.normalMap && mName.includes('body_mat')) {
                mat.normalMap = createRetouchedTexture(mat.normalMap, 'hero_vanguard_face_normal', (ctx, w, h) => {
                    ctx.save();
                    ctx.translate(0.25 * w, 0.2 * h);
                    ctx.scale(0.17 * w, 0.15 * h);
                    const flat = ctx.createRadialGradient(0, 0, 0.3, 0, 0, 1);
                    flat.addColorStop(0, 'rgba(128,128,255,0.9)');
                    flat.addColorStop(0.7, 'rgba(128,128,255,0.8)');
                    flat.addColorStop(1, 'rgba(128,128,255,0)');
                    ctx.fillStyle = flat;
                    ctx.beginPath();
                    ctx.arc(0, 0, 1, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                });
            }

            if (tintHex && mat.color) {
                mat.color.multiply(new THREE.Color(tintHex));
            }

            // Upgrade every texture map with crisp mipmaps + max anisotropic filtering
            const maps = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap, mat.emissiveMap];
            for (const tex of maps) {
                // Everyone built from this model shares its pictures. Marked as changed for each new man, they would
                // all be sent to the graphics card again and the game would stand still for a fifth of a second.
                if (!tex || (tex.anisotropy === maxAniso && tex.minFilter === THREE.LinearMipmapLinearFilter && tex.magFilter === THREE.LinearFilter)) continue;
                tex.anisotropy = maxAniso;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.needsUpdate = true;
            }

            // Priority-ordered surface-aware PBR calibration (prevents 'brute' from mis-typing eyes/hair/cloth!)
            const isEye = /(eye|cornea|iris|pupil)/.test(mName) && !/lash/.test(mName);
            const isLashOrHair = /(lash|hair|moustache|beard|brow|fur)/.test(mName);
            const isClothOrLeather = /(bottom|shoe|boot|pant|cloth|cape|cloak|tunic|belt|strap|leather|top)/.test(mName);
            const isMetal = /(armor|metal|steel|iron|sword|axe|blade|shield|helm|plate|chain|gold|weapon|greave|gauntlet|paladin|knight|guard|dreyar)/.test(mName);
            const isSkin = /(skin|body|face|head|muscle|flesh|maria|arm|torso)/.test(mName);

            if (isEye) {
                // Crisp glossy lifelike eyes (never dull matte!)
                if (mat.roughness !== undefined) mat.roughness = 0.08;
                if (mat.metalness !== undefined) mat.metalness = 0.02;
                mat.envMapIntensity = 1.85;
                if (mat.normalScale) mat.normalScale.set(0.35, 0.35);
            } else if (isLashOrHair) {
                if (mat.roughness !== undefined) mat.roughness = 0.54;
                if (mat.metalness !== undefined) mat.metalness = 0.0;
                mat.envMapIntensity = 0.88;
                if (mat.normalScale) mat.normalScale.set(0.85, 0.85);
                if (mat.transparent || mat.alphaTest > 0) {
                    // Smooth MSAA alphaToCoverage edges with zero WebGL alpha-sorting glitches!
                    mat.alphaTest = 0.36;
                    if (isWebGL2) {
                        mat.transparent = false;
                        mat.alphaToCoverage = true;
                        mat.depthWrite = true;
                    }
                }
            } else if (gearPreset === 'hero_blade' && mName.includes('spacepirate')) {
                // Balanced burnished satin-armor & smooth skin calibration for Tirza
                if (mat.roughness !== undefined) mat.roughness = 0.44;
                if (mat.metalness !== undefined) mat.metalness = 0.26;
                mat.envMapIntensity = 1.38;
                if (mat.normalScale) mat.normalScale.set(0.84, 0.84);
            } else if (gearPreset === 'hero_axe' && mName.includes('paladin')) {
                // Balanced satin steel + natural warm skin on Paladin's shared single-atlas texture!
                if (mat.roughness !== undefined) mat.roughness = 0.40;
                if (mat.metalness !== undefined) mat.metalness = 0.36;
                mat.envMapIntensity = 1.48;
                if (mat.normalScale) mat.normalScale.set(0.88, 0.88);
            } else if (gearPreset === 'hero_archer' && mName.includes('kachujin')) {
                // Fix Kachujin's baked 0.50 metalness that made Lyra's face & skin look metallic!
                if (mat.roughness !== undefined) mat.roughness = 0.50;
                if (mat.metalness !== undefined) mat.metalness = 0.06;
                mat.envMapIntensity = 1.02;
                if (mat.normalScale) mat.normalScale.set(0.76, 0.76);
                if (mat.transparent && isWebGL2) {
                    mat.alphaTest = 0.32;
                    mat.transparent = false;
                    mat.alphaToCoverage = true;
                    mat.depthWrite = true;
                }
            } else if (gearPreset === 'hero_warrior') {
                // Kael is one generated mesh with one texture set: its roughness and metal maps already
                // tell skin from bronze, fur and leather, so the values it came with stay as they are.
                mat.envMapIntensity = 1.0;
                if (mat.normalScale) mat.normalScale.set(1.0, 1.0);
            } else if (gearPreset === 'warlord_burner') {
                // A finished body (tools/meshy-bake/finish.mjs): its own maps tell iron from skin, leather and cloth.
                mat.envMapIntensity = 1.15;
            } else if (gearPreset && gearPreset.startsWith('warlord_') && mName.includes('body_mat')) {
                // Oiled, hard-worked skin: every muscle and vein of the sculpt is meant to show.
                if (mat.roughness !== undefined) mat.roughness = 0.46;
                if (mat.metalness !== undefined) mat.metalness = 0.02;
                mat.envMapIntensity = 0.95;
                if (mat.normalScale) mat.normalScale.set(1.3, 1.3);
            } else if (gearPreset === 'enemy_flame_archer' && mName.includes('akai')) {
                if (mat.roughness !== undefined) mat.roughness = 0.48;
                if (mat.metalness !== undefined) mat.metalness = 0.14;
                mat.envMapIntensity = 1.12;
                if (mat.normalScale) mat.normalScale.set(0.88, 0.88);
            } else if (isClothOrLeather) {
                if (mat.roughness !== undefined) mat.roughness = 0.66;
                if (mat.metalness !== undefined) mat.metalness = 0.08;
                mat.envMapIntensity = 0.96;
                if (mat.normalScale) mat.normalScale.set(1.02, 1.02);
            } else if (isMetal) {
                if (mat.roughness !== undefined) mat.roughness = Math.min(0.36, Math.max(0.18, mat.roughness * 0.72));
                if (mat.metalness !== undefined) mat.metalness = Math.max(0.70, mat.metalness);
                mat.envMapIntensity = 1.72;
                if (mat.normalScale) mat.normalScale.set(1.05, 1.05);
            } else if (isSkin) {
                // Smooth refined satin skin — toned-down normalScale removes harsh facial pore/wrinkle noise!
                if (mat.roughness !== undefined) mat.roughness = 0.48;
                if (mat.metalness !== undefined) mat.metalness = 0.02;
                mat.envMapIntensity = 0.98;
                if (mat.normalScale) mat.normalScale.set(0.66, 0.66);
            } else {
                if (mat.roughness !== undefined) mat.roughness = Math.min(0.74, Math.max(0.28, mat.roughness));
                mat.envMapIntensity = mat.metalness !== undefined && mat.metalness > 0.15 ? 1.42 : 0.96;
                if (mat.normalScale) mat.normalScale.set(1.0, 1.0);
            }

            mat.needsUpdate = true;
            mats.push({
                mat,
                baseEmissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0),
            });
            return mat;
        };

        if (Array.isArray(obj.material)) {
            obj.material = obj.material.map(applyOne);
        } else if (obj.material) {
            obj.material = applyOne(obj.material);
        }
    });

    return mats;
}

function findBones(modelRoot) {
    const map = new Map();
    let unitScale = 100; // Mixamo Armature scale is 0.01 -> 100 bone units = 1 meter
    modelRoot.traverse((obj) => {
        if (obj.isBone) {
            const norm = MixamoAnimRetargeter.normalizeBoneName(obj.name);
            map.set(norm, obj);
            if (norm === 'hips') {
                const len = Math.max(Math.abs(obj.position.y), Math.abs(obj.position.z));
                if (len > 0.01) unitScale = len;
            }
        }
    });
    return { bones: map, s: unitScale };
}

/**
 * Make the skin around some bones fuller or slimmer without scaling the bones themselves.
 *
 * A scaled bone scales everything that hangs from it, along its own axes. A thigh made thicker that way
 * stretches the shin as soon as the knee bends, because the shin then lies across the thigh's thick
 * direction: by a quarter of its length at a right angle, for a thigh a quarter thicker.
 *
 * Here the same change of shape is put into the skin instead. Each bone's skin is reshaped once, as it
 * stands in the bind pose, by rewriting the bone's bind matrix; the bones keep a scale of one, so every
 * limb keeps its length however it bends. In the bind pose the model looks exactly as it would with the
 * bones scaled.
 *
 * @param {THREE.Object3D} modelRoot
 * @param {Array<[THREE.Bone|undefined, number[]]>} shapes a bone and its [x, y, z] factors along the
 *        bone's own axes. As a bone's scale would, they also shape the skin of every bone below it.
 * @param {THREE.Bone[]} [carried] limbs that the shapes above them move but do not stretch. A broader chest
 *        carries the arms outward whole; stretched with it, their skin would slide away from their joints.
 */
function reshapeSkin(modelRoot, shapes, carried = []) {
    const meshes = [];
    modelRoot.traverse((obj) => {
        if (obj.isSkinnedMesh && obj.skeleton) meshes.push(obj);
    });

    // For each reshaped bone: the scaling about that bone, as it stands in the bind pose.
    const reshape = new Map();
    const scale = new THREE.Matrix4();
    for (const [bone, [x, y, z]] of shapes) {
        const mesh = bone && meshes.find((m) => m.skeleton.bones.includes(bone));
        if (!mesh) continue;
        const toBone = mesh.skeleton.boneInverses[mesh.skeleton.bones.indexOf(bone)];
        reshape.set(bone, new THREE.Matrix4().copy(toBone).invert().multiply(scale.makeScale(x, y, z)).multiply(toBone));
    }
    if (!reshape.size) return;

    // A carried limb's joint goes where the reshaped skin now has it.
    const moves = carried.map((limb) => {
        const { bones, boneInverses } = meshes.find((m) => m.skeleton.bones.includes(limb)).skeleton;
        const joint = new THREE.Vector3().setFromMatrixPosition(boneInverses[bones.indexOf(limb)].clone().invert());
        const toParent = boneInverses[bones.indexOf(limb.parent)];
        const was = joint.clone().applyMatrix4(toParent);
        for (let b = limb.parent; b; b = b.parent) if (reshape.has(b)) joint.applyMatrix4(reshape.get(b));
        return [limb, joint.applyMatrix4(toParent).sub(was)];
    });
    for (const [limb, move] of moves) limb.position.add(move);

    const done = new Set();
    for (const mesh of meshes) {
        const skeleton = mesh.skeleton;
        if (done.has(skeleton)) continue;
        done.add(skeleton);
        // Copies of a model share one set of bind matrices, so this one is given its own.
        skeleton.boneInverses = skeleton.boneInverses.map((toBone, i) => {
            const own = toBone.clone();
            const above = [];                       // reshaped bones from this one up to the root
            for (let b = skeleton.bones[i]; b; b = b.parent) {
                if (reshape.has(b)) above.push(reshape.get(b));
                if (carried.includes(b)) break;
            }
            // The outermost applies last, as it would with scaled bones, so it stands first in the product.
            for (let k = above.length - 1; k >= 0; k--) own.multiply(above[k]);
            return own;
        });
    }
}

let weaponTexCache = null;

/**
 * Generates crisp procedural HD PBR Albedo + Bump maps for forged weapons, armor & shields:
 * - Damascus layered hammered steel (ripples + brushed fuller grain + bright bevel)
 * - Engraved antique runic gold/bronze (filigree knotwork + dark patina grooves)
 * - Wrapped leather & carved dark oak grip grain
 */
function getWeaponTextures() {
    if (weaponTexCache) return weaponTexCache;

    const makeTex = (w, h, drawFn, srgb = true) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        drawFn(c.getContext('2d'), w, h);
        const t = new THREE.CanvasTexture(c);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
    };

    // 1. Damascus Forged Steel Albedo & Bump
    const steelMap = makeTex(256, 256, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, w, 0);
        bg.addColorStop(0.0, '#788496');
        bg.addColorStop(0.35, '#b8c6d8');
        bg.addColorStop(0.50, '#eef6ff');
        bg.addColorStop(0.65, '#b8c6d8');
        bg.addColorStop(1.0, '#707c8e');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y += 5) {
            ctx.strokeStyle = y % 10 === 0 ? 'rgba(32,42,58,0.26)' : 'rgba(255,255,255,0.22)';
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 12) {
                const wave = Math.sin(x * 0.065 + y * 0.09) * 5.5 + Math.cos(x * 0.14 - y * 0.05) * 2.5;
                if (x === 0) ctx.moveTo(x, y + wave);
                else ctx.lineTo(x, y + wave);
            }
            ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 45; i++) {
            const sx = (i * 53) % w;
            const sy = (i * 89) % h;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + 18, sy + 7);
            ctx.stroke();
        }
    }, true);

    const steelBump = makeTex(256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y += 6) {
            ctx.strokeStyle = y % 12 === 0 ? '#5c5c5c' : '#a4a4a4';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 12) {
                const wave = Math.sin(x * 0.065 + y * 0.09) * 5.5;
                if (x === 0) ctx.moveTo(x, y + wave);
                else ctx.lineTo(x, y + wave);
            }
            ctx.stroke();
        }
    }, false);

    // 2. Engraved Runic Antique Gold Albedo & Bump
    const goldMap = makeTex(256, 256, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0.0, '#c68a1c');
        bg.addColorStop(0.45, '#ffe074');
        bg.addColorStop(0.75, '#e2a82e');
        bg.addColorStop(1.0, '#9e6812');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(72, 38, 6, 0.38)';
        ctx.lineWidth = 3;
        for (let y = 16; y < h; y += 32) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
            for (let x = 16; x < w; x += 32) {
                ctx.beginPath();
                ctx.moveTo(x, y - 10);
                ctx.lineTo(x + 10, y);
                ctx.lineTo(x, y + 10);
                ctx.lineTo(x - 10, y);
                ctx.closePath();
                ctx.stroke();
            }
        }
    }, true);

    const goldBump = makeTex(256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#909090';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#404040';
        ctx.lineWidth = 3;
        for (let y = 16; y < h; y += 32) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
            for (let x = 16; x < w; x += 32) {
                ctx.beginPath();
                ctx.moveTo(x, y - 10);
                ctx.lineTo(x + 10, y);
                ctx.lineTo(x, y + 10);
                ctx.lineTo(x - 10, y);
                ctx.closePath();
                ctx.stroke();
            }
        }
    }, false);

    // 3. Wrapped Leather & Carved Oak Haft Texture
    const woodMap = makeTex(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#4c2c16';
        ctx.fillRect(0, 0, w, h);
        for (let i = -h; i < w + h; i += 14) {
            ctx.strokeStyle = 'rgba(22, 10, 4, 0.52)';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i + h, h);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(138, 86, 44, 0.34)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(i + 4, 0);
            ctx.lineTo(i + h + 4, h);
            ctx.stroke();
        }
    }, true);

    const woodBump = makeTex(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, w, h);
        for (let i = -h; i < w + h; i += 14) {
            ctx.strokeStyle = '#363636';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i + h, h);
            ctx.stroke();
        }
    }, false);

    weaponTexCache = { steelMap, steelBump, goldMap, goldBump, woodMap, woodBump };
    return weaponTexCache;
}

function pbr(color, roughness = 0.35, metalness = 0.75, emissive = 0x000000, emissiveIntensity = 0, texKind = null) {
    const opts = {
        color,
        roughness,
        metalness,
        emissive,
        emissiveIntensity,
    };
    if (texKind) {
        const wt = getWeaponTextures();
        if (texKind === 'steel') {
            opts.map = wt.steelMap;
            opts.bumpMap = wt.steelBump;
            opts.bumpScale = 0.022;
        } else if (texKind === 'gold') {
            opts.map = wt.goldMap;
            opts.bumpMap = wt.goldBump;
            opts.bumpScale = 0.028;
        } else if (texKind === 'wood') {
            opts.map = wt.woodMap;
            opts.bumpMap = wt.woodBump;
            opts.bumpScale = 0.032;
        }
    }
    const m = new THREE.MeshStandardMaterial(opts);
    m.envMapIntensity = metalness > 0.5 ? 1.75 : 1.02;
    return m;
}

// =============================================================================
// SMOOTH HIGH-SEGMENT SCULPTED GEOMETRY BUILDERS (ZERO BOXY / JAGGED EDGES!)
// =============================================================================

/**
 * Builds a smoothly tapered, twist-free tube mesh along a 3D CatmullRomCurve3 using
 * Parallel Transport (Rotation-Minimizing) frames so S-curves (recurve bows, wavy hair locks,
 * swept Viking horns, curved crossguards, & circlets) NEVER pinch or twist at inflection points!
 */
function buildTaperedCurveMesh(
    points,
    radiusFn,
    mat,
    tubularSegs = 20,
    radialSegs = 12,
    squashX = 1.0,
    squashY = 1.0,
    refAxis = null
) {
    const curve = new THREE.CatmullRomCurve3(points);
    const tangents = [];
    for (let i = 0; i <= tubularSegs; i++) {
        tangents.push(curve.getTangentAt(i / tubularSegs).normalize());
    }

    // Build stable twist-free Parallel Transport (Bishop) frames
    const normals = new Array(tubularSegs + 1);
    const binormals = new Array(tubularSegs + 1);
    const upRef = refAxis ? refAxis.clone().normalize() : new THREE.Vector3(0, 1, 0);
    const t0 = tangents[0];
    const seedRef = Math.abs(t0.dot(upRef)) < 0.94 ? upRef : new THREE.Vector3(0, 0, 1);
    const n0 = new THREE.Vector3().crossVectors(t0, seedRef).normalize();
    const b0 = new THREE.Vector3().crossVectors(n0, t0).normalize();
    normals[0] = n0;
    binormals[0] = b0;

    const stepQ = new THREE.Quaternion();
    for (let i = 1; i <= tubularSegs; i++) {
        const prevT = tangents[i - 1];
        const currT = tangents[i];
        stepQ.setFromUnitVectors(prevT, currT);
        const ni = normals[i - 1].clone().applyQuaternion(stepQ);
        ni.addScaledVector(currT, -ni.dot(currT));
        if (ni.lengthSq() < 1e-6) {
            ni.copy(normals[i - 1]);
        } else {
            ni.normalize();
        }
        const bi = new THREE.Vector3().crossVectors(ni, currT).normalize();
        normals[i] = ni;
        binormals[i] = bi;
    }

    const positions = [];
    const uvs = [];
    const indices = [];

    const pt = new THREE.Vector3();
    const vtx = new THREE.Vector3();

    for (let i = 0; i <= tubularSegs; i++) {
        const t = i / tubularSegs;
        curve.getPointAt(t, pt);
        const normal = normals[i];
        const binormal = binormals[i];
        const rad = Math.max(0.0005, radiusFn(t));

        for (let j = 0; j <= radialSegs; j++) {
            const v = (j / radialSegs) * Math.PI * 2;
            const sin = Math.sin(v) * squashY;
            const cos = -Math.cos(v) * squashX;
            vtx.copy(pt)
                .addScaledVector(normal, cos * rad)
                .addScaledVector(binormal, sin * rad);
            positions.push(vtx.x, vtx.y, vtx.z);
            uvs.push(t, j / radialSegs);
        }
    }

    const row = radialSegs + 1;
    for (let i = 0; i < tubularSegs; i++) {
        for (let j = 0; j < radialSegs; j++) {
            const a = i * row + j;
            const b = (i + 1) * row + j;
            const c = (i + 1) * row + (j + 1);
            const d = i * row + (j + 1);
            indices.push(a, b, d, b, c, d);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
}

/**
 * Sculpted smoothly contoured draped hero cloak (replaces flat rigid PlaneGeometry boards!).
 * Curves smoothly around the shoulders & flows downward with natural vertical drapery folds & gold hem trim.
 */
function buildDrapedCloak(widthTop, widthBot, length, colorHex, trimHex = 0xe8b848, backOffset = -0.17) {
    const g = new THREE.Group();
    const segX = 18;
    const segY = 14;
    const geo = new THREE.BufferGeometry();
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let iy = 0; iy <= segY; iy++) {
        const v = iy / segY; // 0 = shoulder collar, 1 = flowing hem
        const halfW = (widthTop + (widthBot - widthTop) * Math.pow(v, 0.85)) * 0.5;
        const wrapAngle = (0.95 - v * 0.42); // curves snugly around shoulders, flares gracefully below
        for (let ix = 0; ix <= segX; ix++) {
            const u = ix / segX;
            const su = (u - 0.5) * 2; // -1 .. +1
            const theta = su * wrapAngle;
            const x = Math.sin(theta) * halfW / Math.max(0.25, Math.sin(wrapAngle));
            const curveZ = (Math.cos(theta) - 1.0) * (0.14 - v * 0.05);
            // Graceful soft sinusoidal fabric drapery waves increasing toward hem
            const fold = Math.sin(su * Math.PI * 2.5) * 0.018 * v + Math.cos(su * Math.PI * 1.5) * 0.012 * v;
            // Gentle trailing sweep backward away from the legs
            const sweepZ = backOffset - v * 0.13 + curveZ + fold;
            // Gently scalloped noble hem edge
            const hemScallop = (1 - su * su) * 0.045 * v;
            const y = -v * length - hemScallop;
            positions.push(x, y, sweepZ);
            uvs.push(u, v);
        }
    }

    const row = segX + 1;
    for (let iy = 0; iy < segY; iy++) {
        for (let ix = 0; ix < segX; ix++) {
            const a = iy * row + ix;
            const b = (iy + 1) * row + ix;
            const c = (iy + 1) * row + (ix + 1);
            const d = iy * row + (ix + 1);
            indices.push(a, b, d, b, c, d);
        }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    // Rich woven cloth texture with an antique gold hem border
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const baseCol = new THREE.Color(colorHex);
    const darkCol = baseCol.clone().multiplyScalar(0.62);
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, `#${baseCol.getHexString()}`);
    grad.addColorStop(0.75, `#${baseCol.clone().multiplyScalar(0.84).getHexString()}`);
    grad.addColorStop(1.0, `#${darkCol.getHexString()}`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    // Subtle gold woven hem border
    const tCol = new THREE.Color(trimHex);
    ctx.fillStyle = `#${tCol.getHexString()}`;
    ctx.fillRect(0, 117, 128, 5);
    ctx.fillRect(0, 111, 128, 2);
    const cloakTex = new THREE.CanvasTexture(c);
    cloakTex.colorSpace = THREE.SRGBColorSpace;
    cloakTex.anisotropy = 8;

    const clothMat = new THREE.MeshStandardMaterial({
        map: cloakTex,
        roughness: 0.78,
        metalness: 0.08,
        side: THREE.DoubleSide,
    });
    g.add(new THREE.Mesh(geo, clothMat));

    // Twin forged shoulder clasps anchoring the cloak neatly onto the collar
    const claspMat = pbr(trimHex, 0.22, 0.92, 0, 0, 'gold');
    for (const side of [-1, 1]) {
        const clasp = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), claspMat);
        clasp.scale.set(1.1, 0.9, 0.55);
        clasp.position.set(side * widthTop * 0.44, -0.01, backOffset + 0.09);
        g.add(clasp);
    }
    return g;
}

/**
 * Sculpted smoothly beveled curved crescent double-bladed war axe head (high-segment smooth edges!).
 */
function buildCrescentAxeHead(wingW, wingH, bladeMat, collarMat) {
    const grp = new THREE.Group();
    const makeWing = (side) => {
        const shape = new THREE.Shape();
        shape.moveTo(0, wingH * 0.19);
        shape.quadraticCurveTo(side * wingW * 0.54, wingH * 0.33, side * wingW * 0.92, wingH * 0.55);
        shape.quadraticCurveTo(side * wingW * 1.15, 0, side * wingW * 0.92, -wingH * 0.55);
        shape.quadraticCurveTo(side * wingW * 0.54, -wingH * 0.33, 0, -wingH * 0.19);
        shape.closePath();
        const geo = new THREE.ExtrudeGeometry(shape, {
            depth: 0.016,
            curveSegments: 24,
            bevelEnabled: true,
            bevelThickness: 0.012,
            bevelSize: 0.010,
            bevelSegments: 5,
        });
        geo.translate(0, 0, -0.008);
        geo.computeVertexNormals();
        return new THREE.Mesh(geo, bladeMat);
    };
    grp.add(makeWing(-1), makeWing(1));

    // Smooth lathe-turned central socket collar + spear-tip finial
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.048, wingH * 0.44, 20), collarMat);
    const bandTop = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.010, 10, 24), collarMat);
    bandTop.rotation.x = Math.PI / 2;
    bandTop.position.y = wingH * 0.21;
    const bandBot = bandTop.clone();
    bandBot.position.y = -wingH * 0.21;
    const finialPts = [
        new THREE.Vector2(0.036, 0),
        new THREE.Vector2(0.028, wingH * 0.10),
        new THREE.Vector2(0.014, wingH * 0.26),
        new THREE.Vector2(0.001, wingH * 0.38),
    ];
    const finial = new THREE.Mesh(new THREE.LatheGeometry(finialPts, 16), collarMat);
    finial.position.y = wingH * 0.21;
    grp.add(collar, bandTop, bandBot, finial);
    return grp;
}

/**
 * Sculpted smoothly beveled tapered sword blade with smooth high-segment razor point!
 */
function buildTaperedSwordBlade(width, length, mat, curve = 0) {
    const shape = new THREE.Shape();
    shape.moveTo(-width * 0.5, 0);
    shape.lineTo(width * 0.5, 0);
    shape.quadraticCurveTo(width * 0.43 + curve, length * 0.74, curve * 1.32, length);
    shape.quadraticCurveTo(-width * 0.43 + curve * 0.68, length * 0.74, -width * 0.5, 0);
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.010,
        curveSegments: 24,
        bevelEnabled: true,
        bevelThickness: 0.009,
        bevelSize: 0.007,
        bevelSegments: 5,
    });
    geo.translate(0, 0, -0.005);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
}

/**
 * Sculpted smooth curved winged crossguard (replaces blocky BoxGeometry + 6-sided Cones!).
 */
function buildSculptedCrossguard(guardWidth, goldMat, gemMat) {
    const g = new THREE.Group();
    const pts = [
        new THREE.Vector3(-guardWidth * 0.50, 0.022, 0),
        new THREE.Vector3(-guardWidth * 0.26, -0.006, 0),
        new THREE.Vector3(0, -0.002, 0),
        new THREE.Vector3(guardWidth * 0.26, -0.006, 0),
        new THREE.Vector3(guardWidth * 0.50, 0.022, 0),
    ];
    const bar = buildTaperedCurveMesh(
        pts,
        (t) => {
            const c = 1 - Math.abs(t - 0.5) * 2; // 0 at tips, 1 at center
            return 0.010 + c * 0.016;
        },
        goldMat,
        24,
        14,
        1.0,
        1.25,
        new THREE.Vector3(0, 0, 1)
    );
    g.add(bar);

    // Rounded finial knobs at crossguard tips
    for (const side of [-1, 1]) {
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.015, 12, 10), goldMat);
        tip.position.set(side * guardWidth * 0.50, 0.022, 0);
        g.add(tip);
    }

    // Center collar medallion + smooth faceted cabochon gem on both faces
    const collar = new THREE.Mesh(new THREE.SphereGeometry(0.030, 16, 12), goldMat);
    collar.scale.set(1.15, 0.85, 0.92);
    g.add(collar);
    for (const sz of [-1, 1]) {
        const gem = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 12), gemMat);
        gem.scale.set(0.95, 1.15, 0.55);
        gem.position.set(0, 0, sz * 0.024);
        g.add(gem);
    }
    return g;
}

/**
 * Builds a richly sculpted, smoothly curved vertical OVAL PBR Hero Shield tailored to each champion:
 * - High-segment smooth dome, forged torus rim, curved surface-hugging cross-straps (ZERO protruding boxes!),
 *   12 rounded rivets, and heraldic center boss.
 */
function buildHeroShieldMesh(heroPreset) {
    const g = new THREE.Group();
    const isRound = heroPreset === 'hero_warrior';   // Kael's round bronze-age shield
    const isAx = heroPreset === 'hero_vanguard' || isRound;
    const isBlade = heroPreset === 'hero_blade' || heroPreset === 'hero_dawnblade';
    const isAxe = heroPreset === 'hero_axe';
    const isLyra = heroPreset === 'hero_archer';
    const isShadow = heroPreset === 'hero_shadowbow';   // Jael's round leather buckler, dark and unpolished

    const faceCol = isShadow ? 0x2a2a20 : isBlade ? 0x8e141e : isAxe ? 0x2d405c : isLyra ? 0x135432 : 0x562c1c;
    const rimCol  = isShadow ? 0x8a744a : isBlade ? 0xf7ca4c : isAxe ? 0xd8e2ee : isLyra ? 0xf4cf58 : 0xe4ad42;
    const bossCol = isShadow ? 0xa08a58 : isBlade ? 0xffe478 : isAxe ? 0xf5c342 : isLyra ? 0x5effa6 : 0xf4c452;

    const faceMat = pbr(faceCol, 0.42, isAxe ? 0.74 : 0.34, 0x000000, 0, isAxe ? 'steel' : 'wood');
    const rimMat  = pbr(rimCol, isShadow ? 0.42 : 0.20, isShadow ? 0.82 : 0.94, 0x000000, 0, isAxe ? 'steel' : 'gold');
    const bossMat = pbr(bossCol, isShadow ? 0.38 : 0.18, isShadow ? 0.86 : 0.96, 0x000000, 0, 'gold');

    const oval = new THREE.Group();
    if (isRound || isShadow) oval.scale.set(1.06, 1.06, 1.0);
    else oval.scale.set(0.86, 1.28, 1.0);

    // Smooth high-segment gently domed oval shield face
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.50), faceMat);
    dome.rotation.x = Math.PI / 2;
    dome.scale.set(1, 0.22, 1);
    oval.add(dome);

    const backing = new THREE.Mesh(new THREE.CylinderGeometry(0.314, 0.314, 0.022, 32), pbr(0x322014, 0.86, 0.10));
    backing.rotation.x = Math.PI / 2;
    backing.position.z = -0.011;
    oval.add(backing);

    // Forged smooth outer oval metallic rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.318, 0.027, 16, 40), rimMat);
    rim.position.z = 0.008;
    oval.add(rim);

    // Inner engraved decorative trim ring hugging dome contour
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(0.228, 0.009, 12, 36), rimMat);
    innerRim.position.z = 0.048;
    oval.add(innerRim);

    // Curved dome-hugging reinforcement arcs (ZERO boxy flat planks sticking through the dome!)
    const arcV = new THREE.Mesh(new THREE.TorusGeometry(0.318, 0.015, 10, 28, Math.PI), rimMat);
    arcV.rotation.y = Math.PI / 2;
    arcV.scale.set(0.225, 1.0, 1.0);
    arcV.position.z = 0.008;
    const arcH = new THREE.Mesh(new THREE.TorusGeometry(0.318, 0.014, 10, 28, Math.PI), rimMat);
    arcH.rotation.x = -Math.PI / 2;
    arcH.scale.set(1.0, 0.225, 1.0);
    arcH.position.z = 0.008;
    oval.add(arcV, arcH);

    // 12 smooth hemisphere rivets along rim contour
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const stud = new THREE.Mesh(new THREE.SphereGeometry(0.015, 12, 10), bossMat);
        stud.position.set(Math.cos(a) * 0.276, Math.sin(a) * 0.276, 0.036);
        oval.add(stud);
    }
    g.add(oval);

    // Center circular steel/gold boss (un-squashed so the central boss stays crisply round!)
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.088, 20, 16), bossMat);
    boss.scale.set(1, 1, 0.56);
    boss.position.z = 0.068;
    g.add(boss);

    if (isAx) {
        const emberGem = new THREE.Mesh(new THREE.SphereGeometry(0.038, 16, 12), pbr(0xff8c28, 0.14, 0.35, 0xd44a10, 0.72));
        emberGem.scale.set(1, 1, 0.65);
        emberGem.position.z = 0.112;
        g.add(emberGem);
    } else if (isBlade) {
        const ruby = new THREE.Mesh(new THREE.SphereGeometry(0.040, 16, 12), pbr(0xff2836, 0.12, 0.28, 0xc81422, 0.75));
        ruby.scale.set(0.95, 1.15, 0.65);
        ruby.position.z = 0.110;
        g.add(ruby);
    } else if (isLyra) {
        const emerald = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), pbr(0x38ff98, 0.12, 0.28, 0x16cc68, 0.75));
        emerald.scale.set(0.9, 1.2, 0.6);
        emerald.position.z = 0.110;
        g.add(emerald);
    }

    // Smooth leather arm grip handle on rear face
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.10, 0.018, 10, 20, Math.PI), pbr(0x2a1a10, 0.88, 0.05));
    strap.rotation.y = Math.PI / 2;
    strap.rotation.z = Math.PI / 2;
    strap.scale.set(1.0, 0.45, 1.0);
    strap.position.set(0, 0, -0.022);
    g.add(strap);

    return g;
}

/**
 * Builds a world-scale Sculpted Two-Hand Aligned Recurve Bow Rig (`group`, `bowStave`, `stringTop`,
 * `stringBot`, `nockedArrow`, `flameGroup`, `topTipLocal`, `botTipLocal`):
 * - Uses smooth variable-thickness `CatmullRomCurve3` recurve limbs (thick ergonomic riser ->
 *   graceful tapered recurve limb tips!) + arrow rest shelf + 3-vane contoured feathered arrow!
 * - `bowStave` origin (0,0,0) sits EXACTLY in LeftHand palm center; +X points toward the target, +Y UP!
 */
function buildAlignedBowRig(preset) {
    const isShadow = preset === 'hero_shadowbow';   // Jael: dark yew, aged bronze, no gilding
    const isHero = preset === 'hero_archer' || isShadow;
    const group = new THREE.Group();
    const bowStave = new THREE.Group();
    group.add(bowStave);

    const limbMat = pbr(isShadow ? 0x2e1d12 : isHero ? 0x6c4020 : 0x4e1812, isShadow ? 0.58 : 0.46, isShadow ? 0.14 : 0.24, 0, 0, 'wood');
    const goldMat = isShadow
        ? pbr(0x8a744a, 0.40, 0.84, 0x000000, 0, 'gold')
        : pbr(isHero ? 0xf7cf52 : 0xe8a438, 0.18, 0.95, isHero ? 0x382000 : 0x240800, 0.18, 'gold');
    const leatherMat = pbr(isShadow ? 0x20271c : isHero ? 0x164a2e : 0x3a120e, 0.74, 0.14, 0, 0, 'wood');

    // Graceful double-recurve bow profile (1.28m tall, smooth S-curve recurve tips!)
    // Grip sits at EXACTLY (0, 0, 0) in LeftHand palm!
    const bowPts = [
        new THREE.Vector3(-0.24, -0.64, 0), // bottom recurve tip (sweeps slightly forward at tip!)
        new THREE.Vector3(-0.29, -0.50, 0), // bottom outer limb reflex
        new THREE.Vector3(-0.18, -0.32, 0), // bottom mid limb
        new THREE.Vector3(-0.04, -0.14, 0), // bottom riser fade
        new THREE.Vector3( 0.00,  0.00, 0), // ergonomic center palm grip!
        new THREE.Vector3(-0.04,  0.14, 0), // top riser fade
        new THREE.Vector3(-0.18,  0.32, 0), // top mid limb
        new THREE.Vector3(-0.29,  0.50, 0), // top outer limb reflex
        new THREE.Vector3(-0.24,  0.64, 0), // top recurve tip
    ];
    const staveMesh = buildTaperedCurveMesh(
        bowPts,
        (t) => {
            const d = Math.abs(t - 0.5) * 2; // 0 at grip, 1 at tips
            return 0.025 - d * 0.012;        // 2.5cm thick riser tapering smoothly to 1.3cm tips!
        },
        limbMat,
        40,
        14,
        1.15,
        0.78,
        new THREE.Vector3(0, 0, 1)
    );
    staveMesh.castShadow = true;
    bowStave.add(staveMesh);

    // Ergonomic wrapped grip + engraved gold collars + sculpted arrow rest shelf right at (0, 0, 0)
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.028, 0.19, 18), leatherMat);
    const gripCollarTop = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.007, 10, 20), goldMat);
    gripCollarTop.rotation.x = Math.PI / 2;
    gripCollarTop.position.y = 0.095;
    const gripCollarBot = gripCollarTop.clone();
    gripCollarBot.position.y = -0.095;
    const arrowShelf = new THREE.Mesh(new THREE.SphereGeometry(0.020, 12, 10), goldMat);
    arrowShelf.scale.set(1.3, 0.55, 0.9);
    arrowShelf.position.set(0.026, 0.055, 0);
    bowStave.add(grip, gripCollarTop, gripCollarBot, arrowShelf);

    // Ornate curved gold recurve tip ferrules & string nocks
    const topTipLocal = new THREE.Vector3(-0.245, 0.635, 0);
    const botTipLocal = new THREE.Vector3(-0.245, -0.635, 0);
    for (const sy of [1, -1]) {
        const tipCone = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.11, 14), goldMat);
        tipCone.position.set(-0.228, sy * 0.675, 0);
        tipCone.rotation.z = sy > 0 ? -0.45 : Math.PI + 0.45;
        const tipRing = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.005, 8, 16), goldMat);
        tipRing.position.set(-0.245, sy * 0.630, 0);
        tipRing.rotation.x = Math.PI / 2;
        bowStave.add(tipCone, tipRing);
    }

    // Smooth taut 2-segment bowstring
    const strGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 1.0, 10);
    const strMat = new THREE.MeshStandardMaterial({ color: 0xf7f2dc, roughness: 0.55, metalness: 0.05 });
    const stringTop = new THREE.Mesh(strGeo, strMat);
    const stringBot = new THREE.Mesh(strGeo, strMat);
    group.add(stringTop, stringBot);

    // Perfectly aligned Nocked Arrow: rear nock at x = 0 (RightHand fingers!), broadhead at x = +0.96!
    const nockedArrow = new THREE.Group();
    const arrowLen = 0.94;
    const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0095, 0.0105, arrowLen, 12),
        pbr(0xe8d0a0, 0.52, 0.14)
    );
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = arrowLen * 0.5;

    // Beveled leaf-shaped steel/emerald/flame broadhead
    const headMat = isShadow
        ? pbr(0xc6d2cc, 0.22, 0.92, 0x2a3a22, 0.30, 'steel')
        : isHero
            ? pbr(0x52ffb0, 0.14, 0.72, 0x18e078, 0.92)
            : pbr(0xff9228, 0.18, 0.55, 0xff4210, 1.15);
    const headShape = new THREE.Shape();
    headShape.moveTo(0, 0);
    headShape.quadraticCurveTo(0.04, 0.036, 0.15, 0);
    headShape.quadraticCurveTo(0.04, -0.036, 0, 0);
    const headGeo = new THREE.ExtrudeGeometry(headShape, {
        depth: 0.006,
        curveSegments: 12,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.003,
        bevelSegments: 3,
    });
    headGeo.translate(arrowLen - 0.01, 0, -0.003);
    const headMesh = new THREE.Mesh(headGeo, headMat);
    const headCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.011, 0.03, 12), goldMat);
    headCollar.rotation.z = Math.PI / 2;
    headCollar.position.x = arrowLen - 0.015;

    // 3 contoured feather vanes spaced evenly at 120° around the shaft (ZERO blocky rectangles!)
    const fletchShape = new THREE.Shape();
    fletchShape.moveTo(0.02, 0.008);
    fletchShape.quadraticCurveTo(0.06, 0.044, 0.17, 0.032);
    fletchShape.lineTo(0.19, 0.008);
    fletchShape.closePath();
    const fletchGeo = new THREE.ShapeGeometry(fletchShape, 10);
    const fletchMat = new THREE.MeshStandardMaterial({
        color: isShadow ? 0x9ad85a : isHero ? 0x38ff9c : 0xff5a18,
        emissive: isShadow ? 0x2c5a12 : isHero ? 0x109048 : 0x992008,
        emissiveIntensity: isShadow ? 0.30 : 0.45,
        roughness: 0.55,
        side: THREE.DoubleSide,
    });
    nockedArrow.add(shaft, headCollar, headMesh);
    for (let k = 0; k < 3; k++) {
        const vane = new THREE.Mesh(fletchGeo, fletchMat);
        vane.rotation.x = (k * Math.PI * 2) / 3;
        nockedArrow.add(vane);
    }

    // Optional blazing flame right on the nocked arrowhead (visible during Enemy Flame Archer draw!)
    let flameGroup = null;
    if (!isHero) {
        flameGroup = new THREE.Group();
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 12), new THREE.MeshBasicMaterial({ color: 0xfff08a }));
        const halo = new THREE.Mesh(
            new THREE.SphereGeometry(0.145, 14, 12),
            new THREE.MeshBasicMaterial({
                color: 0xff4c12,
                transparent: true,
                opacity: 0.76,
                blending: THREE.AdditiveBlending, fog: false,
                depthWrite: false,
            })
        );
        const light = new VirtualLight(0xff6418, 18, 7, 1.7);
        flameGroup.add(core, halo, light);
        flameGroup.position.set(arrowLen + 0.06, 0, 0);
        flameGroup.visible = false;
        nockedArrow.add(flameGroup);
    }

    group.add(nockedArrow);
    return {
        group,
        bowStave,
        stringTop,
        stringBot,
        nockedArrow,
        flameGroup,
        topTipLocal,
        botTipLocal,
        arrowTipLocal: new THREE.Vector3(arrowLen + 0.06, 0, 0),
    };
}

/**
 * Sculpted, slim tapered medieval leather & engraved-gold hip scabbard (high-segment smooth oval).
 */
function buildTaperedScabbard(leatherMat, goldMat, width = 0.054, length = 0.54) {
    const g = new THREE.Group();

    const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.52, length, 20), leatherMat);
    body.scale.set(width * 0.52, 1, width * 0.24);
    body.position.y = length * 0.5;
    g.add(body);

    const locket = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.94, 0.068, 20), goldMat);
    locket.scale.set(width * 0.58, 1, width * 0.30);
    locket.position.y = 0.034;
    g.add(locket);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.92, 0.032, 20), goldMat);
    band.scale.set(width * 0.48, 1, width * 0.25);
    band.position.y = length * 0.38;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.004, 10, 18), goldMat);
    ring.position.set(0, length * 0.38, width * 0.26);
    g.add(band, ring);

    const chape = new THREE.Mesh(new THREE.ConeGeometry(1, 0.095, 16), goldMat);
    chape.scale.set(width * 0.27, 1, width * 0.14);
    chape.position.y = length + 0.046;
    g.add(chape);

    return g;
}

/**
 * Matching sculpted sheathed sword hilt & curved winged crossguard flush against the scabbard throat.
 */
function buildSheathedHilt(leatherMat, goldMat, gemMat, guardWidth = 0.22, gripLen = 0.19) {
    const g = new THREE.Group();

    const guard = buildSculptedCrossguard(guardWidth, goldMat, gemMat);
    guard.position.y = -0.010;
    guard.rotation.z = Math.PI; // wings sweep subtly toward the scabbard throat
    g.add(guard);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, gripLen, 16), leatherMat);
    grip.position.y = -0.020 - gripLen * 0.5;
    const gripRing = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.005, 8, 18), goldMat);
    gripRing.rotation.x = Math.PI / 2;
    gripRing.position.y = -0.020 - gripLen * 0.5;
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.026, 16, 12), goldMat);
    pommel.scale.set(1.0, 1.18, 0.85);
    pommel.position.y = -0.028 - gripLen;
    g.add(grip, gripRing, pommel);

    return g;
}

/**
 * Builds a world-scale Live Two-Hand Palm-Aligned Broadsword Rig (mounted on fighter root):
 * - Local origin (0, 0, 0) sits EXACTLY inside RightHand's closed palm!
 * - Local -Y passes straight down through LeftHand's closed palm to the sculpted gold pommel!
 * - Local +Y extends dead-straight along the gleaming smoothly beveled Damascus steel blade!
 */
function buildAlignedSwordRig(preset) {
    const isShadow = preset === 'hero_shadowbow';   // Jael's short blade: a hand shorter than Lyra's, bronze-fitted
    const isLyra = preset === 'hero_archer' || isShadow;
    const isAx = preset === 'hero_vanguard';
    const group = new THREE.Group();

    const goldMat = isShadow
        ? pbr(0x8a744a, 0.38, 0.86, 0x000000, 0, 'gold')
        : pbr(isAx ? 0xeab848 : isLyra ? 0xf7cf52 : 0xf5c84c, 0.18, 0.95, 0x382000, 0.16, 'gold');
    const gemMat = isShadow
        ? pbr(0x9ad85a, 0.20, 0.30, 0x3c7a1c, 0.55)
        : isLyra
        ? pbr(0x38ff98, 0.12, 0.28, 0x18e070, 0.95)
        : isAx
            ? pbr(0x3aa2ff, 0.12, 0.30, 0x1668e0, 0.92)
            : pbr(0xff1e32, 0.12, 0.28, 0xd41424, 0.95);
    const steelMat = pbr(0xecf6ff, 0.12, 0.97, 0, 0, 'steel');
    const leatherMat = pbr(isShadow ? 0x231a12 : isAx ? 0x3e2214 : isLyra ? 0x264430 : 0x4c1418, 0.72, 0.16, 0, 0, 'wood');

    const gripLen = isShadow ? 0.27 : isLyra ? 0.30 : isAx ? 0.38 : 0.34;
    const bladeW = isShadow ? 0.064 : isLyra ? 0.072 : isAx ? 0.108 : 0.092;
    const bladeLen = isShadow ? 0.78 : isLyra ? 0.96 : isAx ? 1.24 : 1.14;
    const guardW = isShadow ? 0.20 : isLyra ? 0.26 : isAx ? 0.36 : 0.32;

    // Smooth lathe-contoured ergonomic two-hand wrapped leather grip
    const gripPts = [
        new THREE.Vector2(0.017, 0.048),
        new THREE.Vector2(0.020, 0.048 - gripLen * 0.25),
        new THREE.Vector2(0.018, 0.048 - gripLen * 0.50),
        new THREE.Vector2(0.021, 0.048 - gripLen * 0.78),
        new THREE.Vector2(0.016, 0.048 - gripLen),
    ];
    const hilt = new THREE.Mesh(new THREE.LatheGeometry(gripPts, 18), leatherMat);
    const gripRing = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0055, 10, 20), goldMat);
    gripRing.rotation.x = Math.PI / 2;
    gripRing.position.y = 0.048 - gripLen * 0.5;

    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.034, 18, 14), goldMat);
    pommel.scale.set(1.0, 1.18, 0.85);
    pommel.position.y = 0.048 - gripLen - 0.022;
    const pommelGem = new THREE.Mesh(new THREE.SphereGeometry(0.016, 14, 10), gemMat);
    pommelGem.position.y = 0.048 - gripLen - 0.044;
    group.add(hilt, gripRing, pommel, pommelGem);

    // Sculpted Smooth Curved Winged Crossguard right above RightHand (y = +0.056)
    const guard = buildSculptedCrossguard(guardW, goldMat, gemMat);
    guard.position.y = 0.056;
    group.add(guard);

    // Gleaming Forged Damascus Steel Tapered Broadsword Blade + Smooth Tapered Golden Fuller Spine
    const blade = buildTaperedSwordBlade(bladeW, bladeLen, steelMat, isLyra ? 0.034 : 0);
    blade.position.y = 0.064;
    const fuller = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.014, bladeLen * 0.34, 12), goldMat);
    fuller.scale.set(1.0, 1.0, 0.72);
    fuller.position.y = 0.064 + bladeLen * 0.17;
    group.add(blade, fuller);

    group.traverse((c) => {
        if (c.isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
        }
    });

    return { group, bladeLen, isAxe: false };
}

/**
 * Builds a world-scale Live Two-Hand Palm-Aligned Twin Battleaxe Rig for Boran!
 * - Local origin (0, 0, 0) sits EXACTLY inside RightHand's closed palm!
 * - Local -Y passes straight down through LeftHand's closed palm to the gold butt-cap!
 * - Local +Y extends straight up to the gleaming beveled Damascus & Runic-Gold double crescent head!
 */
function buildAlignedAxeRig() {
    const group = new THREE.Group();
    const goldMat = pbr(0xf7c948, 0.20, 0.95, 0x302000, 0.14, 'gold');
    const steelMat = pbr(0xe4effc, 0.14, 0.97, 0, 0, 'steel');
    const woodMat = pbr(0x4f3018, 0.72, 0.14, 0, 0, 'wood');
    const gemMat = pbr(0x4cc9ff, 0.12, 0.30, 0x1890e8, 0.90);

    // Smooth carved oak & leather-wrapped two-hand haft spanning y = -0.34 .. +0.74
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.026, 1.06, 18), woodMat);
    haft.position.y = 0.20;
    group.add(haft);

    // Engraved runic gold grip bands (above right hand, between hands, and butt cap)
    for (const ry of [0.06, -0.14, -0.30, 0.44]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.006, 10, 20), goldMat);
        band.rotation.x = Math.PI / 2;
        band.position.y = ry;
        group.add(band);
    }

    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), goldMat);
    pommel.scale.set(1.0, 1.15, 1.0);
    pommel.position.y = -0.34;
    group.add(pommel);

    // Sculpted double crescent Damascus & Runic-Gold Battleaxe Head
    const headCrescent = buildCrescentAxeHead(0.32, 0.44, steelMat, goldMat);
    headCrescent.position.y = 0.62;
    group.add(headCrescent);

    // Lightning-sapphire runic medallion inset on both faces of the axe collar
    for (const sz of [-1, 1]) {
        const gem = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), gemMat);
        gem.scale.set(1, 1, 0.5);
        gem.position.set(0, 0.62, sz * 0.044);
        group.add(gem);
    }

    group.traverse((c) => {
        if (c.isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
        }
    });

    return { group, bladeLen: 0.92, isAxe: true };
}

// =============================================================================
// BOSS ARMOURY
// =============================================================================

/** A surface that glows on its own (weapon edges, runes, soulfire), bright enough to bloom. */
function glowMat(hex, strength = 2.0) {
    const m = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false });
    m.color.set(hex).multiplyScalar(strength);
    return m;
}

function shadowAll(group) {
    group.traverse((c) => {
        if (c.isMesh && !c.userData.isFlame) {
            c.castShadow = true;
            c.receiveShadow = true;
        }
    });
}

/**
 * Two-hand war axe for a boss. Same contract as the heroes' rigs: the origin sits in the
 * right palm, -Y runs down the haft through the left palm, +Y up to the head.
 * @param {object} o grip: how far apart this model's hands sit on a haft (rig units);
 *                   size: head and haft scale; burning: flames rise off the head
 */
function buildBossAxeRig({ grip = 0.5, size = 1, bladeHex = 0xa8b4c4, bladeEmissive = 0x000000, emissiveK = 0, glowHex = 0xff7a1c, haftHex = 0x2e1c12, ironHex = 0x3c4048, burning = false, lightK = 0 } = {}) {
    const group = new THREE.Group();
    const haftMat = pbr(haftHex, 0.78, 0.12, 0, 0, 'wood');
    const ironMat = pbr(ironHex, 0.34, 0.9, 0, 0, 'steel');
    const bladeMat = pbr(bladeHex, 0.22, 0.95, bladeEmissive, emissiveK, 'steel');
    const edgeMat = glowMat(glowHex, 2.0);

    const top = 0.94 * size;
    const bottom = -(grip + 0.22);
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.034, top - bottom, 16), haftMat);
    haft.position.y = (top + bottom) / 2;
    group.add(haft);

    for (const y of [0.09, -grip * 0.5, -grip - 0.1, top - 0.46 * size]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.009, 10, 20), ironMat);
        band.rotation.x = Math.PI / 2;
        band.position.y = y;
        group.add(band);
    }
    const butt = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.15, 12), ironMat);
    butt.rotation.x = Math.PI;
    butt.position.y = bottom - 0.07;
    group.add(butt);

    const headY = top - 0.2 * size;
    const wingW = 0.36 * size;
    const wingH = 0.62 * size;
    const head = buildCrescentAxeHead(wingW, wingH, bladeMat, ironMat);
    head.position.y = headY;
    group.add(head);

    // Lit cutting edges following each crescent
    for (const side of [-1, 1]) {
        const pts = [];
        for (let i = 0; i <= 8; i++) {
            const u = i / 8;
            const a = (1 - u) * (1 - u);
            const b = 2 * u * (1 - u);
            const c = u * u;
            pts.push(new THREE.Vector3(side * wingW * (a * 0.92 + b * 1.15 + c * 0.92), headY + wingH * 0.55 * (a - c), 0));
        }
        group.add(buildTaperedCurveMesh(pts, (t) => 0.004 + Math.sin(t * Math.PI) * 0.010, edgeMat, 20, 8));
    }
    for (const sz of [-1, 1]) {
        const stud = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), edgeMat);
        stud.scale.set(1, 1, 0.5);
        stud.position.set(0, headY, sz * 0.05);
        group.add(stud);
    }
    shadowAll(group);

    if (burning) {
        const palette = firePalette(glowHex, 0xffe890);
        for (const [fx, w, h] of [[-0.22, 0.62, 1.0], [0.2, 0.55, 0.85], [0, 0.42, 0.6]]) {
            const f = makeFlame({ palette, width: w * size, height: h * size, intensity: 1.9, speed: 1.5 });
            f.position.set(fx * size, headY + (fx === 0 ? 0.2 : -0.05) * size, 0);
            group.add(f);
        }
    }
    if (lightK > 0) {
        const light = new VirtualLight(glowHex, lightK, 5.5, 1.8);
        light.position.set(0, headY, 0.3);
        group.add(light);
    }
    return { group, bladeLen: top, isAxe: true, autoGrip: true, edges: 2 };
}

/**
 * Two-hand greatsword for a boss; same grip contract as buildBossAxeRig.
 * @param {object} o serrated: saw teeth down both edges and a spiked iron guard
 */
function buildBossSwordRig({ grip = 0.3, bladeLen = 1.3, bladeW = 0.13, bladeHex = 0xe4effa, bladeEmissive = 0x000000, emissiveK = 0, guardHex = 0xf0c248, gemHex = 0x3ea8ff, glowHex = 0x6ab8ff, serrated = false, lightK = 0 } = {}) {
    const group = new THREE.Group();
    const gripMat = pbr(0x241a16, 0.78, 0.15, 0, 0, 'wood');
    const guardMat = pbr(guardHex, 0.22, 0.93, 0, 0, serrated ? 'steel' : 'gold');
    const bladeMat = pbr(bladeHex, 0.16, 0.96, bladeEmissive, emissiveK, 'steel');
    const runeMat = glowMat(glowHex, 1.9);

    const bottom = -(grip + 0.17);
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.027, 0.07 - bottom, 14), gripMat);
    hilt.position.y = (0.07 + bottom) / 2;
    group.add(hilt);
    for (const y of [-grip * 0.5, -grip - 0.08]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.006, 8, 18), guardMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = y;
        group.add(ring);
    }
    const pommel = new THREE.Mesh(serrated ? new THREE.OctahedronGeometry(0.058, 0) : new THREE.SphereGeometry(0.044, 16, 12), guardMat);
    pommel.position.y = bottom - 0.035;
    group.add(pommel);

    if (serrated) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.065), guardMat);
        bar.position.y = 0.085;
        group.add(bar);
        for (const side of [-1, 1]) {
            const horn = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.16, 8), guardMat);
            horn.position.set(side * 0.25, 0.15, 0);
            horn.rotation.z = -side * 0.5;
            group.add(horn);
        }
    } else {
        const guard = buildSculptedCrossguard(0.44, guardMat, pbr(gemHex, 0.14, 0.3, gemHex, 0.9));
        guard.scale.setScalar(1.25);
        guard.position.y = 0.085;
        group.add(guard);
    }

    const blade = buildTaperedSwordBlade(bladeW, bladeLen, bladeMat, 0);
    blade.position.y = 0.095;
    group.add(blade);

    // Lit fuller, standing just proud of both faces of the blade
    const fuller = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.011, bladeLen * 0.66, 8), runeMat);
    fuller.scale.z = 1.7;
    fuller.position.y = 0.095 + bladeLen * 0.36;
    group.add(fuller);

    if (serrated) {
        // The edge of the tapered blade at parameter u (see buildTaperedSwordBlade)
        for (let i = 0; i < 7; i++) {
            const u = 0.1 + i * 0.075;
            const ex = bladeW * ((1 - u) * (1 - u) * 0.5 + 2 * u * (1 - u) * 0.43);
            const ey = bladeLen * (2 * u * (1 - u) * 0.74 + u * u);
            for (const side of [-1, 1]) {
                const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.085, 4), i % 2 === 0 ? runeMat : bladeMat);
                tooth.position.set(side * (ex + 0.02), 0.095 + ey, 0);
                tooth.rotation.z = -side * (Math.PI / 2 - 0.5);
                group.add(tooth);
            }
        }
    }
    shadowAll(group);
    if (lightK > 0) {
        const light = new VirtualLight(glowHex, lightK, 5.5, 1.8);
        light.position.set(0, 0.095 + bladeLen * 0.5, 0.3);
        group.add(light);
    }
    return { group, bladeLen, isAxe: false, autoGrip: true, edges: 2 };
}

/** Ring of iron with tall and short spikes; `tipMat` picks out every other tall one. */
function buildSpikedCrown(radius, bandMat, tipMat, spikes = 9, tall = 0.15) {
    const crown = new THREE.Group();
    const band = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.05, radius * 0.48, 28, 1, true), bandMat);
    band.material.side = THREE.DoubleSide;
    crown.add(band);
    for (let i = 0; i < spikes; i++) {
        const a = (i / spikes) * Math.PI * 2;
        const isTall = i % 2 === 0;
        const h = isTall ? tall : tall * 0.55;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.15, h, 8), isTall && i % 4 === 0 ? tipMat : bandMat);
        spike.position.set(Math.sin(a) * radius, radius * 0.24 + h * 0.5, Math.cos(a) * radius);
        spike.rotation.set(Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2);
        crown.add(spike);
    }
    return crown;
}

/** Horsehair crest running front to back over a helm: a fan of tapered strands on a metal ridge. */
function buildHelmCrest(hairHex, ridgeMat, length = 0.3, height = 0.16) {
    const g = new THREE.Group();
    const hairMat = pbr(hairHex, 0.62, 0.1);
    const strands = 9;
    for (let i = 0; i < strands; i++) {
        const u = i / (strands - 1);          // 0 = brow, 1 = nape
        const z = length * (0.5 - u);
        const lean = (u - 0.35) * 0.9;        // sweeps back toward the nape
        const h = height * (0.75 + 0.35 * Math.sin(u * Math.PI));
        const strand = buildTaperedCurveMesh(
            [
                new THREE.Vector3(0, 0, z),
                new THREE.Vector3(0, h * 0.55, z - lean * h * 0.35),
                new THREE.Vector3(0, h, z - lean * h),
            ],
            (t) => 0.026 * (1 - t * 0.7),
            hairMat, 8, 8, 0.55, 1.0
        );
        g.add(strand);
    }
    const ridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, length, 4, 10), ridgeMat);
    ridge.rotation.x = Math.PI / 2;
    g.add(ridge);
    return g;
}

/**
 * Kael's hair: long, dark, centre-parted. One continuous shell covers the scalp
 * from the hairline, falls in curtains beside the face and down the back to the
 * shoulder blades; loose locks on top give it body. Coordinates are in the head
 * bone's space (metres): x across, y up from the neck joint, z forward.
 */
function buildVanguardLongHair() {
    const g = new THREE.Group();
    const C = { y: 0.10, z: 0.012 };
    const TOP = 0.213;
    const RY = TOP - C.y;
    const SEG = 64;
    const ROWS = 22;
    const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

    // Where the hair ends at each angle around the head (0 = straight ahead).
    const endY = (a) => {
        const A = Math.abs(a) * 180 / Math.PI;
        let y;
        if (A < 28) y = 0.153 - 0.004 * Math.cos(A * Math.PI / 28);          // hairline, slight peak at the parting
        else if (A < 82) y = 0.153 - smooth(28, 82, A) * 0.215;              // curtains down past the cheekbones
        else if (A < 118) y = -0.062 - smooth(82, 118, A) * 0.05;            // resting above the shoulders
        else y = -0.112 - smooth(118, 180, A) * 0.2;                         // long down the back
        if (A > 34) y += 0.011 * Math.sin(a * 13) + 0.007 * Math.sin(a * 29 + 1.3); // uneven tips
        return y;
    };
    const radius = (a) => {
        const rx = 0.113;
        const rz = Math.cos(a) > 0 ? 0.135 : 0.106;
        return 1 / Math.sqrt((Math.sin(a) / rx) ** 2 + (Math.cos(a) / rz) ** 2);
    };

    const pos = [];
    const col = [];
    const idx = [];
    for (let i = 0; i <= SEG; i++) {
        const a = -Math.PI + (i / SEG) * Math.PI * 2;
        const yEnd = endY(a);
        const R = radius(a);
        // Strand streaks: each angle keeps one shade from crown to tip.
        const shade = 0.82 + 0.3 * Math.sin(a * 57) * Math.sin(a * 23 + 0.7) + 0.12 * Math.sin(a * 131);
        for (let j = 0; j <= ROWS; j++) {
            const t = j / ROWS;
            const y = TOP - (TOP - yEnd) * t;
            let r;
            if (y >= C.y) {
                r = R * Math.sqrt(Math.max(0, 1 - ((y - C.y) / RY) ** 2));
            } else {
                // Below the widest point the hair hangs: in a touch at the neck, out again over the shoulders.
                const u = (C.y - y) / 0.4;
                const back = Math.max(0, -Math.cos(a));
                r = R * (1 - 0.1 * Math.sin(Math.min(1, u * 2.2) * Math.PI) + (0.2 + 0.3 * back) * u * u);
            }
            r += 0.0032 * Math.sin(a * 44 + 2.2 * Math.sin(y * 42)) * Math.min(1, t * 4); // ridges read as locks
            pos.push(Math.sin(a) * r, y, C.z + Math.cos(a) * r);
            const tip = 1 + 0.25 * t;
            col.push(0.020 * shade * tip, 0.0115 * shade * tip, 0.0075 * shade * tip);
            if (i < SEG && j < ROWS) {
                const p = i * (ROWS + 1) + j;
                const q = p + ROWS + 1;
                idx.push(p, q, p + 1, p + 1, q, q + 1);
            }
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const shellMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.0, side: THREE.DoubleSide });
    g.add(new THREE.Mesh(geo, shellMat));

    // Loose locks: curtains framing the face, and a few lying over the shell for depth.
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d120c, roughness: 0.44, metalness: 0.0 });
    const light = new THREE.MeshStandardMaterial({ color: 0x33211a, roughness: 0.4, metalness: 0.0 });
    const locks = [];
    for (const sx of [-1, 1]) {
        // From the parting, out over the temple and down beside the cheek.
        locks.push({ pts: [[0.006, 0.176, 0.112], [0.046, 0.160, 0.124], [0.086, 0.110, 0.104], [0.100, 0.040, 0.084], [0.094, -0.030, 0.080]], r0: 0.019, r1: 0.006, hi: true, sx });
        locks.push({ pts: [[0.004, 0.186, 0.098], [0.058, 0.176, 0.098], [0.102, 0.120, 0.066], [0.114, 0.040, 0.046], [0.110, -0.050, 0.050]], r0: 0.021, r1: 0.007, hi: false, sx });
        locks.push({ pts: [[0.012, 0.166, 0.118], [0.036, 0.146, 0.130], [0.066, 0.108, 0.122], [0.080, 0.066, 0.112]], r0: 0.012, r1: 0.004, hi: false, sx });
        // Over the ear and onto the shoulder.
        locks.push({ pts: [[0.030, 0.205, 0.030], [0.092, 0.170, 0.020], [0.118, 0.090, 0.006], [0.124, 0.000, -0.004], [0.128, -0.080, 0.004]], r0: 0.022, r1: 0.008, hi: true, sx });
        // Down the back.
        locks.push({ pts: [[0.030, 0.208, -0.020], [0.070, 0.170, -0.082], [0.082, 0.070, -0.108], [0.090, -0.070, -0.118], [0.098, -0.200, -0.138]], r0: 0.024, r1: 0.008, hi: false, sx });
        locks.push({ pts: [[0.010, 0.212, -0.030], [0.030, 0.165, -0.098], [0.036, 0.050, -0.116], [0.040, -0.120, -0.128], [0.046, -0.290, -0.150]], r0: 0.026, r1: 0.009, hi: true, sx });
    }
    locks.push({ pts: [[0, 0.214, -0.010], [0, 0.180, -0.090], [0, 0.060, -0.118], [0, -0.130, -0.130], [0, -0.310, -0.154]], r0: 0.026, r1: 0.009, hi: false, sx: 1 });
    for (const lk of locks) {
        const vecs = lk.pts.map(([x, y, z]) => new THREE.Vector3(x * lk.sx, y, z));
        g.add(buildTaperedCurveMesh(vecs, (t) => lk.r0 * (1 - t) + lk.r1 * t, lk.hi ? light : dark, 18, 10, 1.5, 0.7));
    }
    return g;
}

/**
 * Reshape the Brute's lower face for a younger look: a narrower jaw, slimmer nose
 * and softer brow. Works on the shared geometry, so it runs once per model.
 */
function sculptYoungFace(modelRoot, head, unit) {
    let body = null;
    modelRoot.traverse((o) => { if (o.isSkinnedMesh && o.name === 'Mesh007') body = o; });
    if (!body || !head || body.geometry.userData.youngFace) return;
    const sk = body.skeleton;
    const hi = sk.bones.indexOf(head);
    if (hi < 0) return;
    body.geometry.userData.youngFace = true;

    const toHead = new THREE.Matrix4().multiplyMatrices(sk.boneInverses[hi], body.bindMatrix);
    const fromHead = toHead.clone().invert();
    const posAttr = body.geometry.attributes.position;
    const si = body.geometry.attributes.skinIndex;
    const sw = body.geometry.attributes.skinWeight;
    const v = new THREE.Vector3();
    const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const bump = (x, c, half) => Math.max(0, 1 - ((x - c) / half) ** 2);

    // Head-space position of every vertex the head bone moves.
    const count = posAttr.count;
    const hx = new Float32Array(count);
    const hy = new Float32Array(count);
    const hz = new Float32Array(count);
    const hw = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        let wgt = 0;
        for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === hi) wgt += sw.getComponent(i, k);
        hw[i] = wgt;
        v.fromBufferAttribute(posAttr, i).applyMatrix4(toHead).divideScalar(unit);
        hx[i] = v.x; hy[i] = v.y; hz[i] = v.z;
    }

    // Smooth away the deep folds beside the nose and mouth and the frown between the brows.
    // Vertices doubled along texture seams are welded first so the surface stays closed.
    const weld = new Map();
    const canon = new Int32Array(count);
    for (let i = 0; i < count; i++) {
        const key = `${Math.round(hx[i] * 1e5)},${Math.round(hy[i] * 1e5)},${Math.round(hz[i] * 1e5)}`;
        if (!weld.has(key)) weld.set(key, i);
        canon[i] = weld.get(key);
    }
    const soften = (i) => {
        if (hw[i] < 0.9 || hz[i] < 0.07) return 0;
        const ax = Math.abs(hx[i]);
        const cheek = smooth(0.014, 0.024, ax) * smooth(0.085, 0.07, ax) * smooth(-0.045, -0.03, hy[i]) * smooth(0.05, 0.04, hy[i]);
        const forehead = smooth(0.076, 0.084, hy[i]) * smooth(0.17, 0.15, hy[i]) * smooth(0.09, 0.1, hz[i]);
        return Math.max(cheek, forehead);
    };
    const amount = new Float32Array(count);
    let any = false;
    for (let i = 0; i < count; i++) { amount[i] = soften(i); if (amount[i] > 0) any = true; }
    const index = body.geometry.index;
    if (any && index) {
        const nb = new Map();
        const link = (a, b) => { if (a === b) return; if (!nb.has(a)) nb.set(a, new Set()); nb.get(a).add(b); };
        for (let t = 0; t < index.count; t += 3) {
            const a = canon[index.getX(t)], b = canon[index.getX(t + 1)], c = canon[index.getX(t + 2)];
            if (amount[a] <= 0 && amount[b] <= 0 && amount[c] <= 0) continue;
            link(a, b); link(b, a); link(a, c); link(c, a); link(b, c); link(c, b);
        }
        for (let pass = 0; pass < 5; pass++) {
            const nx = new Map();
            for (const [i, set] of nb) {
                if (amount[i] <= 0) continue;
                let ax = 0, ay = 0, az = 0;
                for (const j of set) { ax += hx[j]; ay += hy[j]; az += hz[j]; }
                const n = set.size;
                const k = 0.55 * amount[i];
                nx.set(i, [hx[i] + (ax / n - hx[i]) * k, hy[i] + (ay / n - hy[i]) * k, hz[i] + (az / n - hz[i]) * k]);
            }
            for (const [i, p] of nx) { hx[i] = p[0]; hy[i] = p[1]; hz[i] = p[2]; }
        }
        for (let i = 0; i < count; i++) { const c = canon[i]; hx[i] = hx[c]; hy[i] = hy[c]; hz[i] = hz[c]; }
    }

    for (let i = 0; i < count; i++) {
        const wgt = hw[i];
        if (wgt <= 0.02) continue;
        let x = hx[i], y = hy[i], z = hz[i];
        const front = smooth(-0.04, 0.04, z);

        // Jaw and cheeks: taper towards the chin for a V-shaped lower face.
        const jaw = smooth(0.05, -0.045, y) * front;
        x *= 1 - 0.13 * jaw * wgt;
        // Pull the jowls back a little so the cheeks sit flatter.
        z -= 0.004 * jaw * bump(Math.abs(x), 0.05, 0.04) * wgt;

        // Nose: narrower nostrils and a finer tip. Kept below the eyes so the lids are untouched.
        const nose = bump(y, 0.026, 0.034) * smooth(0.118, 0.15, z) * bump(x, 0, 0.045);
        x *= 1 - 0.24 * nose * wgt;
        z -= 0.007 * nose * wgt;

        // Brow ridge: less overhang.
        const brow = bump(y, 0.092, 0.022) * smooth(0.115, 0.14, z);
        z -= 0.006 * brow * wgt;

        v.set(x, y, z).multiplyScalar(unit).applyMatrix4(fromHead);
        posAttr.setXYZ(i, v.x, v.y, v.z);
    }
    posAttr.needsUpdate = true;
}

/**
 * Gatewarden's helm: an open-faced forged steel sallet with a brow band,
 * nasal bar, cheek plates and a short crimson crest running front to back.
 */
function buildWardenHelm() {
    const g = new THREE.Group();
    const steelMat = pbr(0x8a94a4, 0.30, 0.92, 0, 0, 'steel');
    const darkSteelMat = pbr(0x4c5462, 0.38, 0.88, 0, 0, 'steel');
    const brassMat = pbr(0xc89a48, 0.26, 0.92, 0, 0, 'gold');
    const crestMat = new THREE.MeshStandardMaterial({ color: 0xa4241c, roughness: 0.78, metalness: 0.02 });

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.120, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56), steelMat);
    cap.scale.set(0.96, 1.02, 1.08);
    cap.position.set(0, 0.104, 0.022);
    g.add(cap);

    // Flared neck guard sweeping down behind the skull
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.128, 24, 12, Math.PI * 0.62, Math.PI * 0.76, Math.PI * 0.42, Math.PI * 0.26), darkSteelMat);
    tail.scale.set(1.0, 1.25, 1.10);
    tail.position.set(0, 0.112, 0.016);
    g.add(tail);

    const browPts = [];
    for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        browPts.push(new THREE.Vector3(Math.sin(a) * 0.117, 0.104, 0.022 + Math.cos(a) * 0.129));
    }
    g.add(buildTaperedCurveMesh(browPts, () => 0.010, brassMat, 32, 10, 0.55, 1.5));

    const nasal = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.092, 0.012), darkSteelMat);
    nasal.position.set(0, 0.062, 0.150);
    nasal.rotation.x = -0.10;
    g.add(nasal);

    for (const side of [-1, 1]) {
        const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.060, 14, 10), darkSteelMat);
        cheek.scale.set(0.22, 1.05, 0.72);
        cheek.position.set(side * 0.104, 0.040, 0.066);
        g.add(cheek);
        const rivet = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), brassMat);
        rivet.position.set(side * 0.114, 0.088, 0.070);
        g.add(rivet);
    }

    // Short horsehair crest, front to back
    const crest = buildTaperedCurveMesh(
        [
            new THREE.Vector3(0, 0.150,  0.128),
            new THREE.Vector3(0, 0.238,  0.086),
            new THREE.Vector3(0, 0.262,  0.012),
            new THREE.Vector3(0, 0.236, -0.070),
            new THREE.Vector3(0, 0.150, -0.118),
        ],
        (t) => 0.020 + 0.012 * Math.sin(t * Math.PI),
        crestMat,
        22,
        10,
        0.32,
        1.9
    );
    g.add(crest);

    return g;
}

/**
 * Builds Lyra Flamebow's sculpted golden Elven V-tiara & delicate pointed Elven ears
 * (matching lyra_portrait.png!).
 */
function buildArcherCircletAndEars() {
    const g = new THREE.Group();
    const goldMat = pbr(0xf7cf52, 0.18, 0.96, 0x382000, 0.14, 'gold');
    const emeraldMat = pbr(0x38ff98, 0.12, 0.26, 0x16cc68, 0.90);
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b595, roughness: 0.50, metalness: 0.02 });

    // Golden V-shaped Elven brow circlet hugging Kachujin's forehead cleanly
    const pts = [];
    for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const front = Math.max(0, Math.cos(a));
        const vDip = -0.016 * Math.pow(front, 3);
        pts.push(new THREE.Vector3(Math.sin(a) * 0.088, 0.142 + vDip, 0.028 + Math.cos(a) * 0.098));
    }
    const circlet = buildTaperedCurveMesh(
        pts,
        (t) => {
            const front = Math.max(0, Math.cos(t * Math.PI * 2));
            return 0.0055 + front * 0.0045;
        },
        goldMat,
        36,
        10,
        0.55,
        1.45
    );
    const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.012, 14, 10), emeraldMat);
    jewel.scale.set(0.8, 1.3, 0.55);
    jewel.position.set(0, 0.128, 0.128);
    g.add(circlet, jewel);

    // Subtle gracefully pointed Elven ear tips
    for (const side of [-1, 1]) {
        const earPts = [
            new THREE.Vector3(side * 0.072, 0.086, 0.016),
            new THREE.Vector3(side * 0.098, 0.096, 0.002),
            new THREE.Vector3(side * 0.126, 0.112, -0.018),
        ];
        const ear = buildTaperedCurveMesh(earPts, (t) => 0.014 * (1 - t * 0.78), skinMat, 10, 10, 0.65, 1.15);
        g.add(ear);
    }

    return g;
}

/**
 * Builds Tirza's delicate golden-ruby warrior brow circlet.
 */
function buildBladeCirclet() {
    const g = new THREE.Group();
    const goldMat = pbr(0xf5c84c, 0.18, 0.95, 0x382000, 0.14, 'gold');
    const rubyMat = pbr(0xff2434, 0.12, 0.28, 0xd41424, 0.90);

    const pts = [];
    for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const front = Math.max(0, Math.cos(a));
        pts.push(new THREE.Vector3(Math.sin(a) * 0.092, 0.126 - 0.012 * Math.pow(front, 3), 0.022 + Math.cos(a) * 0.098));
    }
    const band = buildTaperedCurveMesh(pts, () => 0.0065, goldMat, 32, 10, 0.55, 1.45);
    const ruby = new THREE.Mesh(new THREE.SphereGeometry(0.013, 14, 10), rubyMat);
    ruby.scale.set(0.85, 1.25, 0.55);
    ruby.position.set(0, 0.116, 0.122);
    g.add(band, ruby);
    return g;
}

// Where Jael's quiver and scabbard hang, in gear units from the bone (spine2, hips) and radians.
const JAEL_QUIVER = { at: [0.09, -0.03, -0.10], turn: [0.06, 0, -0.42], size: 0.76 };   // close against her back, clear of the hood
const JAEL_SCABBARD = { at: [0.215, -0.02, 0.02], turn: [Math.PI + 0.68, 0.0, -0.14] };

/**
 * Attaches bespoke sculpted 3D gear to a fighter's skeleton based on `gearPreset`.
 * Returns `{ bowFlameGroup, backShield, armShield, bowRig, swordRig, ... }` plus palm/finger grip bones
 * so every hero sword, battleaxe, and archer bow locks DEAD-CENTER inside closed palms!
 * `size` is the fighter's scale over the gear's own, for gear that lives in world units (a whip, a chain).
 */
export function attachCharacterGear(modelRoot, gearPreset, accentHex = 0xd8b050, size = 1) {
    const result = {
        bowFlameGroup: null,
        backShield: null,
        armShield: null,
        heroBow: null,
        bowRig: null,
        swordRig: null,
        heroSword: null,
        hipScabbardSword: null,
        cloak: null,
        leftHandBone: null,
        rightHandBone: null,
        leftFingerBone: null,
        rightFingerBone: null,
        leftForearmBone: null,
        spine2Bone: null,
        extraMaterials: null,    // gear materials that should take the fighter's glow
        gearTick: null,          // (dt, fighter) => void: gear that moves by itself, called every frame
        drape: null,             // a cloak of cloth (drape.js)
    };
    if (!gearPreset) return result;

    const { bones, s } = findBones(modelRoot);
    const head = bones.get('head');
    const hips = bones.get('hips');
    const lUpLeg = bones.get('leftupleg');
    const rUpLeg = bones.get('rightupleg');
    const lFoot = bones.get('leftfoot');
    const rFoot = bones.get('rightfoot');
    const spine2 = bones.get('spine2') || bones.get('spine1');
    const rHand = bones.get('righthand');
    const lHand = bones.get('lefthand');
    const lForearm = bones.get('leftforearm') || lHand;
    const rForearm = bones.get('rightforearm') || rHand;
    const lFinger = bones.get('lefthandmiddle1') || bones.get('lefthandindex1') || null;
    const rFinger = bones.get('righthandmiddle1') || bones.get('righthandindex1') || null;

    result.leftHandBone = lHand || null;
    result.rightHandBone = rHand || null;
    result.leftFingerBone = lFinger;
    result.rightFingerBone = rFinger;
    result.leftForearmBone = lForearm || null;
    result.spine2Bone = spine2 || null;

    const mount = (bone, group, offset = [0, 0, 0], rot = [0, 0, 0]) => {
        if (!bone) return;
        group.scale.setScalar(s);
        group.position.set(offset[0] * s, offset[1] * s, offset[2] * s);
        group.rotation.set(rot[0], rot[1], rot[2]);
        group.traverse((c) => {
            if (c.isMesh) {
                c.castShadow = true;
                c.receiveShadow = true;
            }
        });
        bone.add(group);
    };

    // Gear that must stand upright whatever way this rig's bones happen to be rolled:
    // the group keeps the model's own axes (+Y up, +Z out of the chest) and `offset` is
    // measured in them from the bone, in gear units (1 = hip height).
    const mountUpright = (bone, group, offset = [0, 0, 0]) => {
        if (!bone) return;
        modelRoot.updateMatrixWorld(true);
        const rel = bone.getWorldQuaternion(new THREE.Quaternion()).invert()
            .multiply(modelRoot.getWorldQuaternion(new THREE.Quaternion()));
        group.quaternion.copy(rel);
        group.userData.restQ = rel.clone();
        group.scale.setScalar(s);
        group.position.set(offset[0], offset[1], offset[2]).multiplyScalar(s).applyQuaternion(rel);
        shadowAll(group);
        bone.add(group);
    };

    // --- PLAYABLE HERO SHIELDS (Tailored snug back clearance + forward block shield!) ---
    if (gearPreset === 'hero_vanguard' || gearPreset === 'hero_warrior' || gearPreset === 'hero_blade' || gearPreset === 'hero_dawnblade' || gearPreset === 'hero_axe' || gearPreset === 'hero_archer') {
        const backZ = gearPreset === 'hero_vanguard' ? -0.262 : gearPreset === 'hero_warrior' ? -0.112 : gearPreset === 'hero_dawnblade' ? -0.104 : gearPreset === 'hero_axe' ? -0.172 : -0.162;
        const backLean = gearPreset === 'hero_warrior' ? 0.30 : gearPreset === 'hero_dawnblade' ? 0.22 : 0.05;
        const backShield = buildHeroShieldMesh(gearPreset);
        // Kael's bare back hollows under the fur mantle: his shield leans in at the bottom to lie along it.
        // Tirza wears no cape over hers, so it lies along her back the same way.
        mount(spine2, backShield, [0.0, -0.14, backZ], [backLean, Math.PI, -0.14]);
        backShield.scale.multiplyScalar(0.58);
        result.backShield = backShield;

        const armShield = buildHeroShieldMesh(gearPreset);
        mount(spine2, armShield, [0.16, -0.02, 0.39], [-0.06, 0.10, 0.04]);
        armShield.scale.multiplyScalar(0.76);
        armShield.visible = false;
        result.armShield = armShield;
    }
    // Jael carries nothing on her back but her quiver: a small buckler comes up only while she blocks.
    if (gearPreset === 'hero_shadowbow') {
        const buckler = buildHeroShieldMesh(gearPreset);
        mount(spine2, buckler, [0.16, -0.02, 0.39], [-0.06, 0.10, 0.04]);
        buckler.scale.multiplyScalar(0.60);
        buckler.visible = false;
        result.armShield = buckler;
    }

    // =========================================================================
    // HERO 1: KAEL — bronze-age warrior (Kael_Meshy.glb)
    // Helm, fur mantle, harness and kilt are part of the model; only his weapons are added here.
    // =========================================================================
    if (gearPreset === 'hero_warrior') {
        // Two-hand greatsword, held through both palms
        const swordRig = buildAlignedSwordRig('hero_vanguard');
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // Hip scabbard and the sheathed hilt, hung outside the kilt on his left
        const kwGoldMat = pbr(0xeab848, 0.20, 0.94, 0x281400, 0.12, 'gold');
        const kwLeatherMat = pbr(0x3a1e12, 0.72, 0.16, 0, 0, 'wood');
        const kwGemMat = pbr(0x3aa2ff, 0.12, 0.30, 0x1668e0, 0.90);
        const kwHang = [0.262, 0.01, 0.02];
        const kwTurn = [Math.PI + 0.66, 0.0, -0.16];
        mount(hips, buildTaperedScabbard(kwLeatherMat, kwGoldMat, 0.058, 0.56), kwHang, kwTurn);

        const kwSheathedHilt = buildSheathedHilt(kwLeatherMat, kwGoldMat, kwGemMat, 0.27, 0.22);
        kwSheathedHilt.visible = false;
        mount(hips, kwSheathedHilt, kwHang, kwTurn);
        result.hipScabbardSword = kwSheathedHilt;
    }

    // =========================================================================
    // HERO 1 (earlier look, kept for the Brute model): KAEL — Handsome Refined Heroic Champion
    // =========================================================================
    if (gearPreset === 'hero_vanguard') {
        // 1. Hide unflattering raw Brute submeshes (walrus moustache, hoop earrings, crude top-knot, bloody baked axe!)
        modelRoot.traverse((obj) => {
            const n = (obj.name || '').toLowerCase();
            if (
                n.includes('moustache') ||
                n.includes('earring') ||
                n.includes('battleaxe') ||
                n === 'malebrutea_hair'
            ) {
                obj.visible = false;
            }
        });

        // 2. Sculpt leaner, nobler athletic hero proportions & refined handsome jawline!
        if (hips) hips.scale.set(0.92, 1.0, 0.92);     // sleeker athletic waist/pelvis
        if (spine2) spine2.scale.set(1.04, 1.0, 0.95); // heroic broad chest, flatter barrel depth
        if (head) head.scale.set(0.92, 1.02, 0.95);    // a slightly finer head on the big frame
        sculptYoungFace(modelRoot, head, s);

        // 3. Long, dark, centre-parted hair
        mount(head, buildVanguardLongHair(), [0, 0, 0]);

        // 4. Knight's harness: mail under full plate, with a sword belt and fauld (see knightArmor.js)
        result.extraMaterials = forgeKnightHarness(modelRoot, { pbr, tube: buildTaperedCurveMesh });

        // 5. Crimson cloak with a gold hem, hung clear of the backplate
        mount(spine2, buildDrapedCloak(0.46, 0.72, 0.96, 0x6c181e, 0xe4ad42, -0.222), [0, 0.11, 0]);

        // 6. Live Two-Hand Palm-Aligned Royal Damascus Hero Greatsword (locks straight through BOTH palms!)
        const swordRig = buildAlignedSwordRig('hero_vanguard');
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // 7. Matching dark-leather and gold hip scabbard and sheathed hilt, hung outside the fauld
        const axGoldMat = pbr(0xeab848, 0.20, 0.94, 0x281400, 0.12, 'gold');
        const axLeatherMat = pbr(0x3a1e12, 0.72, 0.16, 0, 0, 'wood');
        const axGemMat = pbr(0x3aa2ff, 0.12, 0.30, 0x1668e0, 0.90);
        const axScabbard = buildTaperedScabbard(axLeatherMat, axGoldMat, 0.058, 0.56);
        mount(hips, axScabbard, [0.250, 0.01, 0.02], [Math.PI + 0.66, 0.0, -0.16]);

        const axSheathedHilt = buildSheathedHilt(axLeatherMat, axGoldMat, axGemMat, 0.27, 0.22);
        axSheathedHilt.visible = false;
        mount(hips, axSheathedHilt, [0.250, 0.01, 0.02], [Math.PI + 0.66, 0.0, -0.16]);
        result.hipScabbardSword = axSheathedHilt;
    }

    // =========================================================================
    // HERO 2 (generated look, not in use): TIRZA — night-watch blade (Tirza_Meshy.glb)
    // Scale corselet, tunic, sash and greaves are part of the model; only her weapons are added here.
    // To try it: in stages.js give Tirza this model and gearPreset 'hero_dawnblade'.
    // =========================================================================
    if (gearPreset === 'hero_dawnblade') {
        // Two-hand broadsword, held through both palms
        const swordRig = buildAlignedSwordRig('hero_blade');
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // Hip scabbard and the sheathed hilt, hung outside the tunic skirt on her left
        const tzGoldMat = pbr(0xf5c84c, 0.18, 0.95, 0x382000, 0.15, 'gold');
        const tzRubyMat = pbr(0xff1e32, 0.12, 0.28, 0xd41424, 0.95);
        const tzLeatherMat = pbr(0x4a1618, 0.70, 0.18, 0, 0, 'wood');
        const tzHang = [0.236, -0.01, 0.02];
        const tzTurn = [Math.PI + 0.68, 0.0, -0.14];
        mount(hips, buildTaperedScabbard(tzLeatherMat, tzGoldMat, 0.054, 0.54), tzHang, tzTurn);

        const tzSheathedHilt = buildSheathedHilt(tzLeatherMat, tzGoldMat, tzRubyMat, 0.23, 0.19);
        tzSheathedHilt.visible = false;
        mount(hips, tzSheathedHilt, tzHang, tzTurn);
        result.hipScabbardSword = tzSheathedHilt;
    }

    // =========================================================================
    // HERO 2: TIRZA — Refined Crimson-Gold Dragon Knight
    // =========================================================================
    if (gearPreset === 'hero_blade') {
        // Athletic warrior leg silhouette: fuller thighs and calves, the feet brought most of the way back.
        // Shaped in the skin rather than by scaling the leg bones, which would stretch her shins
        // whenever her knees bend (see reshapeSkin).
        reshapeSkin(modelRoot, [
            [lUpLeg, [1.26, 1.0, 1.26]], [rUpLeg, [1.26, 1.0, 1.26]],
            [lFoot, [0.86, 1.0, 0.86]], [rFoot, [0.86, 1.0, 0.86]],
        ]);

        // Delicate golden-ruby warrior brow circlet
        mount(head, buildBladeCirclet(), [0, 0, 0]);

        // Smooth curved royal crimson-gold short warrior half-cape
        mount(spine2, buildDrapedCloak(0.38, 0.58, 0.78, 0x8a1420, 0xf5c84c, -0.138), [0, 0.10, 0]);

        const goldMat = pbr(0xf5c84c, 0.18, 0.95, 0x382000, 0.15, 'gold');
        const rubyMat = pbr(0xff1e32, 0.12, 0.28, 0xd41424, 0.95);
        const leatherMat = pbr(0x4a1618, 0.70, 0.18, 0, 0, 'wood');

        // 1. Live Two-Hand Palm-Aligned Dragonfire Broadsword
        const swordRig = buildAlignedSwordRig('hero_blade');
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // 2. Permanent Sleek Tapered Crimson-Leather & Runic-Gold Hip Scabbard
        const scabbardGroup = buildTaperedScabbard(leatherMat, goldMat, 0.054, 0.54);
        mount(hips, scabbardGroup, [0.136, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);

        // 3. Matching Sheathed Sword Hilt sitting flush in scabbard throat while posing
        const sheathedHilt = buildSheathedHilt(leatherMat, goldMat, rubyMat, 0.23, 0.19);
        sheathedHilt.visible = false;
        mount(hips, sheathedHilt, [0.136, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);
        result.hipScabbardSword = sheathedHilt;
    }

    // =========================================================================
    // HERO 3: BORAN — Plate-armoured gate warden
    // =========================================================================
    if (gearPreset === 'hero_axe') {
        // CRITICAL FIX: Hide Paladin_WProp_J_Nordstrom's 3 baked-in clipping props!
        // (In this Mixamo export the mesh names are shifted: Paladin_J_Nordstrom = baked sword [225v],
        //  Paladin_J_Nordstrom_Helmet = baked shield [85v], Paladin_J_Nordstrom_Shield = baked visor [932v],
        //  while Paladin_J_Nordstrom_Sword [8593v] IS the full body & face!)
        modelRoot.traverse((obj) => {
            if (!obj.isMesh) return;
            const n = (obj.name || '').toLowerCase();
            if (
                n === 'paladin_j_nordstrom' ||
                n === 'paladin_j_nordstrom_helmet' ||
                n === 'paladin_j_nordstrom_shield'
            ) {
                obj.visible = false;
            }
        });

        // Open-faced steel sallet with a crimson crest
        mount(head, buildWardenHelm(), [0, 0, 0]);

        // Short crimson mantle over the back plate
        mount(spine2, buildDrapedCloak(0.42, 0.64, 0.84, 0x6e1a16, 0xc89a48, -0.148), [0, 0.11, 0]);

        // Live Two-Hand Palm-Aligned Damascus & Runic-Gold Twin Battleaxe!
        const axeRig = buildAlignedAxeRig();
        result.swordRig = axeRig;
        result.heroSword = axeRig.group;
    }

    // =========================================================================
    // HERO 4: LYRA FLAMEBOW — Refined Emerald Woodland Elven Archer
    // =========================================================================
    if (gearPreset === 'hero_archer') {
        // Sculpted golden Elven V-tiara & delicate pointed ears (matching lyra_portrait.png!)
        mount(head, buildArcherCircletAndEars(), [0, 0, 0]);

        // Smooth contoured draped woodland emerald ranger cloak with antique gold border (replaces flat board!)
        mount(spine2, buildDrapedCloak(0.42, 0.68, 0.98, 0x135432, 0xf4cf58, -0.148), [0, 0.11, 0]);

        // Tooled Leather Back Quiver bristling with 5 Feathered Emerald-Gold Arrows!
        const quiver = new THREE.Group();
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.058, 0.56, 18), pbr(0x4c2b16, 0.74, 0.14, 0, 0, 'wood'));
        const trimTop = new THREE.Mesh(new THREE.TorusGeometry(0.083, 0.014, 10, 24), pbr(0xf5c84c, 0.20, 0.94, 0, 0, 'gold'));
        trimTop.rotation.x = Math.PI / 2;
        trimTop.position.y = 0.26;
        const trimMid = new THREE.Mesh(new THREE.TorusGeometry(0.070, 0.008, 8, 20), pbr(0xf5c84c, 0.20, 0.94, 0, 0, 'gold'));
        trimMid.rotation.x = Math.PI / 2;
        trimMid.position.y = 0.02;
        quiver.add(tube, trimTop, trimMid);

        const fletchShape = new THREE.Shape();
        fletchShape.moveTo(0, 0);
        fletchShape.quadraticCurveTo(0.032, 0.04, 0.026, 0.10);
        fletchShape.lineTo(0, 0.11);
        fletchShape.closePath();
        const vaneGeo = new THREE.ShapeGeometry(fletchShape, 8);
        const fletchMat = new THREE.MeshStandardMaterial({ color: 0x38e88c, emissive: 0x0d5c32, emissiveIntensity: 0.35, side: THREE.DoubleSide });
        // The arrows are a group of their own: the fighter hides it when the quiver is spent.
        const quiverArrows = new THREE.Group();
        for (let a = 0; a < 5; a++) {
            const ang = (a / 5) * Math.PI * 2;
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 8), pbr(0xdec496, 0.62, 0.1));
            shaft.position.set(Math.cos(ang) * 0.034, 0.33, Math.sin(ang) * 0.034);
            quiverArrows.add(shaft);
            for (let v = 0; v < 3; v++) {
                const vane = new THREE.Mesh(vaneGeo, fletchMat);
                vane.position.set(Math.cos(ang) * 0.034, 0.40, Math.sin(ang) * 0.034);
                vane.rotation.y = ang + (v * Math.PI * 2) / 3;
                quiverArrows.add(vane);
            }
        }
        quiver.add(quiverArrows);
        result.quiverArrows = quiverArrows;
        mount(spine2, quiver, [0.16, 0.08, -0.22], [0.12, 0, -0.34]);

        // Live Two-Hand Palm-Aligned Sculpted Elven Recurve Longbow + Dynamic V-String + 3-Vane Arrow!
        const bowRig = buildAlignedBowRig('hero_archer');
        result.bowRig = bowRig;
        result.heroBow = bowRig.group;

        // Live Two-Hand Palm-Aligned Elven Ranger Longsword (drawn automatically in close-range combat!)
        const swordRig = buildAlignedSwordRig('hero_archer');
        swordRig.group.visible = false;
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // Sleek tapered Emerald-Leather & Gold Scabbard snug on left hip
        const goldTipMat = pbr(0xf7cf52, 0.18, 0.95, 0x382000, 0.15, 'gold');
        const emeraldLeatherMat = pbr(0x144c30, 0.70, 0.20, 0, 0, 'wood');
        const emeraldGemMat = pbr(0x38ff98, 0.12, 0.28, 0x18e070, 0.95);
        const lyraScabbard = buildTaperedScabbard(emeraldLeatherMat, goldTipMat, 0.048, 0.48);
        mount(hips, lyraScabbard, [0.152, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);

        const lyraSheathedHilt = buildSheathedHilt(pbr(0x284230, 0.74, 0.14, 0, 0, 'wood'), goldTipMat, emeraldGemMat, 0.20, 0.18);
        mount(hips, lyraSheathedHilt, [0.152, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);
        result.hipScabbardSword = lyraSheathedHilt;
    }

    // =========================================================================
    // HERO 5: JAEL — warden of the Thornwood (Jael_Meshy.glb)
    // Hood, cloak-coat, corset, belt pouches and boots are part of the model; only her weapons are added here.
    // =========================================================================
    if (gearPreset === 'hero_shadowbow') {
        const jBronze = pbr(0x8a744a, 0.40, 0.84, 0x000000, 0, 'gold');
        const jLeather = pbr(0x2a1c12, 0.78, 0.10, 0, 0, 'wood');

        // Plain dark leather back quiver, bronze-banded, with moss-fletched arrows
        const quiver = new THREE.Group();
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.054, 0.56, 18), jLeather);
        const bandTop = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.011, 10, 24), jBronze);
        bandTop.rotation.x = Math.PI / 2;
        bandTop.position.y = 0.26;
        const bandLow = new THREE.Mesh(new THREE.TorusGeometry(0.060, 0.008, 8, 20), jBronze);
        bandLow.rotation.x = Math.PI / 2;
        bandLow.position.y = -0.14;
        quiver.add(tube, bandTop, bandLow);

        const jVaneShape = new THREE.Shape();
        jVaneShape.moveTo(0, 0);
        jVaneShape.quadraticCurveTo(0.030, 0.04, 0.024, 0.10);
        jVaneShape.lineTo(0, 0.11);
        jVaneShape.closePath();
        const jVaneGeo = new THREE.ShapeGeometry(jVaneShape, 8);
        const jVaneMat = new THREE.MeshStandardMaterial({ color: 0x9ad85a, emissive: 0x2c5a12, emissiveIntensity: 0.25, roughness: 0.7, side: THREE.DoubleSide });
        // The arrows are a group of their own: the fighter hides it when the quiver is spent.
        const quiverArrows = new THREE.Group();
        for (let a = 0; a < 6; a++) {
            const ang = (a / 6) * Math.PI * 2;
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.34, 8), pbr(0x3a2c1e, 0.70, 0.08));
            shaft.position.set(Math.cos(ang) * 0.032, 0.33, Math.sin(ang) * 0.032);
            quiverArrows.add(shaft);
            for (let v = 0; v < 3; v++) {
                const vane = new THREE.Mesh(jVaneGeo, jVaneMat);
                vane.position.set(Math.cos(ang) * 0.032, 0.40, Math.sin(ang) * 0.032);
                vane.rotation.y = ang + (v * Math.PI * 2) / 3;
                quiverArrows.add(vane);
            }
        }
        quiver.add(quiverArrows);
        result.quiverArrows = quiverArrows;
        mount(spine2, quiver, JAEL_QUIVER.at, JAEL_QUIVER.turn);
        quiver.scale.multiplyScalar(JAEL_QUIVER.size);

        // Recurve bow, held and drawn through both hands
        const bowRig = buildAlignedBowRig('hero_shadowbow');
        result.bowRig = bowRig;
        result.heroBow = bowRig.group;

        // Short blade for close work, drawn by itself when the Horde closes in
        const swordRig = buildAlignedSwordRig('hero_shadowbow');
        swordRig.group.visible = false;
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // Scabbard and sheathed hilt on her left hip, hung outside the belt pouches
        mount(hips, buildTaperedScabbard(jLeather, jBronze, 0.044, 0.40), JAEL_SCABBARD.at, JAEL_SCABBARD.turn);
        const jSheathedHilt = buildSheathedHilt(jLeather, jBronze, pbr(0x9ad85a, 0.20, 0.30, 0x3c7a1c, 0.55), 0.18, 0.16);
        mount(hips, jSheathedHilt, JAEL_SCABBARD.at, JAEL_SCABBARD.turn);
        result.hipScabbardSword = jSheathedHilt;
    }

    // --- MACE RAIDER (Color-Tiered Helmet Plume + Smooth Spiked War Mace) ---
    if (gearPreset === 'enemy_mace') {
        const plume = new THREE.Group();
        const crest = buildTaperedCurveMesh(
            [
                new THREE.Vector3(0, 0.00,  0.02),
                new THREE.Vector3(0, 0.14, -0.04),
                new THREE.Vector3(0, 0.18, -0.14),
                new THREE.Vector3(0, 0.09, -0.22),
            ],
            (t) => 0.046 * (1 - t * 0.65),
            pbr(accentHex, 0.64, 0.12),
            16,
            10
        );
        plume.add(crest);
        mount(head, plume, [0, 0.17, 0]);

        const mace = new THREE.Group();
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.022, 0.72, 14), pbr(0x423020, 0.82, 0.1, 0, 0, 'wood'));
        handle.position.y = 0.24;
        const headBall = new THREE.Mesh(new THREE.SphereGeometry(0.098, 16, 14), pbr(0x626c7c, 0.28, 0.90, 0, 0, 'steel'));
        headBall.position.y = 0.60;
        mace.add(handle, headBall);
        // Smooth radial steel flanges around mace head
        for (let f = 0; f < 6; f++) {
            const flange = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.085, 10), pbr(0x8894a8, 0.24, 0.92, 0, 0, 'steel'));
            const ang = (f / 6) * Math.PI * 2;
            flange.position.set(Math.cos(ang) * 0.095, 0.60, Math.sin(ang) * 0.095);
            flange.rotation.z = -Math.PI / 2;
            flange.rotation.y = -ang;
            mace.add(flange);
        }
        mount(rHand, mace, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- CLUB BRIGAND (Iron-Banded Heavy War Club) ---
    if (gearPreset === 'enemy_club') {
        const club = new THREE.Group();
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.022, 0.82, 16), pbr(0x5a3e24, 0.84, 0.08, 0, 0, 'wood'));
        shaft.position.y = 0.30;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.054, 0.12, 16), pbr(0x545b68, 0.34, 0.86, 0, 0, 'steel'));
        band.position.y = 0.56;
        const topDome = new THREE.Mesh(new THREE.SphereGeometry(0.052, 14, 10), pbr(0x545b68, 0.34, 0.86, 0, 0, 'steel'));
        topDome.position.y = 0.71;
        club.add(shaft, band, topDome);
        mount(rHand, club, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- TORCHBEARER (a wooden brand, pitch and rag alight in an iron cage) ---
    if (gearPreset === 'enemy_torch') {
        const brand = new THREE.Group();
        const iron = pbr(0x3c3632, 0.42, 0.88, 0, 0, 'steel');
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.021, 0.74, 14), pbr(0x4c331e, 0.84, 0.06, 0, 0, 'wood'));
        shaft.position.y = 0.24;
        const coal = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), glowMat(0xff7a1e, 2.2));
        coal.scale.y = 1.35;
        coal.position.y = 0.68;
        brand.add(shaft, coal);
        for (const y of [0.60, 0.755]) {
            const hoop = new THREE.Mesh(new THREE.TorusGeometry(y > 0.7 ? 0.074 : 0.056, 0.0085, 8, 20), iron);
            hoop.rotation.x = Math.PI / 2;
            hoop.position.y = y;
            brand.add(hoop);
        }
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2;
            const c = Math.cos(a);
            const z = Math.sin(a);
            brand.add(buildTaperedCurveMesh([
                new THREE.Vector3(c * 0.028, 0.555, z * 0.028),
                new THREE.Vector3(c * 0.060, 0.62, z * 0.060),
                new THREE.Vector3(c * 0.074, 0.755, z * 0.074),
                new THREE.Vector3(c * 0.092, 0.845, z * 0.092),
            ], (t) => 0.0085 * (1 - t * 0.6), iron, 10, 6));
        }
        const palette = firePalette(0xff6a1c, 0xffe9a0);
        for (const [w, h, k] of [[0.36, 0.62, 1.7], [0.22, 0.4, 2.1]]) {
            const f = makeFlame({ palette, width: w, height: h, intensity: k, speed: 1.5 });
            f.position.y = 0.63;
            brand.add(f);
        }
        mount(rHand, brand, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- SCIMITAR SKIRMISHER (Damascus Curved Scimitar) ---
    if (gearPreset === 'enemy_scimitar') {
        const blade = new THREE.Group();
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.018, 0.22, 14), pbr(0x3a2418, 0.78, 0.1, 0, 0, 'wood'));
        const guard = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.013, 10, 20, Math.PI), pbr(0xe4b848, 0.20, 0.94, 0, 0, 'gold'));
        guard.position.y = 0.11;
        const steel = buildTaperedSwordBlade(0.072, 0.78, pbr(0xe2edf8, 0.14, 0.96, 0, 0, 'steel'), 0.11);
        steel.position.y = 0.12;
        blade.add(grip, guard, steel);
        mount(rHand, blade, [0.01, 0.08, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- GREATAXE ENFORCER (Colossal Forged Damascus Executioner Battle-Axe) ---
    if (gearPreset === 'enemy_greataxe') {
        const cleaver = new THREE.Group();
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.030, 1.08, 16), pbr(0x3a2518, 0.78, 0.10, 0, 0, 'wood'));
        haft.position.y = 0.35;
        const headCrescent = buildCrescentAxeHead(0.32, 0.54, pbr(0xa8b4c4, 0.20, 0.95, 0, 0, 'steel'), pbr(0x525864, 0.30, 0.88, 0, 0, 'steel'));
        headCrescent.position.y = 0.78;
        cleaver.add(haft, headCrescent);
        mount(rHand, cleaver, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- HORDE CAPTAIN (Draped Cape + Damascus & Gold Rune Greatsword + Swept Plume) ---
    if (gearPreset === 'enemy_captain') {
        const plume = new THREE.Group();
        const crest = buildTaperedCurveMesh(
            [
                new THREE.Vector3(0, 0.00,  0.02),
                new THREE.Vector3(0, 0.18, -0.04),
                new THREE.Vector3(0, 0.24, -0.16),
                new THREE.Vector3(0, 0.14, -0.26),
            ],
            (t) => 0.056 * (1 - t * 0.68),
            pbr(accentHex, 0.58, 0.15),
            18,
            10
        );
        plume.add(crest);
        mount(head, plume, [0, 0.17, 0]);

        mount(spine2, buildDrapedCloak(0.50, 0.76, 1.05, accentHex, 0xf0c248, -0.17), [0, 0.14, 0]);

        const sword = new THREE.Group();
        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.023, 0.28, 14), pbr(0x2e221a, 0.76, 0.2, 0, 0, 'wood'));
        const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.038, 16, 12), pbr(0xf5c84c, 0.18, 0.95, 0, 0, 'gold'));
        pommel.position.y = -0.15;
        const guard = buildSculptedCrossguard(0.34, pbr(0xf0c248, 0.18, 0.94, 0, 0, 'gold'), pbr(accentHex, 0.18, 0.35));
        guard.position.y = 0.15;
        const blade = buildTaperedSwordBlade(0.115, 1.12, pbr(0xe4effa, 0.14, 0.97, 0, 0, 'steel'), 0);
        blade.position.y = 0.16;
        sword.add(hilt, pommel, guard, blade);
        mount(rHand, sword, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- SKELETON WARRIOR (Sculpted Rusted Bone Sabre + Battered Round Buckler) ---
    if (gearPreset === 'enemy_skeleton') {
        const blade = new THREE.Group();
        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.20, 12), pbr(0x3a2e26, 0.84, 0.1, 0, 0, 'wood'));
        const steel = buildTaperedSwordBlade(0.072, 0.74, pbr(0xa8968a, 0.38, 0.86, 0, 0, 'steel'), 0.07);
        steel.position.y = 0.10;
        blade.add(hilt, steel);
        mount(rHand, blade, [0.01, 0.08, 0.02], [Math.PI / 2, 0, 0]);

        const shield = new THREE.Group();
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.036, 24), pbr(0x524844, 0.58, 0.70, 0, 0, 'steel'));
        disc.rotation.z = Math.PI / 2;
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.016, 10, 24), pbr(0x6e6460, 0.44, 0.80, 0, 0, 'steel'));
        rim.rotation.y = Math.PI / 2;
        shield.add(disc, rim);
        mount(lForearm, shield, [-0.05, 0.12, 0.06]);
    }

    // =========================================================================
    // STAGE BOSSES. Each carries a two-hand weapon rig that fighter.js keeps
    // locked through both palms every frame, exactly as it does for the heroes.
    // `grip` is the model's own hand spacing on a haft, in rig units.
    // =========================================================================

    // --- THE WARLORDS: strong men on one body, each with his own skin, harness and weapon (warlords.js) ---
    // Hadrak has a body of his own (Hadrak_Meshy.glb), dressed by the same hands.
    if (gearPreset.startsWith('warlord_') || gearPreset === 'boss_ravager') {
        Object.assign(result, dressWarlord(modelRoot, gearPreset, { pbr, tube: buildTaperedCurveMesh, glow: glowMat, shadow: shadowAll, reshape: reshapeSkin }, { size }));
    }

    // --- MALCHOR THE BURNER: charred war axe, its head still alight ---
    if (gearPreset === 'boss_burner') {
        result.swordRig = buildBossAxeRig({
            grip: 0.52, size: 1.12, bladeHex: 0x4a3c36, bladeEmissive: 0x8a2400, emissiveK: 0.55,
            glowHex: 0xff7a1c, haftHex: 0x1c1410, ironHex: 0x2a2624, burning: true, lightK: 16,
        });
    }

    // --- THE TWIN REAVERS: matched axes of cold blue steel ---
    if (gearPreset === 'boss_reaver') {
        result.swordRig = buildBossAxeRig({
            grip: 0.52, size: 1.0, bladeHex: 0xb4c8e4, glowHex: 0x6ab8ff, haftHex: 0x2a2018, ironHex: 0x46506a,
        });
    }

    // --- CAPTAINS OF THE HORDE (Zereth, Kashar): crested helm, hanging cloak, rune greatsword ---
    if (gearPreset === 'boss_captain') {
        const goldMat = pbr(0xf0c248, 0.2, 0.94, 0, 0, 'gold');
        mountUpright(head, buildHelmCrest(accentHex, goldMat, 0.28, 0.12), [0, 0.168, -0.01]);

        const cloak = buildDrapedCloak(0.50, 0.80, 1.08, accentHex, 0xf0c248, -0.15);
        mountUpright(spine2, cloak, [0, 0.15, 0]);
        result.cloak = cloak;

        result.swordRig = buildBossSwordRig({
            grip: 0.30, bladeLen: 1.32, bladeW: 0.13, bladeHex: 0xe4effa, guardHex: 0xf0c248,
            gemHex: accentHex, glowHex: accentHex,
        });
    }

    // --- THE GRAVE KING: crown of grave-iron wreathed in soulfire, tattered pall, verdigris axe ---
    if (gearPreset === 'boss_grave_king') {
        const soul = 0x38ffb4;
        const graveIron = pbr(0x39463f, 0.5, 0.82, 0x0a3a2c, 0.5, 'steel');
        const crown = buildSpikedCrown(0.105, graveIron, glowMat(soul, 1.8), 9, 0.16);
        const palette = firePalette(soul, 0xe0fff2);
        for (let i = 0; i < 3; i++) {
            const a = (i / 3) * Math.PI * 2 + 0.5;
            const f = makeFlame({ palette, width: 0.2, height: 0.36, intensity: 1.7, speed: 1.2 });
            f.position.set(Math.sin(a) * 0.07, 0.04, Math.cos(a) * 0.07);
            crown.add(f);
        }
        mountUpright(head, crown, [0, 0.03, 0.0]);

        const pall = buildDrapedCloak(0.52, 0.86, 1.15, 0x1c2a2a, 0x2c6a58, -0.15);
        mountUpright(spine2, pall, [0, 0.13, 0]);
        result.cloak = pall;

        result.swordRig = buildBossAxeRig({
            grip: 0.27, size: 1.05, bladeHex: 0x7fb8a8, bladeEmissive: 0x0c5a44, emissiveK: 0.5,
            glowHex: soul, haftHex: 0x8a8272, ironHex: 0x3a4a44, lightK: 12,
        });
    }

    // --- THE WARLORD: blackened spiked crown, ash-grey war cloak, serrated black greatsword with a molten core ---
    if (gearPreset === 'boss_warlord') {
        const ironMat = pbr(0x1e1c22, 0.34, 0.92, 0x2a0600, 0.25, 'steel');
        const crown = buildSpikedCrown(0.128, ironMat, glowMat(0xff4a12, 1.8), 9, 0.17);
        mountUpright(head, crown, [0, 0.13, 0.02]);

        const cloak = buildDrapedCloak(0.62, 0.96, 1.26, 0x2a2628, 0x6e2218, -0.19);
        mountUpright(spine2, cloak, [0, 0.16, 0]);
        result.cloak = cloak;

        result.swordRig = buildBossSwordRig({
            grip: 0.44, bladeLen: 1.5, bladeW: 0.19, bladeHex: 0x2c262e, bladeEmissive: 0x7a1c00, emissiveK: 0.8,
            guardHex: 0x1e1c22, glowHex: 0xff5a1c, serrated: true, lightK: 14,
        });
    }

    // --- ENEMY FLAME ARCHER (Live Two-Hand Palm-Aligned Sculpted Crimson War-Bow + 3-Vane Blazing Arrow!) ---
    if (gearPreset === 'enemy_flame_archer') {
        const bowRig = buildAlignedBowRig('enemy_flame_archer');
        result.bowRig = bowRig;
        result.bowFlameGroup = bowRig.flameGroup;
    }

    // --- AXE MARAUDER & BONE AXE-THROWER (Sculpted Crescent Throwing Battle-Axe!) ---
    if (gearPreset === 'enemy_axe_raider' || gearPreset === 'enemy_skeleton_axe') {
        const axe = new THREE.Group();
        const isBone = gearPreset === 'enemy_skeleton_axe';
        const steelMat = pbr(isBone ? 0x98c2d4 : 0xdce8f4, 0.18, 0.95, isBone ? 0x164454 : 0x000000, isBone ? 0.42 : 0, 'steel');
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.88, 14), pbr(0x4a2a14, 0.80, 0.15, 0, 0, 'wood'));
        haft.position.y = 0.28;
        const headCrescent = buildCrescentAxeHead(0.26, 0.36, steelMat, pbr(0x6e7888, 0.30, 0.88, 0, 0, 'steel'));
        headCrescent.position.y = 0.60;
        axe.add(haft, headCrescent);
        mount(rHand, axe, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);

        const spare = axe.clone();
        mount(spine2, spare, [-0.08, 0.02, -0.22], [0.08, Math.PI, -0.42]);
    }

    // --- BEAST HOUNDMASTER (Draped Fur Cloak + Spiked Cleaver!) ---
    if (gearPreset === 'enemy_houndmaster') {
        mount(spine2, buildDrapedCloak(0.56, 0.84, 1.12, accentHex, 0xa89270, -0.18), [0, 0.14, 0]);

        const club = new THREE.Group();
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.020, 0.78, 14), pbr(0x3a2414, 0.82, 0.15, 0, 0, 'wood'));
        shaft.position.y = 0.32;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.26, 14), pbr(0x8c98a8, 0.28, 0.90, 0, 0, 'steel'));
        spike.position.y = 0.78;
        club.add(shaft, spike);
        mount(rHand, club, [0.02, 0.09, 0.02], [Math.PI / 2, 0, 0]);
    }

    return result;
}
