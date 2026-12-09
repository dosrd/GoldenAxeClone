import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';

/**
 * 3D Character Equipment & Refinement Forge:
 * - Enhances every loaded GLB mesh with max anisotropic filtering, crisp sRGB mipmaps,
 *   calibrated PBR metallic/roughness response, and smooth silhouette lighting.
 * - Attaches custom-sculpted PBR 3D weapons, helms, horns, plumes, capes, and
 *   live blazing bow-hand flames onto exact Mixamo bones so every hero and enemy
 *   archetype has an unmistakable, refined silhouette with ZERO lookalikes!
 */
export function refineModelMaterials(modelRoot, renderer, tintHex = null) {
    const maxAniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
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
            if (tintHex && mat.color) {
                mat.color.multiply(new THREE.Color(tintHex));
            }
            // Upgrade every texture map with crisp mipmaps + max anisotropic filtering
            const maps = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap, mat.emissiveMap];
            for (const tex of maps) {
                if (!tex) continue;
                tex.anisotropy = maxAniso;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.needsUpdate = true;
            }
            // Surface-aware AAA PBR calibration (gleaming armor/blades vs warm satin skin vs rich cloth)
            const isMetal = /(armor|metal|steel|iron|sword|axe|blade|shield|helm|plate|chain|gold|weapon|greave|gauntlet)/.test(mName);
            const isSkin = /(skin|body|face|head|muscle|flesh|brute|maria|arm|torso)/.test(mName);

            if (isMetal) {
                if (mat.roughness !== undefined) mat.roughness = Math.min(0.38, Math.max(0.18, mat.roughness * 0.72));
                if (mat.metalness !== undefined) mat.metalness = Math.max(0.68, mat.metalness);
                mat.envMapIntensity = 1.75;
            } else if (isSkin) {
                if (mat.roughness !== undefined) mat.roughness = Math.min(0.58, Math.max(0.44, mat.roughness));
                if (mat.metalness !== undefined) mat.metalness = Math.min(0.08, mat.metalness);
                mat.envMapIntensity = 1.08;
            } else {
                if (mat.roughness !== undefined) mat.roughness = Math.min(0.80, Math.max(0.28, mat.roughness));
                mat.envMapIntensity = mat.metalness !== undefined && mat.metalness > 0.15 ? 1.48 : 0.96;
            }
            if (mat.normalScale) {
                mat.normalScale.set(1.38, 1.38);
            }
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

let weaponTexCache = null;

/**
 * Generates crisp procedural HD PBR Albedo + Bump maps for forged weapons & shields:
 * - Damascus layered hammered steel (ripples + brushed fuller grain + bright bevel)
 * - Engraved antique runic gold (filigree knotwork + dark patina grooves)
 * - Wrapped leather & carved dark oak grip grain
 * - Hammered heraldic shield plate bump map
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
        // Rippled folded Damascus steel layers
        for (let y = 0; y < h; y += 5) {
            ctx.strokeStyle = y % 10 === 0 ? 'rgba(32,42,58,0.28)' : 'rgba(255,255,255,0.22)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 12) {
                const wave = Math.sin(x * 0.065 + y * 0.09) * 5.5 + Math.cos(x * 0.14 - y * 0.05) * 2.5;
                if (x === 0) ctx.moveTo(x, y + wave);
                else ctx.lineTo(x, y + wave);
            }
            ctx.stroke();
        }
        // Subtle fine battle-worn steel micro-scratches
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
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
            ctx.strokeStyle = y % 12 === 0 ? '#585858' : '#a8a8a8';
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
        // Engraved filigree diamond & Nordic scroll bands
        ctx.strokeStyle = 'rgba(72, 38, 6, 0.42)';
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
        ctx.strokeStyle = '#383838';
        ctx.lineWidth = 3.5;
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
            ctx.strokeStyle = 'rgba(22, 10, 4, 0.55)';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i + h, h);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(138, 86, 44, 0.35)';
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
            ctx.strokeStyle = '#303030';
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
            opts.bumpScale = 0.032;
        } else if (texKind === 'gold') {
            opts.map = wt.goldMap;
            opts.bumpMap = wt.goldBump;
            opts.bumpScale = 0.038;
        } else if (texKind === 'wood') {
            opts.map = wt.woodMap;
            opts.bumpMap = wt.woodBump;
            opts.bumpScale = 0.045;
        }
    }
    const m = new THREE.MeshStandardMaterial(opts);
    m.envMapIntensity = metalness > 0.5 ? 1.80 : 1.05;
    return m;
}

/**
 * Sculpted beveled curved crescent double-bladed war axe head (ZERO boxy rectangles!).
 */
function buildCrescentAxeHead(wingW, wingH, bladeMat, collarMat) {
    const grp = new THREE.Group();
    const makeWing = (side) => {
        const shape = new THREE.Shape();
        shape.moveTo(0, wingH * 0.20);
        shape.quadraticCurveTo(side * wingW * 0.55, wingH * 0.34, side * wingW * 0.92, wingH * 0.56);
        shape.quadraticCurveTo(side * wingW * 1.14, 0, side * wingW * 0.92, -wingH * 0.56);
        shape.quadraticCurveTo(side * wingW * 0.55, -wingH * 0.34, 0, -wingH * 0.20);
        shape.closePath();
        const geo = new THREE.ExtrudeGeometry(shape, {
            depth: 0.018,
            bevelEnabled: true,
            bevelThickness: 0.012,
            bevelSize: 0.010,
            bevelSegments: 2,
        });
        geo.translate(0, 0, -0.009);
        return new THREE.Mesh(geo, bladeMat);
    };
    grp.add(makeWing(-1), makeWing(1));
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, wingH * 0.44, 10), collarMat);
    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.036, wingH * 0.34, 6), collarMat);
    finial.position.y = wingH * 0.36;
    grp.add(collar, finial);
    return grp;
}

/**
 * Sculpted beveled tapered sword blade with razor point (ZERO boxy blades!).
 */
function buildTaperedSwordBlade(width, length, mat, curve = 0) {
    const shape = new THREE.Shape();
    shape.moveTo(-width * 0.5, 0);
    shape.lineTo(width * 0.5, 0);
    shape.quadraticCurveTo(width * 0.42 + curve, length * 0.72, curve * 1.35, length);
    shape.quadraticCurveTo(-width * 0.42 + curve * 0.65, length * 0.72, -width * 0.5, 0);
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.012,
        bevelEnabled: true,
        bevelThickness: 0.009,
        bevelSize: 0.007,
        bevelSegments: 2,
    });
    geo.translate(0, 0, -0.006);
    return new THREE.Mesh(geo, mat);
}

/**
 * Builds a richly sculpted, curved vertical OVAL PBR Hero Shield tailored to each champion:
 * - Elongated noble oval silhouette (0.86 W × 1.26 H) with gentle convex curvature
 * - Forged metallic oval rim, cross-reinforcement bands, rivets, and domed steel/gold boss
 * - Local +Z is the front oval emblem face; local +Y is vertical up!
 */
function buildHeroShieldMesh(heroPreset) {
    const g = new THREE.Group();
    const isTyris = heroPreset === 'hero_tyris';
    const isGilius = heroPreset === 'hero_gilius';
    const isLyra = heroPreset === 'hero_lyra';

    const faceCol = isTyris ? 0x941620 : isGilius ? 0x324664 : isLyra ? 0x165e3a : 0x573720;
    const rimCol  = isTyris ? 0xf7ca4c : isGilius ? 0xd8e2ee : isLyra ? 0xf4cf58 : 0xcf9238;
    const bossCol = isTyris ? 0xffe478 : isGilius ? 0xf5c342 : isLyra ? 0x62ffaa : 0xa6b0be;

    const faceMat = pbr(faceCol, 0.44, isGilius ? 0.72 : 0.36, 0x000000, 0, isGilius ? 'steel' : 'wood');
    const rimMat  = pbr(rimCol, 0.22, 0.94, 0x000000, 0, isGilius ? 'steel' : 'gold');
    const bossMat = pbr(bossCol, 0.18, 0.96, 0x000000, 0, 'gold');

    // Oval sub-group scaled cleanly into a tall heroic medieval oval (width 0.86, height 1.28)
    const oval = new THREE.Group();
    oval.scale.set(0.86, 1.28, 1.0);

    // Gently domed oval shield face (flattened sphere front + solid core disc)
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), faceMat);
    dome.rotation.x = Math.PI / 2;
    dome.scale.set(1, 0.22, 1);
    oval.add(dome);

    const backing = new THREE.Mesh(new THREE.CylinderGeometry(0.315, 0.315, 0.024, 24), pbr(0x3a2618, 0.86, 0.12));
    backing.rotation.x = Math.PI / 2;
    backing.position.z = -0.012;
    oval.add(backing);

    // Forged outer oval metallic rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.318, 0.028, 12, 32), rimMat);
    rim.position.z = 0.008;
    oval.add(rim);

    // Inner engraved decorative trim ring
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.010, 8, 28), rimMat);
    innerRim.position.z = 0.048;
    oval.add(innerRim);

    // Vertical & horizontal reinforcement straps
    const strapV = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.59, 0.032), rimMat);
    strapV.position.z = 0.036;
    const strapH = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.048, 0.032), rimMat);
    strapH.position.z = 0.036;
    oval.add(strapV, strapH);

    // Rivets following the oval rim contour
    for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const stud = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), bossMat);
        stud.position.set(Math.cos(a) * 0.275, Math.sin(a) * 0.275, 0.032);
        oval.add(stud);
    }
    g.add(oval);

    // Center circular steel/gold boss (un-squashed so the central boss stays crisply round!)
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 12), bossMat);
    boss.scale.set(1, 1, 0.58);
    boss.position.z = 0.068;
    g.add(boss);

    if (heroPreset === 'hero_ax') {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.030, 0.11, 10), bossMat);
        spike.rotation.x = Math.PI / 2;
        spike.position.z = 0.125;
        g.add(spike);
    } else if (heroPreset === 'hero_tyris') {
        const ruby = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 0), pbr(0xff2836, 0.14, 0.25, 0xc81422, 0.7));
        ruby.position.z = 0.105;
        g.add(ruby);
    }

    // Leather arm grip straps on rear face
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.045), pbr(0x2a1a10, 0.9, 0.05));
    strap.position.set(0, 0, -0.036);
    g.add(strap);

    return g;
}

/**
 * Builds a world-scale Two-Hand Aligned Recurve Bow Rig (`group`, `bowStave`, `stringTop`,
 * `stringBot`, `nockedArrow`, `flameGroup`, `topTipLocal`, `botTipLocal`):
 * - `bowStave` origin (0,0,0) sits EXACTLY in LeftHand's grip; +X points toward the target, +Y points UP!
 * - `stringTop` & `stringBot` dynamically stretch between the bow tips and RightHand's nock point!
 * - `nockedArrow` has its rear nock at x = 0 (RightHand) and points dead-straight along +X through LeftHand!
 */
function buildAlignedBowRig(preset) {
    const isHero = preset === 'hero_lyra';
    const group = new THREE.Group();
    const bowStave = new THREE.Group();
    group.add(bowStave);

    const limbMat = pbr(isHero ? 0x6e4220 : 0x4e1a14, 0.52, 0.22, 0, 0, 'wood');
    const goldMat = pbr(isHero ? 0xf7cf52 : 0xe8a438, 0.20, 0.94, isHero ? 0x382000 : 0x200800, 0.16, 'gold');

    // Sleek realistic recurve bow arc (1.25m tall, 0.27m brace depth) centered so grip sits at EXACTLY (0,0,0)!
    const arcRadius = 0.86;
    const arcSpan = Math.PI * 0.52;
    const arc = new THREE.Mesh(new THREE.TorusGeometry(arcRadius, 0.022, 10, 28, arcSpan), limbMat);
    arc.rotation.z = -arcSpan * 0.5;
    arc.position.x = -arcRadius;
    arc.castShadow = true;
    bowStave.add(arc);

    // Wrapped leather & engraved gold grip directly at (0, 0, 0) (LeftHand palm!)
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.030, 0.20, 10), goldMat);
    grip.position.set(0, 0, 0);
    bowStave.add(grip);

    // Ornate recurve limb tips at the exact ends of the arc
    const tipAngle = arcSpan * 0.5;
    const tipX = -arcRadius + Math.cos(tipAngle) * arcRadius; // ~ -0.271
    const tipY = Math.sin(tipAngle) * arcRadius;              // ~ 0.627
    const topTipLocal = new THREE.Vector3(tipX, tipY, 0);
    const botTipLocal = new THREE.Vector3(tipX, -tipY, 0);

    for (const sy of [1, -1]) {
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.15, 8), goldMat);
        tip.position.set(tipX - 0.02, sy * (tipY + 0.03), 0);
        tip.rotation.z = sy > 0 ? 0.58 : Math.PI - 0.58;
        bowStave.add(tip);
    }

    // Dynamic 2-segment taut bowstring (each cylinder is unit height 1.0 along +Y, scaled live every frame!)
    const strGeo = new THREE.CylinderGeometry(0.006, 0.006, 1.0, 6);
    const strMat = new THREE.MeshBasicMaterial({ color: 0xf7f2dc });
    const stringTop = new THREE.Mesh(strGeo, strMat);
    const stringBot = new THREE.Mesh(strGeo, strMat);
    group.add(stringTop, stringBot);

    // Perfectly aligned Nocked Arrow: rear nock at x = 0 (RightHand fingers!), arrowhead at x = +0.96!
    const nockedArrow = new THREE.Group();
    const arrowLen = 0.94;
    const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, arrowLen, 6),
        pbr(0xe8d0a0, 0.55, 0.15)
    );
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = arrowLen * 0.5;

    const headMat = isHero
        ? pbr(0x52ffb0, 0.15, 0.6, 0x18e078, 0.95)
        : pbr(0xff9228, 0.2, 0.5, 0xff4210, 1.2);
    const headCone = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.16, 5), headMat);
    headCone.rotation.z = -Math.PI / 2;
    headCone.position.x = arrowLen + 0.05;

    const fletchMat = new THREE.MeshBasicMaterial({
        color: isHero ? 0x38ff9c : 0xff5a18,
        side: THREE.DoubleSide,
    });
    const fletchA = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.085), fletchMat);
    fletchA.position.x = 0.11;
    const fletchB = fletchA.clone();
    fletchB.rotation.x = Math.PI / 2;
    nockedArrow.add(shaft, headCone, fletchA, fletchB);

    // Optional blazing flame right on the nocked arrowhead (visible during Enemy Flame Archer draw!)
    let flameGroup = null;
    if (!isHero) {
        flameGroup = new THREE.Group();
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 1), new THREE.MeshBasicMaterial({ color: 0xfff08a }));
        const halo = new THREE.Mesh(
            new THREE.SphereGeometry(0.16, 10, 10),
            new THREE.MeshBasicMaterial({
                color: 0xff4c12,
                transparent: true,
                opacity: 0.78,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        const light = new THREE.PointLight(0xff6418, 18, 7, 1.7);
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
 * Sculpted, slim tapered medieval leather & engraved-gold hip scabbard.
 * Local origin (0, 0, 0) is the scabbard throat mouth at the waist belt;
 * +Y runs down toward the tapered chape finial tip (compact knee-height proportion).
 */
function buildTaperedScabbard(leatherMat, goldMat, width = 0.054, length = 0.54) {
    const g = new THREE.Group();

    // Contoured flattened-oval tapered sheath body (ZERO bulky rectangular plank!)
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.54, length, 10), leatherMat);
    body.scale.set(width * 0.52, 1, width * 0.24);
    body.position.y = length * 0.5;
    g.add(body);

    // Engraved gold throat locket collar at belt level
    const locket = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.94, 0.068, 10), goldMat);
    locket.scale.set(width * 0.58, 1, width * 0.30);
    locket.position.y = 0.034;
    g.add(locket);

    // Mid-suspension gold strap band + belt ring
    const band = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.92, 0.032, 10), goldMat);
    band.scale.set(width * 0.48, 1, width * 0.25);
    band.position.y = length * 0.38;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.004, 6, 12), goldMat);
    ring.position.set(0, length * 0.38, width * 0.26);
    g.add(band, ring);

    // Tapered gold chape tip finial (apex along +Y)
    const chape = new THREE.Mesh(new THREE.ConeGeometry(1, 0.092, 8), goldMat);
    chape.scale.set(width * 0.28, 1, width * 0.14);
    chape.position.y = length + 0.044;
    g.add(chape);

    return g;
}

/**
 * Matching sheathed sword hilt & winged crossguard that sits flush against the scabbard mouth
 * (extends along -Y out of the throat while the warrior poses with sword sheathed!).
 */
function buildSheathedHilt(leatherMat, goldMat, gemMat, guardWidth = 0.22, gripLen = 0.19) {
    const g = new THREE.Group();

    const crossCenter = new THREE.Mesh(new THREE.BoxGeometry(guardWidth * 0.42, 0.034, 0.038), goldMat);
    crossCenter.position.y = -0.012;
    g.add(crossCenter);

    for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.ConeGeometry(0.019, guardWidth * 0.34, 6), goldMat);
        wing.rotation.z = side * -Math.PI / 2;
        wing.position.set(side * guardWidth * 0.34, -0.010, 0);
        g.add(wing);
    }

    for (const sz of [-1, 1]) {
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.018, 0), gemMat);
        gem.position.set(0, -0.012, sz * 0.021);
        g.add(gem);
    }

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, gripLen, 8), leatherMat);
    grip.position.y = -0.022 - gripLen * 0.5;
    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.029, 0), goldMat);
    pommel.position.y = -0.026 - gripLen;
    g.add(grip, pommel);

    return g;
}

/**
 * Builds a world-scale Live Two-Hand Aligned Broadsword Rig (mounted on fighter root,
 * just like `buildAlignedBowRig`!):
 * - Local origin (0, 0, 0) sits EXACTLY in RightHand's upper grip palm!
 * - Local -Y passes straight down through LeftHand's lower grip to the gold pommel!
 * - Local +Y extends dead-straight along the gleaming tapered Damascus steel blade!
 * - Local +X is the winged crossguard & razor cutting-edge plane; +Z is the wide flat blade face!
 */
function buildAlignedSwordRig(preset) {
    const isLyra = preset === 'hero_lyra';
    const group = new THREE.Group();

    const goldMat = pbr(isLyra ? 0xf7cf52 : 0xf5c84c, 0.20, 0.95, 0x382000, 0.16, 'gold');
    const gemMat = isLyra
        ? pbr(0x38ff98, 0.14, 0.25, 0x18e070, 0.95)
        : pbr(0xff1e32, 0.14, 0.25, 0xd41424, 0.95);
    const steelMat = pbr(0xe8f4ff, 0.13, 0.97, 0, 0, 'steel');
    const leatherMat = pbr(isLyra ? 0x3a2416 : 0x4c1418, 0.74, 0.16, 0, 0, 'wood');

    const gripLen = isLyra ? 0.30 : 0.34;
    const bladeW = isLyra ? 0.074 : 0.092;
    const bladeLen = isLyra ? 0.96 : 1.14;
    const guardW = isLyra ? 0.25 : 0.31;

    // Two-handed wrapped leather grip spanning BOTH RightHand (y = 0) and LeftHand (y = -0.22..-0.27)!
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.021, gripLen, 10), leatherMat);
    hilt.position.y = 0.045 - gripLen * 0.5;
    const gripRing = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 6, 12), goldMat);
    gripRing.rotation.x = Math.PI / 2;
    gripRing.position.y = 0.045 - gripLen * 0.5;
    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), goldMat);
    pommel.position.y = 0.045 - gripLen - 0.018;
    group.add(hilt, gripRing, pommel);

    // Sculpted Winged Runic-Gold Crossguard right above RightHand (y = +0.055)
    const guardCore = new THREE.Mesh(new THREE.BoxGeometry(guardW * 0.38, 0.044, 0.046), goldMat);
    guardCore.position.y = 0.055;
    group.add(guardCore);
    for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.ConeGeometry(0.024, guardW * 0.36, 6), goldMat);
        wing.rotation.z = side * -1.46; // Subtle heroic forward sweep toward the blade!
        wing.position.set(side * guardW * 0.34, 0.064, 0);
        group.add(wing);
    }
    for (const sz of [-1, 1]) {
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.024, 0), gemMat);
        gem.position.set(0, 0.055, sz * 0.026);
        group.add(gem);
    }

    // Gleaming Forged Damascus Steel Tapered Broadsword Blade + Golden Fuller Spine
    const blade = buildTaperedSwordBlade(bladeW, bladeLen, steelMat, isLyra ? 0.035 : 0);
    blade.position.y = 0.062;
    const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.018, bladeLen * 0.30, 0.026), goldMat);
    fuller.position.y = 0.062 + bladeLen * 0.16;
    group.add(blade, fuller);

    group.traverse((c) => {
        if (c.isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
        }
    });

    return { group, bladeLen };
}

/**
 * Attaches bespoke sculpted 3D gear to a fighter's skeleton based on `gearPreset`.
 * Returns `{ bowFlameGroup, backShield, armShield, bowRig, swordRig, ... }` so heroes
 * wear fitted shoulder shields, compact hip scabbards, and live two-hand aligned weapons!
 */
export function attachCharacterGear(modelRoot, gearPreset, accentHex = 0xd8b050) {
    const result = {
        bowFlameGroup: null,
        backShield: null,
        armShield: null,
        heroBow: null,
        bowRig: null,
        swordRig: null,
        heroSword: null,
        hipScabbardSword: null,
        leftHandBone: null,
        rightHandBone: null,
        spine2Bone: null,
    };
    if (!gearPreset) return result;

    const { bones, s } = findBones(modelRoot);
    const head = bones.get('head');
    const hips = bones.get('hips');
    const lUpLeg = bones.get('leftupleg');
    const rUpLeg = bones.get('rightupleg');
    const lLeg = bones.get('leftleg');
    const rLeg = bones.get('rightleg');
    const lFoot = bones.get('leftfoot');
    const rFoot = bones.get('rightfoot');
    const spine2 = bones.get('spine2') || bones.get('spine1');
    const rHand = bones.get('righthand');
    const lHand = bones.get('lefthand');
    const lForearm = bones.get('leftforearm') || lHand;
    result.leftHandBone = lHand || null;
    result.rightHandBone = rHand || null;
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

    // --- PLAYABLE HERO SHIELDS (Fitted shoulder-blade back shield -> front guard shield when blocking!) ---
    if (gearPreset === 'hero_ax' || gearPreset === 'hero_tyris' || gearPreset === 'hero_gilius' || gearPreset === 'hero_lyra') {
        const backShield = buildHeroShieldMesh(gearPreset);
        // Strapped compact & snug across the shoulder blades (never towering behind the head!)
        mount(spine2, backShield, [0.0, -0.16, -0.145], [0.05, Math.PI, -0.14]);
        backShield.scale.multiplyScalar(0.60);
        result.backShield = backShield;

        const armShield = buildHeroShieldMesh(gearPreset);
        // Mounted on spine2 right in front of the raised left arm so the vertical OVAL face
        // ALWAYS points cleanly straight forward (+Z) toward incoming front strikes & arrows!
        mount(spine2, armShield, [0.16, -0.02, 0.39], [-0.06, 0.10, 0.04]);
        armShield.scale.multiplyScalar(0.76);
        armShield.visible = false;
        result.armShield = armShield;
    }

    // --- HERO 4: LYRA FLAMEBOW (Sculpted Emerald-Gold Elven Recurve Longbow + Feathered Back Quiver + Close-Range Elven Sword!) ---
    if (gearPreset === 'hero_lyra') {
        const cloak = new THREE.Group();
        const cloth = new THREE.Mesh(
            new THREE.PlaneGeometry(0.52, 1.04),
            new THREE.MeshStandardMaterial({ color: 0x155c38, roughness: 0.76, side: THREE.DoubleSide })
        );
        cloth.position.set(0, -0.46, -0.18);
        cloth.rotation.x = 0.14;
        cloak.add(cloth);
        mount(spine2, cloak, [0, 0.12, 0]);

        // Tooled Leather Back Quiver bristling with 5 Feathered Emerald-Gold Arrows!
        const quiver = new THREE.Group();
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.062, 0.58, 10), pbr(0x523018, 0.78, 0.14, 0, 0, 'wood'));
        const trimTop = new THREE.Mesh(new THREE.TorusGeometry(0.086, 0.015, 8, 16), pbr(0xf5c84c, 0.22, 0.94, 0, 0, 'gold'));
        trimTop.rotation.x = Math.PI / 2;
        trimTop.position.y = 0.27;
        quiver.add(tube, trimTop);
        const fletchMat = new THREE.MeshStandardMaterial({ color: 0x38e88c, emissive: 0x0d5c32, emissiveIntensity: 0.35, side: THREE.DoubleSide });
        for (let a = 0; a < 5; a++) {
            const ang = (a / 5) * Math.PI * 2;
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.34, 5), pbr(0xdec496, 0.65, 0.1));
            shaft.position.set(Math.cos(ang) * 0.036, 0.34, Math.sin(ang) * 0.036);
            const vane = new THREE.Mesh(new THREE.PlaneGeometry(0.048, 0.10), fletchMat);
            vane.position.set(Math.cos(ang) * 0.036, 0.45, Math.sin(ang) * 0.036);
            vane.rotation.y = ang;
            quiver.add(shaft, vane);
        }
        mount(spine2, quiver, [0.16, 0.08, -0.22], [0.12, 0, -0.34]);

        // Live Two-Hand Aligned Elven Recurve Longbow + Dynamic V-String + Nocked Arrow!
        // (Mounted on fighter root & aligned live every frame between LeftHand and RightHand!)
        const bowRig = buildAlignedBowRig('hero_lyra');
        result.bowRig = bowRig;
        result.heroBow = bowRig.group;

        // Live Two-Hand Aligned Elven Ranger Longsword (drawn automatically in close-range combat!)
        const swordRig = buildAlignedSwordRig('hero_lyra');
        swordRig.group.visible = false;
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // Sleek tapered Emerald-Leather & Gold Scabbard snug on left hip (stops neatly at knee height!)
        const goldTipMat = pbr(0xf7cf52, 0.20, 0.95, 0x382000, 0.15, 'gold');
        const emeraldLeatherMat = pbr(0x164e32, 0.72, 0.20, 0, 0, 'wood');
        const emeraldGemMat = pbr(0x38ff98, 0.14, 0.25, 0x18e070, 0.95);
        const lyraScabbard = buildTaperedScabbard(emeraldLeatherMat, goldTipMat, 0.048, 0.48);
        mount(hips, lyraScabbard, [0.152, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);

        const lyraSheathedHilt = buildSheathedHilt(pbr(0x3a2416, 0.78, 0.14, 0, 0, 'wood'), goldTipMat, emeraldGemMat, 0.20, 0.18);
        mount(hips, lyraSheathedHilt, [0.152, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);
        result.hipScabbardSword = lyraSheathedHilt;
    }

    // --- HERO 2: TYRIS FLARE (Athletic Thicker Warrior Legs + Live Two-Hand Dragon Broadsword + Sleek Hip Scabbard!) ---
    if (gearPreset === 'hero_tyris') {
        // Sculpt stronger, thicker athletic warrior legs cleanly via X/Z bone cross-section scale
        for (const upBone of [lUpLeg, rUpLeg]) {
            if (upBone) upBone.scale.set(1.26, 1.0, 1.26);
        }
        for (const footBone of [lFoot, rFoot]) {
            if (footBone) footBone.scale.set(0.86, 1.0, 0.86);
        }

        const goldMat = pbr(0xf5c84c, 0.20, 0.95, 0x382000, 0.15, 'gold');
        const rubyMat = pbr(0xff1e32, 0.14, 0.25, 0xd41424, 0.95);
        const leatherMat = pbr(0x4a1618, 0.72, 0.18, 0, 0, 'wood');

        // 1. Live Two-Hand Aligned Dragonfire Broadsword (locks straight through BOTH fists in combat!)
        const swordRig = buildAlignedSwordRig('hero_tyris');
        result.swordRig = swordRig;
        result.heroSword = swordRig.group;

        // 2. Permanent Sleek Tapered Crimson-Leather & Runic-Gold Hip Scabbard (snug on left hip, knee-height!)
        const scabbardGroup = buildTaperedScabbard(leatherMat, goldMat, 0.054, 0.54);
        mount(hips, scabbardGroup, [0.132, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);

        // 3. Matching Sheathed Sword Hilt & Winged Crossguard sitting flush in the scabbard throat while posing!
        const sheathedHilt = buildSheathedHilt(leatherMat, goldMat, rubyMat, 0.23, 0.19);
        sheathedHilt.visible = false; // Shown whenever her sword is sheathed (e.g. posing in Hall!)
        mount(hips, sheathedHilt, [0.132, -0.02, 0.02], [Math.PI + 0.68, 0.0, -0.14]);
        result.hipScabbardSword = sheathedHilt;
    }

    // --- HERO 1 (AX BATTLER): Natural Un-Haloed Barbarian Silhouette! ---

    // --- HERO 3: GILIUS THUNDERHEAD (Fitted Forged Iron Viking Horned Helm + Damascus & Runic Gold Dwarven Battleaxe!) ---
    if (gearPreset === 'hero_gilius') {
        const helm = new THREE.Group();
        const ironMat = pbr(0x8894a8, 0.28, 0.90, 0, 0, 'steel');
        const hornMat = pbr(0xede2c8, 0.52, 0.08, 0, 0, 'wood');
        const goldMat = pbr(0xf7c948, 0.22, 0.94, 0, 0, 'gold');

        // Fitted forged iron Viking skull dome cap (replaces floating halo ring!)
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.128, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), ironMat);
        cap.position.y = -0.02;
        const browBand = new THREE.Mesh(new THREE.CylinderGeometry(0.130, 0.132, 0.032, 18, 1, true), goldMat);
        browBand.position.y = -0.015;
        helm.add(cap, browBand);

        for (const side of [-1, 1]) {
            const horn = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.24, 10), hornMat);
            horn.position.set(side * 0.17, 0.07, 0.02);
            horn.rotation.z = side * -0.78;
            horn.rotation.x = 0.22;
            helm.add(horn);
        }
        mount(head, helm, [0, 0.11, 0.0]);

        // Sculpted Damascus Steel & Engraved Runic Gold Dwarven Battleaxe in Right Hand
        const axe = new THREE.Group();
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.96, 10), pbr(0x52341c, 0.78, 0.10, 0, 0, 'wood'));
        haft.position.y = 0.30;
        const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), goldMat);
        pommel.position.y = -0.18;
        const headCrescent = buildCrescentAxeHead(0.28, 0.40, pbr(0xd8e4f4, 0.18, 0.96, 0, 0, 'steel'), goldMat);
        headCrescent.position.y = 0.64;
        axe.add(haft, pommel, headCrescent);
        mount(rHand, axe, [0.02, 0.06, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- HENINGER KNIGHT (Color-Tiered Helmet Plume + Spiked War Mace) ---
    if (gearPreset === 'enemy_heninger') {
        const plume = new THREE.Group();
        const crest = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.24, 8), pbr(accentHex, 0.68, 0.1));
        crest.position.set(0, 0.12, -0.05);
        crest.rotation.x = -0.45;
        plume.add(crest);
        mount(head, plume, [0, 0.17, 0]);

        const mace = new THREE.Group();
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.72, 8), pbr(0x423020, 0.85, 0.1));
        handle.position.y = 0.24;
        const headBall = new THREE.Mesh(new THREE.DodecahedronGeometry(0.105, 0), pbr(0x58606e, 0.32, 0.88));
        headBall.position.y = 0.60;
        mace.add(handle, headBall);
        mount(rHand, mace, [0.02, 0.05, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- LONGMOAN GUARD (Iron-Banded Heavy War Club) ---
    if (gearPreset === 'enemy_longmoan') {
        const club = new THREE.Group();
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.022, 0.82, 8), pbr(0x5a3e24, 0.88, 0.06));
        shaft.position.y = 0.30;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.054, 0.12, 8), pbr(0x4b505c, 0.38, 0.82));
        band.position.y = 0.56;
        club.add(shaft, band);
        mount(rHand, club, [0.02, 0.05, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- STORCHINAYA AMAZON (Damascus Curved Scimitar) ---
    if (gearPreset === 'enemy_amazon') {
        const blade = new THREE.Group();
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.22, 8), pbr(0x3a2418, 0.80, 0.1, 0, 0, 'wood'));
        const guard = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.014, 8, 14, Math.PI), pbr(0xe4b848, 0.22, 0.94, 0, 0, 'gold'));
        guard.position.y = 0.11;
        const steel = buildTaperedSwordBlade(0.072, 0.78, pbr(0xe2edf8, 0.16, 0.96, 0, 0, 'steel'), 0.11);
        steel.position.y = 0.12;
        blade.add(grip, guard, steel);
        mount(rHand, blade, [0.01, 0.05, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- BAD BROTHERS (Colossal Forged Damascus Executioner Battle-Axe) ---
    if (gearPreset === 'enemy_bad_brother') {
        const cleaver = new THREE.Group();
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.030, 1.08, 10), pbr(0x3a2518, 0.80, 0.10, 0, 0, 'wood'));
        haft.position.y = 0.35;
        const headCrescent = buildCrescentAxeHead(0.32, 0.54, pbr(0xa8b4c4, 0.22, 0.94, 0, 0, 'steel'), pbr(0x525864, 0.34, 0.86, 0, 0, 'steel'));
        headCrescent.position.y = 0.78;
        cleaver.add(haft, headCrescent);
        mount(rHand, cleaver, [0.02, 0.06, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- LIEUTENANT BITTER (Royal Cape + Damascus & Gold Rune Greatsword + Tall Plume) ---
    if (gearPreset === 'enemy_bitter') {
        const plume = new THREE.Group();
        const crest = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.32, 8), pbr(accentHex, 0.6, 0.15));
        crest.position.set(0, 0.15, -0.04);
        crest.rotation.x = -0.35;
        plume.add(crest);
        mount(head, plume, [0, 0.17, 0]);

        const cape = new THREE.Group();
        const cloth = new THREE.Mesh(
            new THREE.PlaneGeometry(0.56, 1.05),
            new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.82, side: THREE.DoubleSide })
        );
        cloth.position.set(0, -0.45, -0.18);
        cloth.rotation.x = 0.14;
        cape.add(cloth);
        mount(spine2, cape, [0, 0.14, 0]);

        const sword = new THREE.Group();
        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.28, 8), pbr(0x2e221a, 0.78, 0.2, 0, 0, 'wood'));
        const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 0), pbr(0xf5c84c, 0.20, 0.95, 0, 0, 'gold'));
        pommel.position.y = -0.15;
        const cross = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.045, 0.055), pbr(0xf0c248, 0.20, 0.94, 0, 0, 'gold'));
        cross.position.y = 0.15;
        const blade = buildTaperedSwordBlade(0.115, 1.12, pbr(0xe4effa, 0.15, 0.97, 0, 0, 'steel'), 0);
        blade.position.y = 0.16;
        sword.add(hilt, pommel, cross, blade);
        mount(rHand, sword, [0.02, 0.05, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- SKELETON WARRIOR (Sculpted Rusted Bone Sabre + Battered Round Buckler) ---
    if (gearPreset === 'enemy_skeleton') {
        const blade = new THREE.Group();
        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.20, 6), pbr(0x3a2e26, 0.86, 0.1, 0, 0, 'wood'));
        const steel = buildTaperedSwordBlade(0.072, 0.74, pbr(0xa8968a, 0.42, 0.84, 0, 0, 'steel'), 0.07);
        steel.position.y = 0.10;
        blade.add(hilt, steel);
        mount(rHand, blade, [0.01, 0.05, 0.02], [Math.PI / 2, 0, 0]);

        const shield = new THREE.Group();
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 14), pbr(0x524844, 0.62, 0.68, 0, 0, 'steel'));
        disc.rotation.z = Math.PI / 2;
        shield.add(disc);
        mount(lForearm, shield, [-0.05, 0.12, 0.06]);
    }

    // --- DEATH ADDER (Fitted Golden Horned War-Helm + Crimson Cape + Engraved Runic GOLDEN AXE!) ---
    if (gearPreset === 'boss_death_adder') {
        const crown = new THREE.Group();
        const goldMat = pbr(0xffd648, 0.18, 0.96, 0x904c00, 0.42, 'gold');
        const helmCap = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), pbr(0x382024, 0.34, 0.88, 0, 0, 'steel'));
        helmCap.position.y = -0.02;
        crown.add(helmCap);
        for (const side of [-1, 1]) {
            const horn = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.34, 8), goldMat);
            horn.position.set(side * 0.19, 0.12, 0.04);
            horn.rotation.z = side * -0.65;
            crown.add(horn);
        }
        mount(head, crown, [0, 0.12, 0.02]);

        const cape = new THREE.Group();
        const cloth = new THREE.Mesh(
            new THREE.PlaneGeometry(0.76, 1.25),
            new THREE.MeshStandardMaterial({ color: 0x880e18, roughness: 0.78, side: THREE.DoubleSide })
        );
        cloth.position.set(0, -0.52, -0.22);
        cloth.rotation.x = 0.18;
        cape.add(cloth);
        mount(spine2, cape, [0, 0.15, 0]);

        const gAxe = new THREE.Group();
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.030, 1.26, 10), pbr(0x4a2414, 0.70, 0.22, 0, 0, 'wood'));
        haft.position.y = 0.42;
        const axeHead = buildCrescentAxeHead(0.38, 0.56, goldMat, pbr(0xffe680, 0.16, 0.98, 0xb86600, 0.5, 'gold'));
        axeHead.position.y = 0.90;
        gAxe.add(haft, axeHead);
        mount(rHand, gAxe, [0.02, 0.06, 0.02], [Math.PI / 2, 0, 0]);
    }

    // --- ENEMY FLAME ARCHER (Live Two-Hand Aligned Crimson War-Bow + Blazing Nocked Arrowhead!) ---
    if (gearPreset === 'enemy_flame_archer') {
        const bowRig = buildAlignedBowRig('enemy_flame_archer');
        result.bowRig = bowRig;
        result.bowFlameGroup = bowRig.flameGroup;
    }

    // --- AXE MARAUDER & BONE AXE-THROWER (Sculpted Crescent Throwing Battle-Axe!) ---
    if (gearPreset === 'enemy_axe_raider' || gearPreset === 'enemy_skeleton_axe') {
        const axe = new THREE.Group();
        const isBone = gearPreset === 'enemy_skeleton_axe';
        const steelMat = pbr(isBone ? 0x98c2d4 : 0xdce8f4, 0.20, 0.94, isBone ? 0x164454 : 0x000000, isBone ? 0.42 : 0);
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.88, 10), pbr(0x4a2a14, 0.82, 0.15));
        haft.position.y = 0.28;
        const headCrescent = buildCrescentAxeHead(0.26, 0.36, steelMat, pbr(0x6e7888, 0.32, 0.88));
        headCrescent.position.y = 0.60;
        axe.add(haft, headCrescent);
        mount(rHand, axe, [0.02, 0.05, 0.02], [Math.PI / 2, 0, 0]);

        // Spare curved throwing axe strapped across back!
        const spare = axe.clone();
        mount(spine2, spare, [-0.08, 0.02, -0.22], [0.08, Math.PI, -0.42]);
    }

    // --- BEAST HOUNDMASTER (Spiked Fur Cloak + Beast-Whip/Cleaver + Horned Crest!) ---
    if (gearPreset === 'enemy_houndmaster') {
        const cloak = new THREE.Group();
        const cloth = new THREE.Mesh(
            new THREE.PlaneGeometry(0.72, 1.15),
            new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.88, side: THREE.DoubleSide })
        );
        cloth.position.set(0, -0.48, -0.20);
        cloth.rotation.x = 0.16;
        cloak.add(cloth);
        mount(spine2, cloak, [0, 0.14, 0]);

        const club = new THREE.Group();
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.020, 0.78, 8), pbr(0x3a2414, 0.85, 0.15));
        shaft.position.y = 0.32;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.26, 6), pbr(0x8c98a8, 0.32, 0.88));
        spike.position.y = 0.78;
        club.add(shaft, spike);
        mount(rHand, club, [0.02, 0.05, 0.02], [Math.PI / 2, 0, 0]);
    }

    return result;
}
