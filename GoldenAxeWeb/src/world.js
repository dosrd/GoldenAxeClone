import * as THREE from 'three';

export const ROAD_MIN_X = -8;
export const ROAD_MAX_X = 96;
export const ROAD_MIN_Z = -3.3;
export const ROAD_MAX_Z = 3.3;

/**
 * Upgraded 2.5D HD Arcade Graphics Engine for Golden Axe 3D:
 * - Razor-sharp, un-fogged 2560x900 hand-painted 2.5D arcade stage backdrops
 *   seamlessly meeting the 3D bump-mapped cobblestone road at z = -4.25 (ZERO boxy primitives!)
 * - Real 3D diagonal volumetric sunbeam god-rays & drifting golden dust motes / embers
 * - Real 3D shadow-casting directional sun + rim backlight + dynamic torchlight pools
 * - Crackling 3D campfires (Stages 2, 4, 6, 8), ambush craters (7, 9), drifting feathers (7),
 *   crimson-gold royal carpet & rotating radiant Golden Axe altar (Stage 9)
 */
export class StageWorld3D {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.scene.add(this.group);

        this.texLoader = new THREE.TextureLoader();
        const setupTile = (url, rx, ry, srgb = true) => {
            const pendingClones = [];
            const t = this.texLoader.load(url, () => {
                t._loaded = true;
                t.needsUpdate = true;
                for (const c of pendingClones) c.needsUpdate = true;
                pendingClones.length = 0;
            });
            t._loaded = false;
            t._pendingClones = pendingClones;
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            if (srgb) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = 16;
            t.minFilter = THREE.LinearMipmapLinearFilter;
            t.magFilter = THREE.LinearFilter;
            t.repeat.set(rx, ry);
            return t;
        };
        const setupBackdrop = (url) => {
            const pendingClones = [];
            const t = this.texLoader.load(url, () => {
                t._loaded = true;
                t.needsUpdate = true;
                for (const c of pendingClones) c.needsUpdate = true;
                pendingClones.length = 0;
            });
            t._loaded = false;
            t._pendingClones = pendingClones;
            t.wrapS = THREE.RepeatWrapping;
            t.wrapT = THREE.ClampToEdgeWrapping;
            t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = 16;
            t.minFilter = THREE.LinearMipmapLinearFilter;
            t.magFilter = THREE.LinearFilter;
            return t;
        };

        // 1024x1024 seamless PBR cobblestone road + 3D bump relief
        this.cobbleTex  = setupTile('assets/textures/road_cobble_hd.png', 22, 2.3, true);
        this.cobbleBump = setupTile('assets/textures/road_cobble_bump.png', 22, 2.3, false);

        // 7 Ultra-Sharp 2560x900 Hand-Painted 2.5D Arcade Stage Backdrops
        this.bgWilderness = setupBackdrop('assets/textures/bg_wilderness_hd.png');
        this.bgVillage    = setupBackdrop('assets/textures/bg_village_hd.png');
        this.bgNightStorm = setupBackdrop('assets/textures/bg_night_storm_hd.png');
        this.bgTurtleSea  = setupBackdrop('assets/textures/bg_turtle_sea_hd.png');
        this.bgFortress   = setupBackdrop('assets/textures/bg_fortress_hd.png');
        this.bgEagleFiend = setupBackdrop('assets/textures/bg_eagle_fiend_hd.png');
        this.bgCastle     = setupBackdrop('assets/textures/bg_castle_throne_hd.png');

        // Soft volumetric god-ray, realistic multi-tongue fire, & billowing smoke textures
        this.godRayTex = this.createGodRayTexture();
        this.fireTex   = this.createRealFireTexture();
        this.smokeTex  = this.createSmokeTexture();

        // Cinematic 4-point PBR character lighting tuned for sculpted metallic/skin depth on HD stages
        this.sunLight = new THREE.DirectionalLight(0xffe8c2, 2.55);
        this.sunLight.position.set(-14, 24, 16);
        this.sunLight.castShadow = true;
        this.sunLight.shadow.mapSize.set(2048, 2048);
        this.sunLight.shadow.camera.near = 2;
        this.sunLight.shadow.camera.far = 65;
        const d = 14;
        this.sunLight.shadow.camera.left = -d;
        this.sunLight.shadow.camera.right = d;
        this.sunLight.shadow.camera.top = d;
        this.sunLight.shadow.camera.bottom = -d;
        this.sunLight.shadow.bias = -0.0002;
        this.sunLight.shadow.normalBias = 0.04;
        this.scene.add(this.sunLight);
        this.scene.add(this.sunLight.target);

        this.rimLight = new THREE.DirectionalLight(0x98cbff, 1.65);
        this.rimLight.position.set(12, 10, -14);
        this.scene.add(this.rimLight);

        // Subtle warm front specular fill tracking the camera so warrior faces & armor plates gleam!
        this.heroFillLight = new THREE.PointLight(0xffebd0, 14, 26, 1.35);
        this.heroFillLight.position.set(0, 4.2, 7.0);
        this.scene.add(this.heroFillLight);

        this.hemiLight = new THREE.HemisphereLight(0xb0cae8, 0x463628, 0.94);
        this.scene.add(this.hemiLight);

        this.torchLights = [];
        this.fireParticles = [];
        this.smokeParticles = [];
        this.godRays = [];
        this.motes = [];
        this.feathers = [];
        this.embers = [];
        this.backdropMats = [];
        this.spikeTraps = [];
        this.rainDrops = [];
        this.lightningBolts = [];
        this.isNightStorm = false;
        this.lightningTimer = 2.5;
        this.lightningFlash = 0;
        this.baseSunIntensity = 2.45;
        this.goldenAxeProp = null;
        this.stageDef = null;
        this.sunsetTarget = false;
        this.baseSunColor = new THREE.Color(0xffe8c2);
        this.baseFogColor = new THREE.Color(0x69798a);
        this.baseBackdropTint = new THREE.Color(0xffffff);
        this.time = 0;
    }

    clear() {
        while (this.group.children.length > 0) {
            this.group.remove(this.group.children[0]);
        }
        this.torchLights = [];
        this.fireParticles = [];
        this.smokeParticles = [];
        this.godRays = [];
        this.motes = [];
        this.feathers = [];
        this.embers = [];
        this.backdropMats = [];
        this.spikeTraps = [];
        this.rainDrops = [];
        this.lightningBolts = [];
        this.isNightStorm = false;
        this.lightningFlash = 0;
        this.goldenAxeProp = null;
    }

    createGodRayTexture() {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 256;
        const ctx = c.getContext('2d');
        const g = ctx.createLinearGradient(0, 0, 0, 256);
        g.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
        g.addColorStop(0.22, 'rgba(255, 255, 255, 0.24)');
        g.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)');
        g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 256);

        // Soft horizontal edge fade so beams look like atmospheric light shafts
        const mask = ctx.createLinearGradient(0, 0, 128, 0);
        mask.addColorStop(0.0, 'rgba(0,0,0,1)');
        mask.addColorStop(0.25, 'rgba(0,0,0,0)');
        mask.addColorStop(0.75, 'rgba(0,0,0,0)');
        mask.addColorStop(1.0, 'rgba(0,0,0,1)');
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = mask;
        ctx.fillRect(0, 0, 128, 256);

        const tex = new THREE.CanvasTexture(c);
        return tex;
    }

    /**
     * Painterly soft multi-tongue organic flame sprite texture (incandescent white-gold core
     * -> molten orange body -> flickering crimson tip, ZERO harsh polygonal edges!).
     */
    createRealFireTexture() {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 192;
        const ctx = c.getContext('2d');

        // Outer crimson-orange flame envelope
        const gOuter = ctx.createRadialGradient(64, 128, 6, 64, 114, 62);
        gOuter.addColorStop(0.0, 'rgba(255, 250, 210, 1.0)');
        gOuter.addColorStop(0.28, 'rgba(255, 180, 48, 0.94)');
        gOuter.addColorStop(0.62, 'rgba(235, 68, 12, 0.58)');
        gOuter.addColorStop(1.0, 'rgba(120, 12, 0, 0.0)');
        ctx.fillStyle = gOuter;
        ctx.beginPath();
        ctx.moveTo(64, 8);
        ctx.bezierCurveTo(106, 58, 118, 124, 96, 166);
        ctx.bezierCurveTo(80, 188, 48, 188, 32, 166);
        ctx.bezierCurveTo(10, 124, 22, 58, 64, 8);
        ctx.closePath();
        ctx.fill();

        // Secondary curling upper tongue
        const gTip = ctx.createRadialGradient(58, 74, 4, 64, 72, 46);
        gTip.addColorStop(0.0, 'rgba(255, 225, 110, 0.85)');
        gTip.addColorStop(0.55, 'rgba(255, 96, 18, 0.45)');
        gTip.addColorStop(1.0, 'rgba(180, 20, 0, 0.0)');
        ctx.fillStyle = gTip;
        ctx.fillRect(0, 0, 128, 140);

        // Hot white-yellow inner core
        const gCore = ctx.createRadialGradient(64, 140, 2, 64, 134, 28);
        gCore.addColorStop(0.0, 'rgba(255, 255, 240, 1.0)');
        gCore.addColorStop(0.55, 'rgba(255, 210, 95, 0.72)');
        gCore.addColorStop(1.0, 'rgba(255, 120, 20, 0.0)');
        ctx.fillStyle = gCore;
        ctx.fillRect(28, 96, 72, 84);

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
    }

    createSmokeTexture() {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 128;
        const ctx = c.getContext('2d');
        const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
        g.addColorStop(0.0, 'rgba(38, 34, 42, 0.55)');
        g.addColorStop(0.55, 'rgba(28, 25, 32, 0.25)');
        g.addColorStop(1.0, 'rgba(18, 16, 22, 0.0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(c);
    }

    cloneManagedTex(tex) {
        const c = tex.clone();
        c.needsUpdate = true;
        if (!tex._loaded && tex._pendingClones) {
            tex._pendingClones.push(c);
        }
        return c;
    }

    /**
     * Places a razor-sharp, un-fogged HD 2.5D arcade painted scenic wall directly behind
     * the road & background village lane (z = -4.95) so painted curbs meet y = 0 flush!
     */
    addScenicWall(tex, startX, endX, tintHex = 0xffffff, zPos = -4.95) {
        const width = endX - startX;
        const height = 13.0;
        const clonedTex = this.cloneManagedTex(tex);
        clonedTex.wrapS = THREE.RepeatWrapping;
        clonedTex.wrapT = THREE.ClampToEdgeWrapping;
        // 1 full 2560x900 2-panel panorama per ~34m keeps architectural proportions razor-sharp!
        clonedTex.repeat.set(Math.max(1, width / 34), 1);

        const mat = new THREE.MeshBasicMaterial({
            map: clonedTex,
            color: tintHex,
            fog: false, // Keep painted HD arcade art crystal-clear & vibrant!
        });
        const wall = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
        wall.position.set((startX + endX) / 2, 4.6, zPos);
        this.group.add(wall);
        this.backdropMats.push(mat);
    }

    buildForStage(stageDef) {
        this.clear();
        this.stageDef = stageDef;
        this.sunsetTarget = false;

        const isCamp = Boolean(stageDef.isBonus);
        this.isNightStorm = stageDef.theme === 'night_storm';
        this.baseSunColor.setHex(stageDef.sunColor);
        this.baseFogColor.setHex(stageDef.fogColor);
        this.baseSunIntensity = this.isNightStorm ? 1.45 : isCamp ? 1.65 : 2.45;
        this.sunLight.intensity = this.baseSunIntensity;
        this.sunLight.color.copy(this.baseSunColor);
        this.hemiLight.color.setHex(stageDef.ambientColor);
        this.scene.background = new THREE.Color(stageDef.skyColor);
        // Subtle atmospheric depth fog on ground/distant road only; HD backdrops stay razor sharp
        this.scene.fog = new THREE.FogExp2(stageDef.fogColor, this.isNightStorm ? 0.015 : isCamp ? 0.014 : 0.008);

        const startX = isCamp ? -18 : -16;
        const endX   = isCamp ? 18  : 112;
        const roadLen = endX - startX;
        const roadCenter = (startX + endX) / 2;

        // 1. Walkable 3D Bump-Mapped Cobblestone Road (y = 0, z = -5.1 .. +8.5)
        const roadTex = this.cloneManagedTex(this.cobbleTex);
        roadTex.repeat.set(roadLen / 5.8, 2.35);
        const roadBump = this.cloneManagedTex(this.cobbleBump);
        roadBump.repeat.set(roadLen / 5.8, 2.35);

        const roadMat = new THREE.MeshStandardMaterial({
            map: roadTex,
            bumpMap: roadBump,
            bumpScale: 0.16,
            color: stageDef.roadTint,
            roughness: this.isNightStorm ? 0.42 : 0.80, // Rain-slicked wet cobblestones at night!
            metalness: this.isNightStorm ? 0.28 : 0.10,
        });
        const road = new THREE.Mesh(new THREE.PlaneGeometry(roadLen, 13.8), roadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(roadCenter, 0, 1.8);
        road.receiveShadow = true;
        this.group.add(road);

        // Subtle dark stone curb separating the combat street from the rear scenic walkway
        const curbMat = new THREE.MeshStandardMaterial({ color: isCamp || this.isNightStorm ? 0x222636 : 0x3b352c, roughness: 0.9 });
        const curb = new THREE.Mesh(new THREE.BoxGeometry(roadLen, 0.14, 0.28), curbMat);
        curb.position.set(roadCenter, 0.07, stageDef.theme === 'village' ? -3.55 : -4.82);
        curb.receiveShadow = true;
        this.group.add(curb);

        // 2. Stage-Specific Sharp HD 2.5D Arcade Backdrop + Volumetric God-Rays + 3D Props
        const nightTint = 0x5c72a8;
        this.baseBackdropTint.setHex(isCamp ? nightTint : 0xffffff);

        switch (stageDef.theme) {
            case 'wilderness':
                this.addScenicWall(this.bgWilderness, startX, endX, 0xffffff);
                this.addGodRays(startX + 8, endX - 8, 16, 0xb8f0ff, 0.30);
                this.addAmbientMotes(startX, endX, 0xffe8a8, 70);
                for (const tx of [2, 18, 34, 50, 66, 82]) this.addTorch(tx, -4.55, 0xff8c24);
                // Real roaring mid-scene war fires along the ruined temple road!
                for (const fx of [14, 40, 68]) this.addMidSceneFire(fx, -3.55, 'bonfire');
                break;

            case 'campfire':
                this.addScenicWall(this.bgWilderness, startX, endX, nightTint);
                this.addAmbientMotes(startX, endX, 0xffa64d, 30);
                this.addCampfire(0, -1.6);
                this.addTorch(-7.5, -4.45, 0xff8c24);
                this.addTorch(7.5, -4.45, 0xff8c24);
                break;

            case 'village': {
                this.addScenicWall(this.bgVillage, startX, endX, 0xffffff);
                // Dedicated raised background village walkway (z = -4.9 .. -3.6) behind combat lane!
                const walkMat = new THREE.MeshStandardMaterial({ color: 0x766956, roughness: 0.88 });
                const walkway = new THREE.Mesh(new THREE.BoxGeometry(roadLen, 0.12, 1.35), walkMat);
                walkway.position.set(roadCenter, 0.06, -4.25);
                walkway.receiveShadow = true;
                this.group.add(walkway);
                this.addGodRays(startX + 10, endX - 10, 18, 0xfff2c4, 0.28);
                this.addAmbientMotes(startX, endX, 0xfff0be, 65);
                for (const tx of [4, 22, 40, 58, 76, 90]) this.addTorch(tx, -4.6, 0xffa838);
                // Burning village barrel/crate fires roaring across the raided Turtle Village mid-scene!
                for (const fx of [12, 31, 51, 71]) this.addMidSceneFire(fx, -3.52, 'village_fire');
                break;
            }

            case 'night_storm':
                this.baseBackdropTint.setHex(0xb8c4e0);
                this.addScenicWall(this.bgNightStorm, startX, endX, 0xb8c4e0);
                this.addAmbientMotes(startX, endX, 0x72ffd2, 85); // Eerie graveyard wisps!
                this.addStormRain(startX, endX, 140);
                // Haunted spectral lanterns + roaring cursed mid-scene crypt fires!
                for (const tx of [2, 16, 30, 44, 58, 72, 86]) this.addTorch(tx, -4.55, 0x4cffb8);
                for (const fx of [13, 39, 65]) this.addMidSceneFire(fx, -3.55, 'crypt_fire');
                // Deadly Pop-Up Iron Ground Spike Traps staggered across the cursed road!
                for (const [sx, sz, ph] of [
                    [9, 0.4, 0.0], [18, -1.2, 1.6], [26, 1.3, 3.1],
                    [35, -0.3, 0.8], [44, 1.1, 2.3], [52, -1.5, 3.8],
                    [61, 0.3, 1.2], [70, -0.9, 2.7], [78, 1.0, 0.4],
                ]) {
                    this.addGroundSpikeTrap(sx, sz, ph);
                }
                this.lightningTimer = 1.6;
                break;

            case 'campfire_sea':
                this.addScenicWall(this.bgTurtleSea, startX, endX, 0x4f6ea0);
                this.addAmbientMotes(startX, endX, 0x99d8ff, 28);
                this.addCampfire(0, -1.5);
                this.addTorch(-6.8, -4.45, 0xff8c24);
                this.addTorch(6.8, -4.45, 0xff8c24);
                break;

            case 'turtle_fortress':
                // Seamless split: first half Giant Turtle crossing sea -> second half Fortress Gate!
                this.addScenicWall(this.bgTurtleSea, startX, 46, 0xffffff);
                this.addScenicWall(this.bgFortress, 46, endX, 0xffffff);
                this.addGodRays(startX + 8, 44, 15, 0xccf4ff, 0.26);
                this.addGodRays(50, endX - 8, 16, 0xffc47a, 0.28);
                this.addAmbientMotes(startX, endX, 0xffd296, 65);
                for (const tx of [8, 26, 48, 64, 80, 92]) this.addTorch(tx, -4.55, tx >= 48 ? 0xff4c18 : 0xff9430);
                for (const fx of [18, 52, 72]) this.addMidSceneFire(fx, -3.58, fx >= 48 ? 'fortress_brazier' : 'bonfire');
                break;

            case 'campfire_fortress':
                this.addScenicWall(this.bgFortress, startX, endX, 0x5c5280);
                this.addAmbientMotes(startX, endX, 0xff9642, 32);
                this.addCampfire(0, -1.5);
                this.addTorch(-7.0, -4.45, 0xff7020);
                this.addTorch(7.0, -4.45, 0xff7020);
                break;

            case 'fiend_eagle':
                this.addScenicWall(this.bgEagleFiend, startX, endX, 0xffffff);
                this.addGodRays(startX + 8, endX - 8, 16, 0xfff0c2, 0.34);
                this.addAmbientMotes(startX, endX, 0xffeab2, 65);
                this.addFloatingFeathers(28, 92);
                this.addAmbushCrater(40, 0.2, false);
                this.addAmbushCrater(53, -0.5, false);
                this.addAmbushCrater(81, 0.0, true);
                for (const tx of [6, 24, 42, 60, 78, 90]) this.addTorch(tx, -4.55, tx >= 72 ? 0xff481c : 0xff9a30);
                for (const fx of [22, 56, 78]) this.addMidSceneFire(fx, -3.58, 'fortress_brazier');
                break;

            case 'campfire_eagle':
                this.addScenicWall(this.bgEagleFiend, startX, endX, 0x4c5e92);
                this.addFloatingFeathers(-12, 12);
                this.addCampfire(0, -1.5);
                this.addTorch(-6.8, -4.45, 0xff8c24);
                this.addTorch(6.8, -4.45, 0xff8c24);
                break;

            case 'castle':
                this.addScenicWall(this.bgCastle, startX, endX, 0xffffff);
                this.addGodRays(startX + 8, endX - 8, 15, 0xff8866, 0.30);
                this.addAmbientMotes(startX, endX, 0xff7838, 85);
                this.addAmbushCrater(6, 0.2, false);
                this.addAmbushCrater(17, -0.4, false);
                this.addGroundSpikeTrap(29, 0.6, 0.5);
                this.addGroundSpikeTrap(48, -0.9, 2.1);
                this.addGroundSpikeTrap(68, 0.4, 1.4);
                this.addRoyalCastleCarpet(34, 96);
                this.addGoldenAxeAltar(84, -3.6);
                for (const tx of [6, 22, 38, 54, 70, 82, 92]) this.addTorch(tx, -4.55, 0xff3b14);
                // Towering roaring throne-hall iron braziers lining Death Adder's halls!
                for (const fx of [14, 32, 52, 74]) this.addMidSceneFire(fx, -3.62, 'fortress_brazier');
                break;

            default:
                this.addScenicWall(this.bgWilderness, startX, endX, 0xffffff);
                break;
        }
    }

    // =========================================================================
    // VOLUMETRIC 3D GOD-RAYS, DUST MOTES, & INTERACTIVE STAGE LANDMARKS
    // =========================================================================
    addGodRays(startX, endX, step, colorHex, opacity = 0.28) {
        let i = 0;
        for (let x = startX; x <= endX; x += step) {
            i++;
            const mat = new THREE.MeshBasicMaterial({
                map: this.godRayTex,
                color: colorHex,
                transparent: true,
                opacity,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
                depthWrite: false,
                fog: false,
            });
            const beam = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 14.5), mat);
            beam.position.set(x, 6.2, -3.2);
            beam.rotation.z = -0.34;
            this.group.add(beam);
            this.godRays.push({ mat, baseOpacity: opacity, phase: i * 1.3 });
        }
    }

    addAmbientMotes(startX, endX, colorHex, count = 60) {
        const mat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.78,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });
        const geo = new THREE.OctahedronGeometry(0.055, 0);
        for (let i = 0; i < count; i++) {
            const m = new THREE.Mesh(geo, mat);
            const ox = startX + Math.random() * (endX - startX);
            const oy = 0.4 + Math.random() * 5.8;
            const oz = -3.4 + Math.random() * 6.5;
            m.position.set(ox, oy, oz);
            this.group.add(m);
            this.motes.push({ mesh: m, ox, oy, phase: Math.random() * 6.28, spd: 0.4 + Math.random() * 0.8 });
        }
    }

    addRoyalCastleCarpet(startX, endX) {
        const len = endX - startX;
        const cx = (startX + endX) / 2;
        const carpet = new THREE.Mesh(
            new THREE.PlaneGeometry(len, 3.6),
            new THREE.MeshStandardMaterial({ color: 0x7c0e18, roughness: 0.86, metalness: 0.12 })
        );
        carpet.rotation.x = -Math.PI / 2;
        carpet.position.set(cx, 0.014, 0);
        carpet.receiveShadow = true;
        this.group.add(carpet);

        const goldMat = new THREE.MeshStandardMaterial({ color: 0xf4c446, roughness: 0.28, metalness: 0.88 });
        for (const tz of [-1.76, 1.76]) {
            const trim = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.16), goldMat);
            trim.rotation.x = -Math.PI / 2;
            trim.position.set(cx, 0.018, tz);
            this.group.add(trim);
        }
    }

    addGoldenAxeAltar(x, z) {
        const goldMat = new THREE.MeshStandardMaterial({
            color: 0xffd24c,
            emissive: 0xb86e00,
            emissiveIntensity: 0.65,
            roughness: 0.22,
            metalness: 0.94,
        });
        const axeGroup = new THREE.Group();
        const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.0, 10), goldMat);
        const bladeL = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.82, 0.09), goldMat);
        bladeL.position.set(-0.40, 0.50, 0);
        const bladeR = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.82, 0.09), goldMat);
        bladeR.position.set(0.40, 0.50, 0);
        axeGroup.add(haft, bladeL, bladeR);
        axeGroup.position.set(x, 3.0, z);
        this.group.add(axeGroup);
        this.goldenAxeProp = axeGroup;

        const axeLight = new THREE.PointLight(0xffd24c, 36, 15, 1.5);
        axeLight.position.set(x, 3.2, z + 0.8);
        this.group.add(axeLight);
    }

    addAmbushCrater(x, z, isRed) {
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.55, 1.35, 16),
            new THREE.MeshBasicMaterial({ color: isRed ? 0xff3b18 : 0x342824, side: THREE.DoubleSide })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(x, 0.024, z);
        this.group.add(ring);

        const pit = new THREE.Mesh(
            new THREE.CircleGeometry(0.65, 14),
            new THREE.MeshBasicMaterial({ color: isRed ? 0x4d0d08 : 0x0d0a0c })
        );
        pit.rotation.x = -Math.PI / 2;
        pit.position.set(x, 0.028, z);
        this.group.add(pit);
    }

    addFloatingFeathers(startX, endX) {
        const mat = new THREE.MeshBasicMaterial({ color: 0xf7dca0, side: THREE.DoubleSide });
        for (let i = 0; i < 24; i++) {
            const f = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.14), mat);
            f.position.set(startX + Math.random() * (endX - startX), 1.5 + Math.random() * 5.5, (Math.random() - 0.5) * 6);
            this.group.add(f);
            this.feathers.push({ mesh: f, phase: Math.random() * 6.28 });
        }
    }

    /**
     * Builds a realistic animated volumetric multi-tongue 3D fire with curling flames,
     * billowing dark smoke wisps, rising incandescent embers, and warm dynamic firelight!
     */
    addRealFire(x, y, z, scale = 1.0, colorHex = 0xff8c28, lightIntensity = 24, withSmoke = true) {
        const tongueCount = scale >= 1.1 ? 8 : 5;
        for (let i = 0; i < tongueCount; i++) {
            const mat = new THREE.SpriteMaterial({
                map: this.fireTex,
                color: i % 3 === 0 ? 0xffe498 : colorHex,
                transparent: true,
                opacity: 0.9,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            });
            const sp = new THREE.Sprite(mat);
            const ox = x + (Math.random() - 0.5) * 0.42 * scale;
            const oz = z + (Math.random() - 0.5) * 0.34 * scale;
            const age = Math.random();
            sp.position.set(ox, y + age * 1.1 * scale, oz);
            this.group.add(sp);
            this.fireParticles.push({
                sprite: sp,
                mat,
                ox,
                oy: y,
                oz,
                scale,
                age,
                speed: 1.15 + Math.random() * 0.75,
                sway: (Math.random() - 0.5) * 0.32 * scale,
                phase: Math.random() * 6.28,
            });
        }

        if (withSmoke) {
            const smokeCount = scale >= 1.1 ? 4 : 2;
            for (let i = 0; i < smokeCount; i++) {
                const smMat = new THREE.SpriteMaterial({
                    map: this.smokeTex,
                    color: 0x2a2428,
                    transparent: true,
                    opacity: 0.35,
                    depthWrite: false,
                });
                const sm = new THREE.Sprite(smMat);
                const age = i / smokeCount;
                sm.position.set(x, y + 0.9 * scale + age * 2.2 * scale, z - 0.1);
                this.group.add(sm);
                this.smokeParticles.push({
                    sprite: sm,
                    mat: smMat,
                    ox: x,
                    oy: y + 0.75 * scale,
                    oz: z - 0.08,
                    scale,
                    age,
                    speed: 0.32 + Math.random() * 0.18,
                    phase: Math.random() * 6.28,
                });
            }
        }

        // Glowing hot ember coal bed at base
        const coal = new THREE.Mesh(
            new THREE.CircleGeometry(0.46 * scale, 12),
            new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.72,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            })
        );
        coal.rotation.x = -Math.PI / 2;
        coal.position.set(x, y + 0.03, z);
        this.group.add(coal);

        const light = new THREE.PointLight(colorHex, lightIntensity, 11 + scale * 6, 1.55);
        light.position.set(x, y + 0.85 * scale, z + 0.65);
        this.group.add(light);
        this.torchLights.push({ light, baseInt: lightIntensity, phase: x * 1.7 + z });

        // Rising incandescent sparks
        const sparkMat = new THREE.MeshBasicMaterial({ color: colorHex === 0x4cffb8 ? 0x9effe0 : 0xffcc58 });
        const sparkCount = scale >= 1.1 ? 8 : 4;
        for (let i = 0; i < sparkCount; i++) {
            const sp = new THREE.Mesh(new THREE.OctahedronGeometry(0.045 * Math.min(1.4, scale), 0), sparkMat);
            sp.position.set(x + (Math.random() - 0.5) * 0.65 * scale, y + 0.3 + Math.random() * 2.2 * scale, z + (Math.random() - 0.5) * 0.5 * scale);
            this.group.add(sp);
            this.embers.push({ mesh: sp, ox: x, oy: y, oz: z, maxH: y + 2.6 * scale, phase: Math.random() * 6.28 });
        }
    }

    /**
     * Roaring mid-scene environmental fire props (raided burning village crates/barrels,
     * medieval war bonfires, fortress fire-cauldrons, and eerie cursed graveyard braziers!).
     */
    addMidSceneFire(x, z, style = 'bonfire') {
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x26242c, roughness: 0.42, metalness: 0.86 });
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x3b2214, roughness: 0.92, metalness: 0.06 });
        const stoneMat = new THREE.MeshStandardMaterial({ color: 0x4a4850, roughness: 0.92 });

        if (style === 'village_fire') {
            // Raided burning wooden barrel + broken crate planks on fire!
            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.38, 0.86, 12), woodMat);
            barrel.position.set(x, 0.43, z);
            barrel.rotation.z = 0.12;
            barrel.castShadow = true;
            this.group.add(barrel);
            for (const hy of [0.22, 0.64]) {
                const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.028, 6, 14), ironMat);
                hoop.rotation.x = Math.PI / 2;
                hoop.position.set(x, hy, z);
                this.group.add(hoop);
            }
            const plank = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.24), woodMat);
            plank.position.set(x + 0.38, 0.12, z + 0.22);
            plank.rotation.y = 0.45;
            this.group.add(plank);
            this.addRealFire(x, 0.65, z, 1.38, 0xff7618, 34, true);
        } else if (style === 'fortress_brazier' || style === 'crypt_fire') {
            const isCrypt = style === 'crypt_fire';
            const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.62, 0.72, 8), isCrypt ? stoneMat : ironMat);
            pedestal.position.set(x, 0.36, z);
            pedestal.castShadow = true;
            const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.42, 0.38, 10), ironMat);
            basin.position.set(x, 0.86, z);
            basin.castShadow = true;
            this.group.add(pedestal, basin);
            this.addRealFire(x, 0.92, z, 1.42, isCrypt ? 0x4cffb8 : 0xff5414, 38, true);
        } else {
            // Stone-ringed medieval war bonfire with crossed charred logs
            for (let i = 0; i < 8; i++) {
                const a = (i / 8) * Math.PI * 2;
                const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), stoneMat);
                s.position.set(x + Math.cos(a) * 0.74, 0.13, z + Math.sin(a) * 0.74);
                this.group.add(s);
            }
            for (let i = 0; i < 3; i++) {
                const log = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.11, 1.25, 8), woodMat);
                log.position.set(x, 0.15, z);
                log.rotation.set(Math.PI / 2, 0, i * 1.05);
                this.group.add(log);
            }
            this.addRealFire(x, 0.16, z, 1.35, 0xff7818, 34, true);
        }
    }

    addTorch(x, z, colorHex) {
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x26242c, roughness: 0.40, metalness: 0.88 });
        const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.22, 1.55, 10), ironMat);
        stand.position.set(x, 0.78, z);
        stand.castShadow = true;
        this.group.add(stand);

        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.14, 0.30, 10), ironMat);
        bowl.position.set(x, 1.60, z);
        this.group.add(bowl);

        this.addRealFire(x, 1.66, z, 0.76, colorHex, 20, false);
    }

    addCampfire(x, z) {
        const stoneMat = new THREE.MeshStandardMaterial({ color: 0x525258, roughness: 0.9 });
        for (let i = 0; i < 9; i++) {
            const a = (i / 9) * Math.PI * 2;
            const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.26, 0), stoneMat);
            s.position.set(x + Math.cos(a) * 0.84, 0.15, z + Math.sin(a) * 0.84);
            this.group.add(s);
        }
        const logMat = new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.95 });
        for (let i = 0; i < 4; i++) {
            const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 1.38, 8), logMat);
            log.position.set(x, 0.18, z);
            log.rotation.set(Math.PI / 2, 0, i * 0.78);
            this.group.add(log);
        }
        this.addRealFire(x, 0.20, z, 1.65, 0xff7818, 52, true);
    }

    /**
     * Deadly recessed iron floor trap that telegraphs with a crimson warning glow
     * and then ERUPTS sharp steel spikes straight up from the ground!
     */
    addGroundSpikeTrap(x, z, phaseOffset = 0) {
        const trapRoot = new THREE.Group();
        trapRoot.position.set(x, 0, z);

        // Recessed iron-grate stone plate flush on road
        const baseMat = new THREE.MeshStandardMaterial({
            color: 0x222028,
            roughness: 0.72,
            metalness: 0.65,
        });
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.06, 1.25), baseMat);
        base.position.y = 0.015;
        base.receiveShadow = true;
        trapRoot.add(base);

        // Glowing crimson danger perimeter frame (pulses during WARN & UP)
        const warnMat = new THREE.MeshBasicMaterial({
            color: 0xff3018,
            transparent: true,
            opacity: 0.25,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const warnFrame = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.92, 4), warnMat);
        warnFrame.rotation.x = -Math.PI / 2;
        warnFrame.rotation.z = Math.PI / 4;
        warnFrame.scale.set(1.22, 0.90, 1);
        warnFrame.position.y = 0.052;
        trapRoot.add(warnFrame);

        // 9 Forged steel spikes that shoot up out of the grate
        const spikeGroup = new THREE.Group();
        const steelMat = new THREE.MeshStandardMaterial({
            color: 0xc8d2de,
            emissive: 0x260808,
            emissiveIntensity: 0.35,
            roughness: 0.26,
            metalness: 0.90,
        });
        const tipMat = new THREE.MeshStandardMaterial({
            color: 0x8e1818,
            roughness: 0.35,
            metalness: 0.72,
        });
        for (let gx = -1; gx <= 1; gx++) {
            for (let gz = -1; gz <= 1; gz++) {
                const sp = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.92, 6), steelMat);
                sp.position.set(gx * 0.46, 0.46, gz * 0.34);
                sp.castShadow = true;
                const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.09, 6), tipMat);
                collar.position.set(gx * 0.46, 0.04, gz * 0.34);
                spikeGroup.add(sp, collar);
            }
        }
        spikeGroup.position.y = -0.95;
        trapRoot.add(spikeGroup);
        this.group.add(trapRoot);

        this.spikeTraps.push({
            x,
            z,
            halfW: 0.88,
            halfD: 0.64,
            spikeGroup,
            warnMat,
            phaseOffset,
            state: 'DOWN',
            eruptedThisCycle: false,
            hitCooldowns: new WeakMap(),
        });
    }

    /**
     * Slanted night-storm rain streaks falling across the Cursed Graveyard.
     */
    addStormRain(startX, endX, count = 140) {
        const mat = new THREE.MeshBasicMaterial({
            color: 0x9ec8ff,
            transparent: true,
            opacity: 0.38,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });
        const geo = new THREE.BoxGeometry(0.025, 0.88, 0.025);
        for (let i = 0; i < count; i++) {
            const drop = new THREE.Mesh(geo, mat);
            drop.position.set(
                startX + Math.random() * (endX - startX),
                0.5 + Math.random() * 9.5,
                -4.4 + Math.random() * 8.2
            );
            drop.rotation.z = -0.18;
            this.group.add(drop);
            this.rainDrops.push({ mesh: drop, spd: 12 + Math.random() * 6 });
        }
    }

    /**
     * Spawns a dramatic jagged forked 3D electric lightning bolt flashing across the dark night sky!
     */
    spawnSkyLightningBolt(centerX) {
        const boltGroup = new THREE.Group();
        const bx = centerX + (Math.random() - 0.5) * 16;
        const bz = -4.62;
        const segments = 7;
        const coreMat = new THREE.MeshBasicMaterial({
            color: 0xebf8ff,
            transparent: true,
            opacity: 1.0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
        });
        const glowMat = new THREE.MeshBasicMaterial({
            color: 0x5cb8ff,
            transparent: true,
            opacity: 0.72,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
        });

        let px = bx;
        let py = 10.8;
        for (let s = 0; s < segments; s++) {
            const nx = px + (Math.random() - 0.5) * 1.4;
            const ny = py - (1.05 + Math.random() * 0.45);
            const dx = nx - px;
            const dy = ny - py;
            const len = Math.hypot(dx, dy);
            const ang = Math.atan2(dy, dx) - Math.PI / 2;

            const segCore = new THREE.Mesh(new THREE.BoxGeometry(0.11, len, 0.08), coreMat);
            segCore.position.set((px + nx) / 2, (py + ny) / 2, bz);
            segCore.rotation.z = ang;
            const segGlow = new THREE.Mesh(new THREE.BoxGeometry(0.36, len * 1.04, 0.08), glowMat);
            segGlow.position.set((px + nx) / 2, (py + ny) / 2, bz - 0.02);
            segGlow.rotation.z = ang;
            boltGroup.add(segCore, segGlow);

            // Fork branch partway down!
            if (s === 2 || s === 4) {
                const fx = nx + (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.random() * 1.1);
                const fy = ny - (1.2 + Math.random() * 0.8);
                const fLen = Math.hypot(fx - nx, fy - ny);
                const fAng = Math.atan2(fy - ny, fx - nx) - Math.PI / 2;
                const branch = new THREE.Mesh(new THREE.BoxGeometry(0.08, fLen, 0.08), coreMat);
                branch.position.set((nx + fx) / 2, (ny + fy) / 2, bz);
                branch.rotation.z = fAng;
                boltGroup.add(branch);
            }
            px = nx;
            py = ny;
        }
        this.group.add(boltGroup);
        this.lightningBolts.push({
            obj: boltGroup,
            coreMat,
            glowMat,
            life: 0.28,
            maxLife: 0.28,
        });
    }

    setBossSunset(enabled) {
        this.sunsetTarget = enabled;
    }

    update(dt, camX, callbacks = {}) {
        this.time += dt;

        // Moving shadow frustum & hero specular fill follow camera X cleanly
        this.sunLight.position.set(camX - 12, 22, 14);
        this.sunLight.target.position.set(camX, 0, 0);
        this.sunLight.target.updateMatrixWorld();
        if (this.heroFillLight) {
            this.heroFillLight.position.set(camX + 1.8, 4.2, 7.0);
        }

        // Flicker dynamic firelight pools
        for (const t of this.torchLights) {
            const f = 0.80 + 0.20 * Math.sin(this.time * 14 + t.phase) + 0.10 * Math.sin(this.time * 31 + t.phase);
            t.light.intensity = t.baseInt * f;
        }

        // Animate realistic rising, curling volumetric fire tongues!
        for (const fp of this.fireParticles) {
            fp.age += dt * fp.speed;
            if (fp.age >= 1.0) fp.age -= 1.0;
            const t = fp.age;
            const rise = t * 1.38 * fp.scale;
            const curlX = Math.sin(this.time * 7.5 + fp.phase + t * 5.0) * 0.18 * fp.scale * t + fp.sway * t;
            fp.sprite.position.set(fp.ox + curlX, fp.oy + 0.26 * fp.scale + rise, fp.oz);
            const w = (0.72 + (1 - t) * 0.42) * fp.scale;
            const h = (0.95 + Math.sin(t * Math.PI) * 0.65) * fp.scale;
            fp.sprite.scale.set(w, h, 1);
            fp.mat.opacity = Math.sin(t * Math.PI) * 0.94;
        }

        // Animate curling dark smoke wisps rising above mid-scene fires & campfires
        for (const sm of this.smokeParticles) {
            sm.age += dt * sm.speed;
            if (sm.age >= 1.0) sm.age -= 1.0;
            const t = sm.age;
            sm.sprite.position.set(
                sm.ox + Math.sin(this.time * 1.8 + sm.phase + t * 3.0) * 0.45 * sm.scale + t * 0.35,
                sm.oy + t * 2.8 * sm.scale,
                sm.oz
            );
            const sz = (0.7 + t * 1.45) * sm.scale;
            sm.sprite.scale.set(sz, sz, 1);
            sm.mat.opacity = Math.sin(t * Math.PI) * 0.34;
        }

        // Breathe volumetric god-rays
        for (const gr of this.godRays) {
            gr.mat.opacity = gr.baseOpacity * (0.82 + 0.18 * Math.sin(this.time * 1.1 + gr.phase));
        }

        // Drift sunlit dust motes / eerie graveyard wisps
        for (const m of this.motes) {
            m.mesh.position.y += dt * m.spd * 0.35;
            m.mesh.position.x = m.ox + Math.sin(this.time * 0.9 + m.phase) * 0.55;
            if (m.mesh.position.y > 6.4) m.mesh.position.y = 0.4;
        }

        // Rising incandescent fire sparks
        for (const e of this.embers) {
            e.mesh.position.y += dt * 1.55;
            e.mesh.position.x = e.ox + Math.sin(this.time * 3.8 + e.phase) * 0.48;
            const maxH = e.maxH || 3.6;
            const minH = (e.oy || 0.2) + 0.25;
            if (e.mesh.position.y > maxH) e.mesh.position.y = minH;
        }

        // Slanted driving night-storm rain
        for (const r of this.rainDrops) {
            r.mesh.position.y -= dt * r.spd;
            r.mesh.position.x -= dt * r.spd * 0.18;
            if (r.mesh.position.y < 0.05) {
                r.mesh.position.y = 9.5 + Math.random() * 1.5;
                r.mesh.position.x = camX + (Math.random() - 0.5) * 32;
            }
        }

        // Creepy Night Storm Live Forked Lightning + Sky Flash + Thunder!
        if (this.isNightStorm) {
            this.lightningTimer -= dt;
            if (this.lightningTimer <= 0) {
                this.lightningTimer = 2.6 + Math.random() * 3.8;
                this.lightningFlash = 1.0;
                this.spawnSkyLightningBolt(camX);
                if (Math.random() < 0.45) {
                    this.spawnSkyLightningBolt(camX + (Math.random() < 0.5 ? -5 : 5));
                }
                if (callbacks.onLightning) callbacks.onLightning();
            }
            if (this.lightningFlash > 0) {
                this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.6);
            }
        }
        for (let i = this.lightningBolts.length - 1; i >= 0; i--) {
            const b = this.lightningBolts[i];
            b.life -= dt;
            if (b.life <= 0) {
                this.group.remove(b.obj);
                this.lightningBolts.splice(i, 1);
            } else {
                const k = b.life / b.maxLife;
                b.coreMat.opacity = k;
                b.glowMat.opacity = k * 0.72;
            }
        }

        // Pop-Up Ground Spikes Cycle: DOWN (2.3s) -> WARN (0.85s) -> UP (1.15s)
        const CYCLE = 4.3;
        for (const trap of this.spikeTraps) {
            const localT = (this.time + trap.phaseOffset) % CYCLE;
            if (localT < 2.3) {
                trap.state = 'DOWN';
                trap.eruptedThisCycle = false;
                trap.spikeGroup.position.y += (-0.95 - trap.spikeGroup.position.y) * Math.min(1, dt * 12);
                trap.warnMat.opacity = 0.16;
                trap.warnMat.color.setHex(0x8a2818);
            } else if (localT < 3.15) {
                trap.state = 'WARN';
                const pulse = 0.5 + 0.5 * Math.sin(this.time * 32);
                trap.spikeGroup.position.y = -0.82 + pulse * 0.06; // Tip peeking & rattling!
                trap.warnMat.opacity = 0.45 + pulse * 0.52;
                trap.warnMat.color.setHex(0xff5218);
            } else {
                trap.state = 'UP';
                trap.spikeGroup.position.y += (0.0 - trap.spikeGroup.position.y) * Math.min(1, dt * 26);
                trap.warnMat.opacity = 0.90;
                trap.warnMat.color.setHex(0xff1c1c);
                if (!trap.eruptedThisCycle) {
                    trap.eruptedThisCycle = true;
                    if (Math.abs(trap.x - camX) < 13.5 && callbacks.onSpikeErupt) {
                        callbacks.onSpikeErupt(trap);
                    }
                }
            }
        }

        // Floating golden feathers (Stage 7 & 8)
        for (const f of this.feathers) {
            f.mesh.position.y -= dt * 0.75;
            f.mesh.position.x += Math.sin(this.time * 2.2 + f.phase) * dt * 0.9;
            f.mesh.rotation.z = Math.sin(this.time * 3 + f.phase) * 0.6;
            if (f.mesh.position.y < 0.2) f.mesh.position.y = 6.5;
        }

        // Rotating radiant Golden Axe above Death Adder's altar (Stage 9)
        if (this.goldenAxeProp) {
            this.goldenAxeProp.rotation.y += dt * 1.8;
            this.goldenAxeProp.position.y = 3.0 + Math.sin(this.time * 2.8) * 0.22;
        }

        // Dramatic crimson boss sunset shift + electric blue night lightning flashes!
        const flash = this.lightningFlash;
        const targetSun = flash > 0.05
            ? new THREE.Color(0xcce8ff)
            : this.sunsetTarget
                ? new THREE.Color(0xff7248)
                : this.baseSunColor;
        const targetBg = flash > 0.05
            ? new THREE.Color(0xffffff)
            : this.sunsetTarget
                ? new THREE.Color(0xff9278)
                : this.baseBackdropTint;
        this.sunLight.intensity = this.baseSunIntensity + flash * 4.8;
        this.sunLight.color.lerp(targetSun, Math.min(1, dt * (flash > 0.05 ? 24 : 1.6)));
        for (const mat of this.backdropMats) {
            mat.color.lerp(targetBg, Math.min(1, dt * (flash > 0.05 ? 24 : 1.6)));
        }
    }
}
