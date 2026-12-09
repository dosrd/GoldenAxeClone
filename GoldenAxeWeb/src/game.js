import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { SoundEngine } from './audio.js';
import { HeroVoiceEngine } from './voice.js';
import { SkyFirebird, preloadSkyBirdModel } from './skyBirds.js';
import { WildDog3D, preloadWildDogModels } from './wildDog.js';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { StageWorld3D, ROAD_MIN_X, ROAD_MAX_X, ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { VfxManager } from './vfx.js';
import { Fighter3D, loadCachedModel } from './fighter.js';
import {
    HEROES,
    ENEMY_ARCHETYPES,
    STAGES,
    MAX_ENERGY,
    ENERGY_PER_BAR,
    MELEE_DAMAGE,
    BOSS_GUARD_MIN_HP,
    getHeroMagicTier,
} from './stages.js';

class GoldenAxeWebGame {
    constructor() {
        this.canvas = document.getElementById('game-canvas');
        this.sound = new SoundEngine();
        this.voice = new HeroVoiceEngine((line) => this.showHeroSpeechBubble(line));
        this.retargeter = new MixamoAnimRetargeter();

        // Three.js Renderer + PBR Environment + 4× MSAA HalfFloat Selective Bloom
        // (Explicit MSAA render target fixes EffectComposer's default 0× AA jagged edges!)
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        this.renderer = new THREE.WebGLRenderer({
            canvas: this.canvas,
            antialias: true,
            powerPreference: 'high-performance',
        });
        this.renderer.setPixelRatio(pixelRatio);
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.18;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.2, 220);

        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        this.scene.environmentIntensity = 0.78;
        pmrem.dispose();

        let msaaTarget = null;
        try {
            if (this.renderer.capabilities.isWebGL2) {
                msaaTarget = new THREE.WebGLRenderTarget(
                    Math.max(1, Math.floor(window.innerWidth * pixelRatio)),
                    Math.max(1, Math.floor(window.innerHeight * pixelRatio)),
                    {
                        type: THREE.HalfFloatType,
                        samples: 4,
                    }
                );
            }
        } catch (err) {
            console.warn('MSAA HalfFloat render target unavailable, falling back:', err);
            msaaTarget = null;
        }
        this.composer = msaaTarget
            ? new EffectComposer(this.renderer, msaaTarget)
            : new EffectComposer(this.renderer);
        this.composer.setPixelRatio(pixelRatio);
        this.composer.setSize(window.innerWidth, window.innerHeight);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloomPass = new UnrealBloomPass(
            new THREE.Vector2(window.innerWidth, window.innerHeight),
            0.22,
            0.35,
            0.92
        );
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(new OutputPass());

        this.world = new StageWorld3D(this.scene);
        this.vfx = new VfxManager(this.scene);

        this.selectGroup = new THREE.Group();
        this.scene.add(this.selectGroup);
        this.playGroup = new THREE.Group();
        this.scene.add(this.playGroup);

        // Game state
        this.mode = 'LOADING';
        this.selectedHeroIdx = 0;
        this.selectFighters = [];
        this.heroPickTargets = [];
        this.selectRing = null;
        this.selectSpot = null;
        this.lastHeroPickIdx = -1;
        this.lastHeroPickTime = 0;

        this.stageIdx = 0;
        this.waveIdx = 0;
        this.waveActive = false;
        this.spawningWave = false;
        this.loadSeq = 0;
        this.waveLockX = ROAD_MAX_X;
        this.pendingReinforcements = [];
        this.spawningReinforcements = false;
        this.stageClearTimer = 0;
        this.dialogQueue = [];
        this.dialogAfter = null;

        this.player = null;
        this.enemies = [];
        this.skyBirds = [];
        this.wildDogs = [];
        this.villagers = [];
        this.villagerRoster = [];
        this.villagerNextIdx = 0;
        this.villagerSpawnTimer = 0;
        this.heroSpeechTimer = 0;
        // Authentic EnemiesManager.java 2-slot flanking system!
        this.leftAttacker = null;
        this.rightAttacker = null;

        this.hpBarEls = new Map();
        this.camX = 0;
        this.shakeTimer = 0;
        this.shakeMag = 0;
        this.hitStopTimer = 0;
        this.magicFreezeTimer = 0;

        // Run telemetry matching original Player.java Strength Rating
        this.score = 0;
        this.kills = 0;
        this.killsSinceHealthDrop = 0;
        this.magicUsed = 0;
        this.damageTaken = 0;
        this.usedLives = 1;
        this.comboCount = 0;
        this.comboDecayTimer = 0;

        // Keyboard & Mouse input state
        this.keys = new Set();
        this.lastTapDir = 0;
        this.lastTapTime = 0;
        this.isSprinting = false;

        this.raycaster = new THREE.Raycaster();
        this.mouseNdc = new THREE.Vector2();
        this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        this.mouseHitPt = new THREE.Vector3();
        this.mouseDown = false;
        this.mouseBlockHeld = false;
        this.mouseMoveTarget = null;
        this.mouseAttackTarget = null;
        this.mouseSprint = false;
        this.lastGroundClickTime = 0;

        this.clock = new THREE.Clock();
        this.projVec = new THREE.Vector3();

        this.bindDom();
        this.bindEvents();
        this.boot();
    }

    bindDom() {
        this.ui = {
            loading: document.getElementById('loading-screen'),
            loadingBar: document.getElementById('loading-bar-fill'),
            loadingLabel: document.getElementById('loading-label'),

            heroSelect: document.getElementById('hero-select-overlay'),
            heroCards: document.getElementById('hero-cards'),
            heroStartBtn: document.getElementById('btn-start-quest'),
            selectStageJump: document.getElementById('select-stage-jump'),

            hud: document.getElementById('game-hud'),
            heroPortrait: document.getElementById('hud-portrait'),
            heroName: document.getElementById('hud-hero-name'),
            heroLives: document.getElementById('hud-lives'),
            hpFill: document.getElementById('hud-hp-fill'),
            hpText: document.getElementById('hud-hp-text'),
            potionRow: document.getElementById('hud-potions'),
            magicLabel: document.getElementById('hud-magic-label'),
            magicRow: document.getElementById('hud-magic-row'),
            stageTitle: document.getElementById('hud-stage-title'),
            scoreVal: document.getElementById('hud-score'),
            comboBadge: document.getElementById('hud-combo'),
            goPrompt: document.getElementById('go-indicator'),
            banner: document.getElementById('center-banner'),
            stageSelectHud: document.getElementById('hud-stage-select'),
            muteBtn: document.getElementById('btn-mute'),
            voiceBtn: document.getElementById('btn-voice'),
            controlsBtn: document.getElementById('btn-controls'),
            heroMenuBtn: document.getElementById('btn-hero-menu'),
            blockBtn: document.getElementById('btn-block-hold'),
            speechBubble: document.getElementById('hero-speech-bubble'),

            bossBox: document.getElementById('boss-hud'),
            bossName: document.getElementById('boss-name'),
            bossFill: document.getElementById('boss-hp-fill'),

            worldBars: document.getElementById('world-hp-bars'),
            damageLayer: document.getElementById('damage-popups'),

            dialogOverlay: document.getElementById('dialog-overlay'),
            dialogSpeaker: document.getElementById('dialog-speaker'),
            dialogText: document.getElementById('dialog-text'),
            dialogBtn: document.getElementById('btn-dialog-next'),

            oldMapOverlay: document.getElementById('old-map-overlay'),
            oldMapTitle: document.getElementById('old-map-title'),
            oldMapText: document.getElementById('old-map-text'),
            oldMapTrail: document.getElementById('old-map-trail'),
            oldMapBtn: document.getElementById('btn-map-continue'),

            endOverlay: document.getElementById('end-overlay'),
            endTitle: document.getElementById('end-title'),
            endSubtitle: document.getElementById('end-subtitle'),
            endStats: document.getElementById('end-stats'),
            endGrade: document.getElementById('end-grade'),
            endPrimaryBtn: document.getElementById('btn-end-primary'),
            endHeroBtn: document.getElementById('btn-end-hero'),

            controlsModal: document.getElementById('controls-modal'),
            controlsClose: document.getElementById('btn-controls-close'),
        };

        for (const sel of [this.ui.selectStageJump, this.ui.stageSelectHud]) {
            sel.innerHTML = '';
            STAGES.forEach((st, idx) => {
                const opt = document.createElement('option');
                opt.value = String(idx);
                opt.textContent = st.title;
                sel.appendChild(opt);
            });
        }
    }

    bindEvents() {
        window.addEventListener('resize', () => {
            const w = window.innerWidth;
            const h = window.innerHeight;
            const pr = Math.min(window.devicePixelRatio || 1, 2);
            this.camera.aspect = w / h;
            this.camera.updateProjectionMatrix();
            this.renderer.setPixelRatio(pr);
            this.renderer.setSize(w, h);
            this.composer.setPixelRatio(pr);
            this.composer.setSize(w, h);
        });

        window.addEventListener('keydown', (e) => this.onKeyDown(e));
        window.addEventListener('keyup', (e) => this.onKeyUp(e));

        // Full Mouse Control on 3D Canvas (Hero Select clicking + In-Game move & combat!)
        this.canvas.addEventListener('pointerdown', (e) => this.onCanvasPointerDown(e));
        this.canvas.addEventListener('pointermove', (e) => this.onCanvasPointerMove(e));
        window.addEventListener('pointerup', () => {
            this.mouseDown = false;
        });
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

        // Click HUD magic potions/label to cast Hero Magic with mouse!
        if (this.ui.magicRow) {
            this.ui.magicRow.addEventListener('click', () => {
                this.sound.ensureContext();
                if (this.mode === 'PLAYING') this.castHeroMagic();
            });
        }

        this.ui.heroStartBtn.addEventListener('click', () => {
            this.sound.ensureContext();
            this.sound.playUi(680);
            const startIdx = parseInt(this.ui.selectStageJump.value, 10) || 0;
            this.startNewCampaign(startIdx);
        });

        this.ui.dialogBtn.addEventListener('click', () => this.advanceDialog());
        this.ui.oldMapBtn.addEventListener('click', () => this.proceedFromOldMap());

        this.ui.stageSelectHud.addEventListener('change', (e) => {
            const idx = parseInt(e.target.value, 10);
            e.target.blur();
            if (!Number.isNaN(idx)) {
                this.loadStage(idx, false);
            }
        });

        this.ui.muteBtn.addEventListener('click', () => {
            const muted = this.sound.toggleMute();
            this.ui.muteBtn.textContent = muted ? '🔇 Muted' : '🔊 Sound';
            this.ui.muteBtn.blur();
        });

        if (this.ui.voiceBtn) {
            this.ui.voiceBtn.addEventListener('click', () => {
                const on = this.voice.toggle();
                this.ui.voiceBtn.textContent = on ? '🗣 Voice' : '🤫 Quiet';
                this.ui.voiceBtn.blur();
            });
        }

        this.ui.controlsBtn.addEventListener('click', () => {
            this.ui.controlsModal.classList.toggle('hidden');
            this.ui.controlsBtn.blur();
        });
        this.ui.controlsClose.addEventListener('click', () => {
            this.ui.controlsModal.classList.add('hidden');
        });
        this.ui.heroMenuBtn.addEventListener('click', () => {
            this.ui.heroMenuBtn.blur();
            this.enterHeroSelect();
        });

        // Holdable Mouse HUD Block Button
        this.mouseBlockHeld = false;
        if (this.ui.blockBtn) {
            this.ui.blockBtn.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                this.sound.ensureContext();
                this.mouseBlockHeld = true;
            });
            const releaseBlock = () => {
                this.mouseBlockHeld = false;
            };
            this.ui.blockBtn.addEventListener('pointerup', releaseBlock);
            this.ui.blockBtn.addEventListener('pointerleave', releaseBlock);
            window.addEventListener('pointerup', releaseBlock);
        }

        this.ui.endPrimaryBtn.addEventListener('click', () => {
            if (this.mode === 'GAME_OVER') {
                this.savedHp = MAX_ENERGY;
                this.savedLives = 3;
                this.usedLives++;
                this.loadStage(this.stageIdx, false);
            } else {
                this.startNewCampaign(0);
            }
        });
        this.ui.endHeroBtn.addEventListener('click', () => this.enterHeroSelect());
    }

    async boot() {
        try {
            this.setLoading(0.05, 'Loading Mixamo motion-capture animations...');
            await this.retargeter.preloadAll((pct, name) => {
                this.setLoading(0.05 + pct * 0.65, `Retargeting mocap: ${name}`);
            });

            for (let i = 0; i < HEROES.length; i++) {
                this.setLoading(0.70 + (i / HEROES.length) * 0.28, `Forging hero: ${HEROES[i].name}`);
                await loadCachedModel(HEROES[i].model);
            }

            this.setLoading(1.0, 'Entering the Realm of Yuria...');
            await this.buildHeroSelectScene();
            this.ui.loading.classList.add('hidden');
            this.enterHeroSelect();
            this.loop();
        } catch (err) {
            console.error('Golden Axe boot failed:', err);
            this.ui.loadingLabel.textContent = `Load error: ${err.message}`;
        }
    }

    setLoading(ratio, text) {
        this.ui.loadingBar.style.width = `${Math.round(ratio * 100)}%`;
        this.ui.loadingLabel.textContent = text;
    }

    // =========================================================================
    // =========================================================================
    // 3D ANCIENT HALL OF CHAMPIONS — HERO SELECT SHOWCASE
    // =========================================================================
    getHeroSelectXs() {
        return [-3.75, -1.25, 1.25, 3.75];
    }

    async buildHeroSelectScene() {
        this.selectGroup.clear();
        this.selectFighters = [];
        this.heroPickTargets = [];
        this.selectHallFires = [];
        this.selectHallMotes = [];
        this.selectHallLights = [];

        const xs = this.getHeroSelectXs();
        const texLoader = new THREE.TextureLoader();

        // 1. Razor-Sharp Un-Fogged HD Hand-Painted Ancient Hall of Champions Backdrop!
        const hallTex = texLoader.load('assets/textures/bg_hero_hall_hd.png', (t) => {
            t.needsUpdate = true;
        });
        hallTex.colorSpace = THREE.SRGBColorSpace;
        hallTex.anisotropy = 16;
        const hallWall = new THREE.Mesh(
            new THREE.PlaneGeometry(25.5, 14.3),
            new THREE.MeshBasicMaterial({ map: hallTex, fog: false })
        );
        hallWall.position.set(0, 4.45, -5.8);
        this.selectGroup.add(hallWall);

        // 2. Ancient Bump-Mapped Stone Temple Flagstone Floor + Crimson Royal Carpet Runner!
        const floorTex = this.world.cloneManagedTex(this.world.cobbleTex);
        floorTex.repeat.set(5.5, 3.4);
        const floorBump = this.world.cloneManagedTex(this.world.cobbleBump);
        floorBump.repeat.set(5.5, 3.4);
        const floor = new THREE.Mesh(
            new THREE.PlaneGeometry(24, 15),
            new THREE.MeshStandardMaterial({
                map: floorTex,
                bumpMap: floorBump,
                bumpScale: 0.14,
                color: 0x6c6056,
                roughness: 0.62,
                metalness: 0.18,
            })
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.set(0, 0, 1.0);
        floor.receiveShadow = true;
        this.selectGroup.add(floor);

        // Royal crimson-and-gold woven carpet beneath the 4 champion pedestals
        const carpet = new THREE.Mesh(
            new THREE.PlaneGeometry(11.6, 3.5),
            new THREE.MeshStandardMaterial({ color: 0x6e0e18, roughness: 0.86, metalness: 0.12 })
        );
        carpet.rotation.x = -Math.PI / 2;
        carpet.position.set(0, 0.012, 0.25);
        carpet.receiveShadow = true;
        this.selectGroup.add(carpet);

        const goldTrimMat = new THREE.MeshStandardMaterial({ color: 0xf4c446, roughness: 0.24, metalness: 0.90 });
        for (const tz of [-1.45, 1.95]) {
            const trim = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 0.14), goldTrimMat);
            trim.rotation.x = -Math.PI / 2;
            trim.position.set(0, 0.016, tz);
            this.selectGroup.add(trim);
        }

        // 3. Flanking Forged-Iron Ancient Hall Fire Braziers with Real Animated Volumetric Flames!
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x26242c, roughness: 0.36, metalness: 0.88 });
        for (const bx of [-6.0, 6.0]) {
            const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.48, 1.25, 10), ironMat);
            base.position.set(bx, 0.62, -1.6);
            base.castShadow = true;
            const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.28, 0.34, 12), ironMat);
            bowl.position.set(bx, 1.38, -1.6);
            bowl.castShadow = true;
            this.selectGroup.add(base, bowl);

            for (let f = 0; f < 6; f++) {
                const fMat = new THREE.SpriteMaterial({
                    map: this.world.fireTex,
                    color: f % 2 === 0 ? 0xffe296 : 0xff7820,
                    transparent: true,
                    opacity: 0.9,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false,
                });
                const sp = new THREE.Sprite(fMat);
                const ox = bx + (Math.random() - 0.5) * 0.28;
                const oz = -1.6 + (Math.random() - 0.5) * 0.24;
                this.selectGroup.add(sp);
                this.selectHallFires.push({
                    sprite: sp,
                    mat: fMat,
                    ox,
                    oy: 1.48,
                    oz,
                    age: Math.random(),
                    speed: 1.2 + Math.random() * 0.6,
                    phase: Math.random() * 6.28,
                });
            }
            const bLight = new THREE.PointLight(0xff8424, 34, 16, 1.45);
            bLight.position.set(bx, 2.35, -0.8);
            this.selectGroup.add(bLight);
            this.selectHallLights.push({ light: bLight, baseInt: 34, phase: bx });
        }

        // 4. Diagonal Volumetric Cathedral Sunbeams + Drifting Golden Hall Dust Motes
        for (let b = 0; b < 3; b++) {
            const beam = new THREE.Mesh(
                new THREE.PlaneGeometry(3.8, 13.5),
                new THREE.MeshBasicMaterial({
                    map: this.world.godRayTex,
                    color: 0xffefc4,
                    transparent: true,
                    opacity: 0.22,
                    blending: THREE.AdditiveBlending,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                    fog: false,
                })
            );
            beam.position.set(-2.5 + b * 2.8, 5.8, -3.5);
            beam.rotation.z = -0.38;
            this.selectGroup.add(beam);
        }

        const moteGeo = new THREE.OctahedronGeometry(0.042, 0);
        const moteMat = new THREE.MeshBasicMaterial({
            color: 0xffe8a0,
            transparent: true,
            opacity: 0.72,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });
        for (let m = 0; m < 36; m++) {
            const ms = new THREE.Mesh(moteGeo, moteMat);
            const ox = (Math.random() - 0.5) * 14;
            const oy = 0.4 + Math.random() * 5.2;
            const oz = -3.8 + Math.random() * 6.5;
            ms.position.set(ox, oy, oz);
            this.selectGroup.add(ms);
            this.selectHallMotes.push({ mesh: ms, ox, oy, phase: Math.random() * 6.28, spd: 0.35 + Math.random() * 0.55 });
        }

        // 5. Golden Active Champion Selection Ring & Overhead Hero Spotlight
        this.selectRing = new THREE.Mesh(
            new THREE.RingGeometry(0.86, 1.14, 36),
            new THREE.MeshBasicMaterial({
                color: 0xffb830,
                transparent: true,
                opacity: 0.94,
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
            })
        );
        this.selectRing.rotation.x = -Math.PI / 2;
        this.selectRing.position.set(xs[0], 0.23, 0.55);
        this.selectGroup.add(this.selectRing);

        this.selectSpot = new THREE.SpotLight(0xffe4b0, 56, 22, Math.PI / 4.2, 0.45, 1.25);
        this.selectSpot.position.set(xs[0], 6.8, 4.8);
        this.selectSpot.castShadow = true;
        this.selectGroup.add(this.selectSpot);
        this.selectGroup.add(this.selectSpot.target);

        this.ui.heroCards.innerHTML = '';

        // 6. Sculpted Stone & Gold-Rimmed Champion Pedestals for all 4 Heroes!
        const stonePedMat = new THREE.MeshStandardMaterial({ color: 0x4b433b, roughness: 0.72, metalness: 0.22 });
        for (let i = 0; i < HEROES.length; i++) {
            const h = HEROES[i];
            const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.10, 0.24, 24), stonePedMat);
            ped.position.set(xs[i], 0.12, 0);
            ped.receiveShadow = true;
            ped.userData.heroIdx = i;
            this.selectGroup.add(ped);
            this.heroPickTargets.push(ped);

            const pedRim = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.036, 10, 28), goldTrimMat);
            pedRim.rotation.x = Math.PI / 2;
            pedRim.position.set(xs[i], 0.23, 0);
            this.selectGroup.add(pedRim);

            const pickHitbox = new THREE.Mesh(
                new THREE.CylinderGeometry(1.02, 1.02, 2.9, 12),
                new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
            );
            pickHitbox.position.set(xs[i], 1.55, 0.2);
            pickHitbox.userData.heroIdx = i;
            this.selectGroup.add(pickHitbox);
            this.heroPickTargets.push(pickHitbox);

            const sceneRoot = await loadCachedModel(h.model);
            const f = new Fighter3D(sceneRoot, this.retargeter, {
                name: h.name,
                role: 'player',
                scale: h.scale,
                hp: MAX_ENERGY,
                gearPreset: h.gearPreset,
                tint: h.tint || null,
                isArcherHero: Boolean(h.isArcherHero),
                renderer: this.renderer,
            });
            const baseYaw = h.selectBaseYaw || 0;
            f.setPosition(xs[i], 0.24, 0);
            f.currentYaw = baseYaw;
            f.root.rotation.y = baseYaw;
            f.selectPose = h.selectPose || 'Idle';
            f.selectBaseYaw = baseYaw;
            f.playAnim(f.selectPose, true, 1.0, 0.0);
            f.mixer.update(i * 0.35);
            if (!f.isArcherHero && f.heroSword && f.hipScabbardSword) {
                f.setSwordSheathed(true);
            }
            this.selectGroup.add(f.root);
            this.selectFighters.push(f);

            const maxTier = h.magicTiers[h.magicTiers.length - 1];
            const card = document.createElement('button');
            card.className = 'hero-card';
            card.dataset.idx = String(i);
            card.innerHTML = `
                <div class="hero-card-name">${h.name}</div>
                <div class="hero-card-sub">${h.subtitle}</div>
                <div class="hero-card-stats">
                    <span>${h.isArcherHero ? '🏹 RANGED' : '⚔ MELEE'}</span>
                    <span>✦ ${h.maxPotions} PEND</span>
                    <span>🔥 ${maxTier.damage} DMG</span>
                </div>
            `;
            card.addEventListener('click', () => {
                this.sound.ensureContext();
                this.selectHero(i);
            });
            card.addEventListener('dblclick', () => {
                this.sound.ensureContext();
                this.selectHero(i);
                const startIdx = parseInt(this.ui.selectStageJump.value, 10) || 0;
                this.startNewCampaign(startIdx);
            });
            this.ui.heroCards.appendChild(card);
        }
    }

    enterHeroSelect() {
        this.mode = 'HERO_SELECT';
        this.sound.stopBgm();
        this.clearGameplayEntities();
        this.world.clear();
        this.vfx.clear();

        this.scene.background = new THREE.Color(0x161218);
        this.scene.fog = new THREE.FogExp2(0x18131a, 0.012);
        this.world.sunLight.color.setHex(0xffe0b2);
        this.world.sunLight.intensity = 2.35;
        this.world.sunLight.position.set(4, 14, 12);
        this.world.sunLight.target.position.set(0, 1.3, 0);
        this.world.sunLight.target.updateMatrixWorld();

        this.selectGroup.visible = true;
        this.playGroup.visible = false;

        this.camera.position.set(0, 2.85, 10.1);
        this.camera.lookAt(0, 1.48, -0.4);

        this.ui.heroSelect.classList.remove('hidden');
        this.ui.hud.classList.add('hidden');
        this.ui.dialogOverlay.classList.add('hidden');
        this.ui.oldMapOverlay.classList.add('hidden');
        this.ui.endOverlay.classList.add('hidden');
        this.ui.bossBox.classList.add('hidden');
        this.ui.goPrompt.classList.add('hidden');

        this.selectHero(this.selectedHeroIdx, false);
    }

    selectHero(idx, flourish = true) {
        this.selectedHeroIdx = ((idx % HEROES.length) + HEROES.length) % HEROES.length;
        this.sound.playUi(480 + this.selectedHeroIdx * 100);

        const cards = this.ui.heroCards.querySelectorAll('.hero-card');
        cards.forEach((c, i) => c.classList.toggle('selected', i === this.selectedHeroIdx));

        const xs = this.getHeroSelectXs();
        const hero = HEROES[this.selectedHeroIdx];
        this.selectRing.material.color.set(hero.accentColor);

        this.selectFighters.forEach((f, i) => {
            const active = i === this.selectedHeroIdx;
            f.pos.z = active ? 0.65 : -0.25;
            f.root.position.set(xs[i], 0.24, f.pos.z);
            const poseName = f.selectPose || 'Idle';
            if (active && flourish) {
                if (!f.isArcherHero && f.heroSword && f.hipScabbardSword) f.setSwordSheathed(false);
                f.playAnim(f.isArcherHero ? 'BowShoot' : 'Attack1', false, 1.30, 0.08);
                setTimeout(() => {
                    if (this.mode === 'HERO_SELECT' && this.selectedHeroIdx === i) {
                        if (!f.isArcherHero && f.heroSword && f.hipScabbardSword) f.setSwordSheathed(true);
                        f.playAnim(poseName, true, 1.0, 0.16);
                    }
                }, 720);
            } else {
                if (!f.isArcherHero && f.heroSword && f.hipScabbardSword) f.setSwordSheathed(true);
                f.playAnim(poseName, true, 1.0, 0.14);
            }
        });
    }

    // =========================================================================
    // CAMPAIGN & STAGE LIFECYCLE
    // =========================================================================
    startNewCampaign(startStageIdx = 0) {
        const heroDef = HEROES[this.selectedHeroIdx];
        this.score = 0;
        this.kills = 0;
        this.killsSinceHealthDrop = 0;
        this.magicUsed = 0;
        this.damageTaken = 0;
        this.usedLives = 1;
        this.comboCount = 0;
        // Original Stage.java starts each hero with 1 magic potion & 3 lives × 80 HP
        this.savedPotions = heroDef.startPotions;
        this.savedLives = 3;
        this.savedHp = MAX_ENERGY;
        this.loadStage(startStageIdx, false);
    }

    async loadStage(stageIndex, showOldMap = true) {
        const myToken = ++this.loadSeq;
        this.stageIdx = Math.max(0, Math.min(STAGES.length - 1, stageIndex));
        const stageDef = STAGES[this.stageIdx];

        // Synchronously leave STAGE_CLEAR / OLD_MAP immediately so updateGameplay
        // can NEVER re-trigger advanceToNextStage() while models are loading!
        this.mode = 'STAGE_LOADING';
        this.stageClearTimer = 0;
        this.spawningWave = false;
        this.spawningReinforcements = false;
        this.mouseDown = false;
        this.mouseBlockHeld = false;
        this.mouseMoveTarget = null;
        this.mouseAttackTarget = null;
        this.mouseSprint = false;
        this.canvas.style.cursor = 'default';

        this.ui.heroSelect.classList.add('hidden');
        this.ui.endOverlay.classList.add('hidden');
        this.ui.dialogOverlay.classList.add('hidden');
        this.ui.oldMapOverlay.classList.add('hidden');
        this.ui.hud.classList.remove('hidden');
        this.ui.stageSelectHud.value = String(this.stageIdx);

        if (showOldMap && stageDef.oldMapBefore) {
            this.showOldMap(stageDef);
            return;
        }

        try {
            this.selectGroup.visible = false;
            this.playGroup.visible = true;
            this.clearGameplayEntities();
            this.vfx.clear();

            this.world.buildForStage(stageDef);
            this.sound.startBgm(stageDef.bgm || 'wilderness');

            const heroDef = HEROES[this.selectedHeroIdx];
            const heroModel = await loadCachedModel(heroDef.model);
            if (myToken !== this.loadSeq) return;

            this.player = new Fighter3D(heroModel, this.retargeter, {
                name: heroDef.name,
                role: 'player',
                scale: heroDef.scale,
                hp: MAX_ENERGY,
                damage: MELEE_DAMAGE,
                potions: Math.min(heroDef.maxPotions, this.savedPotions ?? heroDef.startPotions),
                maxPotions: heroDef.maxPotions,
                speed: heroDef.speed,
                runSpeed: heroDef.runSpeed,
                gearPreset: heroDef.gearPreset,
                tint: heroDef.tint || null,
                isArcherHero: Boolean(heroDef.isArcherHero),
                renderer: this.renderer,
            });
            this.player.hp = Math.max(ENERGY_PER_BAR * 2, Math.min(MAX_ENERGY, this.savedHp ?? MAX_ENERGY));
            this.player.lives = Math.max(1, this.savedLives ?? 3);
            this.player.setPosition(stageDef.isBonus ? -2.2 : -2.5, 0, stageDef.isBonus ? 0.6 : 0.2);
            this.player.setFacingInstant(true);
            this.playGroup.add(this.player.root);

            this.stageMinX = stageDef.minX ?? ROAD_MIN_X;
            this.stageMaxX = stageDef.maxX ?? ROAD_MAX_X;
            this.camX = 0;
            this.waveIdx = 0;
            this.waveActive = false;
            this.pendingReinforcements = [];
            this.spawningReinforcements = false;
            this.leftAttacker = null;
            this.rightAttacker = null;
            this.waveLockX = stageDef.waves.length > 0 ? stageDef.waves[0].lockX : this.stageMaxX;
            this.magicFreezeTimer = 0;
            this.ui.bossBox.classList.add('hidden');
            this.ui.goPrompt.classList.add('hidden');
            this.ui.stageTitle.textContent = stageDef.title;
            this.updatePlayerHud();

            // Preload every enemy & reinforcement model needed in this stage
            this.showBanner(`LOADING ${stageDef.title}...`, 4.0);
            const neededModels = new Set();
            const collectSpec = (spec) => {
                const key = typeof spec === 'string' ? spec : spec.key;
                const arch = ENEMY_ARCHETYPES[key];
                if (arch) neededModels.add(arch.model);
            };
            for (const w of stageDef.waves) {
                w.enemies.forEach(collectSpec);
                if (w.reinforcements) {
                    for (const batch of w.reinforcements) batch.forEach(collectSpec);
                }
            }
            if (stageDef.theme === 'village') {
                for (const vUrl of [
                    'assets/models/Timmy.glb',
                    'assets/models/Aj.glb',
                    'assets/models/Amy.glb',
                    'assets/models/Sophie.glb',
                    'assets/models/Claire.glb',
                    'assets/models/Elizabeth.glb',
                    'assets/models/Peasant_Girl.glb',
                    'assets/models/Remy.glb',
                    'assets/models/Alex.glb',
                    'assets/models/Peasant_Man.glb',
                ]) {
                    neededModels.add(vUrl);
                }
            }
            const loadTasks = [...neededModels].map((url) => loadCachedModel(url));
            if (stageDef.skyBirds > 0) loadTasks.push(preloadSkyBirdModel());
            loadTasks.push(preloadWildDogModels());
            await Promise.all(loadTasks);
            if (myToken !== this.loadSeq) return;

            if (stageDef.theme === 'village') {
                await this.spawnVillageTownsfolk(myToken);
                if (myToken !== this.loadSeq) return;
            }

            if (stageDef.introDialog && stageDef.introDialog.length > 0) {
                this.showDialog(heroDef.name, stageDef.introDialog, async () => {
                    if (myToken !== this.loadSeq) return;
                    this.mode = 'PLAYING';
                    this.showBanner(stageDef.title, 2.0);
                    await this.triggerWaveIfReady(true);
                });
            } else {
                this.mode = 'PLAYING';
                this.showBanner(stageDef.title, 2.0);
                this.voice.trigger(heroDef, 'start', { priority: true });
                await this.triggerWaveIfReady(true);
            }
        } catch (err) {
            console.error('Failed to load stage:', stageDef.title, err);
            this.showBanner(`STAGE LOAD ERROR: ${err.message}`, 5.0);
        }
    }

    showOldMap(stageDef) {
        this.mode = 'OLD_MAP';
        this.ui.oldMapTitle.textContent = `EXPEDITION CHAPTER ${Math.ceil(stageDef.num / 2)} — RESCUE OF ZIKLAG`;
        this.ui.oldMapText.textContent = stageDef.oldMapBefore;

        const landmarks = [
            { name: 'Outskirts of Ziklag', stage: 1 },
            { name: 'Raided Village', stage: 2 },
            { name: 'Cursed Graveyard', stage: 4 },
            { name: 'Sea Crossing', stage: 5 },
            { name: 'Raider Fortress', stage: 7 },
            { name: 'Sky Ridge', stage: 9 },
            { name: "Warlord's Citadel", stage: 10 },
        ];
        this.ui.oldMapTrail.innerHTML = landmarks
            .map((lm) => {
                const cls = stageDef.num > lm.stage ? 'done' : stageDef.num === lm.stage ? 'current' : '';
                return `<span class="map-node ${cls}">${lm.name}</span>`;
            })
            .join('<span class="map-arrow">➜</span>');

        this.ui.oldMapOverlay.classList.remove('hidden');
        this.ui.oldMapBtn.blur();
    }

    proceedFromOldMap() {
        if (this.mode !== 'OLD_MAP') return;
        this.mode = 'STAGE_LOADING'; // Immediately guard against double Enter + button click!
        this.sound.playUi(620);
        this.ui.oldMapBtn.blur();
        this.ui.oldMapOverlay.classList.add('hidden');
        this.loadStage(this.stageIdx, false);
    }

    showDialog(speaker, lines, onDone) {
        this.mode = 'DIALOG';
        this.dialogQueue = [...lines];
        this.dialogAfter = onDone;
        this.ui.dialogSpeaker.textContent = speaker;
        this.ui.dialogText.textContent = this.dialogQueue.shift();
        this.ui.dialogOverlay.classList.remove('hidden');
    }

    advanceDialog() {
        if (this.mode !== 'DIALOG') return;
        this.sound.playUi(560);
        if (this.dialogQueue.length > 0) {
            this.ui.dialogText.textContent = this.dialogQueue.shift();
        } else {
            this.ui.dialogOverlay.classList.add('hidden');
            const cb = this.dialogAfter;
            this.dialogAfter = null;
            if (cb) cb();
        }
    }

    clearGameplayEntities() {
        while (this.playGroup.children.length > 0) {
            this.playGroup.remove(this.playGroup.children[0]);
        }
        this.player = null;
        this.enemies = [];
        this.skyBirds = [];
        this.wildDogs = [];
        this.villagers = [];
        this.villagerRoster = [];
        this.villagerNextIdx = 0;
        this.villagerSpawnTimer = 0;
        this.leftAttacker = null;
        this.rightAttacker = null;
        this.heroSpeechTimer = 0;
        if (this.ui.speechBubble) this.ui.speechBubble.classList.add('hidden');
        this.ui.worldBars.innerHTML = '';
        this.ui.damageLayer.innerHTML = '';
        this.hpBarEls.clear();
    }

    // =========================================================================
    // WAVE & REINFORCEMENT SPAWNING (Faithful to stage_1..9.inf)
    // =========================================================================
    async spawnEnemyBatch(specs) {
        const myToken = this.loadSeq;
        for (let i = 0; i < specs.length; i++) {
            const spec = specs[i];
            const key = typeof spec === 'string' ? spec : spec.key;
            const customItems = typeof spec === 'object' ? spec.items : undefined;
            const arch = ENEMY_ARCHETYPES[key];
            if (!arch) continue;

            const model = await loadCachedModel(arch.model);
            if (myToken !== this.loadSeq) return;
            // First enemy approaches from right, alternating sides on larger squads
            const side = i % 2 === 0 ? 1 : -1;
            const stageDef = STAGES[this.stageIdx];
            const spawnX = stageDef && stageDef.isBonus
                ? side * (6.2 + Math.floor(i / 2) * 1.4)
                : side > 0
                    ? Math.min(this.stageMaxX - 1, this.waveLockX + 6.8 + Math.floor(i / 2) * 1.6)
                    : Math.max(this.stageMinX + 1.5, this.waveLockX - 8.4 - Math.floor(i / 2) * 1.5);
            const spawnZ = ((i % 3) - 1) * 1.45;

            const enemy = new Fighter3D(model, this.retargeter, {
                ...arch,
                itemCount: customItems ?? arch.itemCount,
                flankSide: side,
                renderer: this.renderer,
            });
            enemy.setPosition(spawnX, 0, spawnZ);
            enemy.setFacingInstant(spawnX < (this.player ? this.player.pos.x : this.waveLockX));
            this.playGroup.add(enemy.root);
            this.enemies.push(enemy);
            this.createEnemyHpBar(enemy);

            // Houndmasters arrive accompanied by a pack of ferocious Wild Dogs / Hellhounds!
            if (enemy.spawnsDogs > 0 && !enemy.dogsSpawned) {
                enemy.dogsSpawned = true;
                this.spawnWildDogs(spawnX, spawnZ, enemy.spawnsDogs, enemy.dogVariant);
            }
        }
    }

    spawnWildDogs(originX, originZ, count = 2, variant = 'dire') {
        const isHell = variant === 'hellhound';
        this.sound.playDogBark();
        this.showBanner(isHell ? '🔥 HELLHOUNDS UNLEASHED!' : '🐺 WILD WAR DOGS ATTACK!', 1.5);
        for (let d = 0; d < count; d++) {
            const dx = originX + (d % 2 === 0 ? -1.4 : 1.4);
            const dz = Math.max(ROAD_MIN_Z + 0.4, Math.min(ROAD_MAX_Z - 0.4, originZ + (d === 0 ? -0.9 : 0.9)));
            const dog = new WildDog3D(dx, dz, variant);
            this.playGroup.add(dog.root);
            this.wildDogs.push(dog);
            this.createEnemyHpBar(dog);
        }
    }

    async triggerWaveIfReady(forceFirst = false) {
        const stageDef = STAGES[this.stageIdx];
        if (!stageDef || this.waveActive || this.spawningWave || this.waveIdx >= stageDef.waves.length) return;
        const wave = stageDef.waves[this.waveIdx];
        const startImmediate = forceFirst && wave.lockX <= 8;
        if (!startImmediate && this.player.pos.x < wave.lockX - 6.0) {
            this.ui.goPrompt.classList.remove('hidden');
            return;
        }

        const myToken = this.loadSeq;
        this.waveActive = true;
        this.spawningWave = true;
        this.waveLockX = wave.lockX;
        this.pendingReinforcements = wave.reinforcements ? wave.reinforcements.map((b) => [...b]) : [];
        this.spawningReinforcements = false;
        this.ui.goPrompt.classList.add('hidden');

        if (wave.bossMood) {
            this.world.setBossSunset(true);
            this.sound.startBgm('boss');
            this.showBanner(wave.bossBanner || 'BOSS BATTLE!', 2.6);
            this.voice.trigger(HEROES[this.selectedHeroIdx], 'boss', { priority: true });
        }

        // Spawn aerial Sky Firebirds in advanced stages (5, 7, 9) on combat waves!
        const maxBirds = stageDef.skyBirds || 0;
        const isThiefOnlyWave = wave.enemies.every((sp) => typeof sp === 'object' && sp.key.startsWith('thief_'));
        if (maxBirds > 0 && !isThiefOnlyWave && this.skyBirds.length < maxBirds && (this.waveIdx % 2 === 0 || wave.bossMood)) {
            const toSpawn = Math.min(maxBirds - this.skyBirds.length, wave.bossMood ? maxBirds : 1);
            for (let b = 0; b < toSpawn; b++) {
                const bx = this.waveLockX + (b === 0 ? 5.5 : -5.5);
                const bz = b === 0 ? -0.8 : 0.9;
                const bird = new SkyFirebird(bx, bz);
                this.playGroup.add(bird.root);
                this.skyBirds.push(bird);
                this.createEnemyHpBar(bird);
            }
            this.sound.playBirdScreech();
        }

        try {
            await this.spawnEnemyBatch(wave.enemies);
        } finally {
            if (myToken === this.loadSeq) {
                this.spawningWave = false;
            }
        }
    }

    createEnemyHpBar(enemy) {
        const wrap = document.createElement('div');
        wrap.className = `enemy-float-bar ${enemy.isBoss || enemy.role === 'mini_boss' ? 'is-boss' : ''}`;
        wrap.innerHTML = `
            <div class="efb-name">${enemy.name}</div>
            <div class="efb-track"><div class="efb-fill"></div></div>
        `;
        this.ui.worldBars.appendChild(wrap);
        this.hpBarEls.set(enemy, {
            wrap,
            nameEl: wrap.querySelector('.efb-name'),
            fill: wrap.querySelector('.efb-fill'),
        });
    }

    spawnDamagePopup(worldPos, text, cls = 'dmg-enemy') {
        const p = worldPos.clone();
        p.y += 2.25;
        p.project(this.camera);
        if (p.z > 1) return;

        const sx = (p.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-p.y * 0.5 + 0.5) * window.innerHeight;
        const el = document.createElement('div');
        el.className = `dmg-popup ${cls}`;
        el.textContent = text;
        el.style.left = `${sx + (Math.random() - 0.5) * 26}px`;
        el.style.top = `${sy}px`;
        this.ui.damageLayer.appendChild(el);
        setTimeout(() => el.remove(), 820);
    }

    showBanner(text, durationSec = 2.0) {
        this.ui.banner.textContent = text;
        this.ui.banner.classList.remove('hidden');
        clearTimeout(this.bannerTimer);
        this.bannerTimer = setTimeout(() => {
            this.ui.banner.classList.add('hidden');
        }, durationSec * 1000);
    }

    showHeroSpeechBubble(text) {
        if (!this.ui.speechBubble) return;
        this.ui.speechBubble.textContent = `“${text}”`;
        this.ui.speechBubble.classList.remove('hidden');
        this.heroSpeechTimer = 2.7;
    }

    // =========================================================================
    // INPUT HANDLING (Arrows + A Attack, S/Space Jump, D Magic, F Spin)
    // =========================================================================
    onKeyDown(e) {
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
            e.preventDefault();
        }
        this.sound.ensureContext();

        if (e.code === 'F1') {
            e.preventDefault();
            this.ui.controlsModal.classList.toggle('hidden');
            return;
        }
        if (e.code === 'KeyM') {
            const muted = this.sound.toggleMute();
            this.ui.muteBtn.textContent = muted ? '🔇 Muted' : '🔊 Sound';
            return;
        }
        if (e.code === 'KeyV') {
            const on = this.voice.toggle();
            if (this.ui.voiceBtn) this.ui.voiceBtn.textContent = on ? '🗣 Voice' : '🤫 Quiet';
            return;
        }
        if (e.code === 'F2' && this.mode !== 'LOADING' && this.mode !== 'HERO_SELECT') {
            e.preventDefault();
            this.loadStage(this.stageIdx, false);
            return;
        }
        if (e.code === 'F3' && this.mode !== 'LOADING') {
            e.preventDefault();
            this.enterHeroSelect();
            return;
        }

        if (this.mode === 'HERO_SELECT') {
            if (e.code === 'ArrowLeft') this.selectHero(this.selectedHeroIdx - 1);
            else if (e.code === 'ArrowRight') this.selectHero(this.selectedHeroIdx + 1);
            else if (['Enter', 'Space', 'KeyA'].includes(e.code)) {
                e.preventDefault();
                const startIdx = parseInt(this.ui.selectStageJump.value, 10) || 0;
                this.startNewCampaign(startIdx);
            }
            return;
        }
        if (this.mode === 'OLD_MAP') {
            if (['Enter', 'Space', 'KeyA'].includes(e.code)) {
                e.preventDefault();
                this.proceedFromOldMap();
            }
            return;
        }
        if (this.mode === 'DIALOG') {
            if (['Enter', 'Space', 'KeyA'].includes(e.code)) {
                e.preventDefault();
                this.advanceDialog();
            }
            return;
        }
        if (this.mode === 'GAME_OVER' || this.mode === 'VICTORY') {
            if (e.code === 'Enter' || e.code === 'Space') {
                e.preventDefault();
                this.ui.endPrimaryBtn.click();
            }
            return;
        }
        if (this.mode !== 'PLAYING' || !this.player) return;

        if (!e.repeat && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
            const dir = e.code === 'ArrowRight' ? 1 : -1;
            const now = performance.now();
            if (dir === this.lastTapDir && now - this.lastTapTime < 280) {
                this.isSprinting = true;
            }
            this.lastTapDir = dir;
            this.lastTapTime = now;
        }

        this.keys.add(e.code);

        if (!e.repeat) {
            if (e.code === 'KeyA' || e.code === 'KeyJ') {
                const closeMelee = this.isCloseRangeForArcher();
                if (this.player.triggerAttack(closeMelee)) {
                    if (this.player.isArcherHero && !closeMelee) this.sound.playBowDraw();
                    else this.sound.playSlash(false);
                }
            } else if (e.code === 'KeyS' || e.code === 'Space' || e.code === 'KeyK') {
                if (this.player.triggerJump()) this.sound.playUi(320);
            } else if (e.code === 'KeyF' || e.code === 'KeyU') {
                const closeMelee = this.isCloseRangeForArcher();
                if (this.player.triggerSpin(closeMelee)) {
                    if (this.player.isArcherHero && !closeMelee) this.sound.playBowDraw();
                    else this.sound.playSlash(true);
                }
            } else if (e.code === 'KeyD' || e.code === 'KeyL') {
                this.castHeroMagic();
            }
        }
    }

    onKeyUp(e) {
        this.keys.delete(e.code);
        if (!this.keys.has('ArrowLeft') && !this.keys.has('ArrowRight')) {
            this.isSprinting = false;
        }
    }

    // =========================================================================
    // MOUSE CONTROLS: 3D HERO PICKING + IN-GAME CLICK/DRAG MOVE & COMBAT
    // =========================================================================
    updateMouseRay(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
        this.mouseNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        this.mouseNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    }

    pickEnemyAtRay() {
        let bestEnemy = null;
        let bestDist = Infinity;
        const sphere = new THREE.Sphere();
        const hitPt = new THREE.Vector3();
        for (const e of this.enemies) {
            if (!e.isHittable()) continue;
            sphere.center.set(e.pos.x, e.pos.y + 1.15, e.pos.z);
            sphere.radius = e.bodyRadius * 1.48;
            if (this.raycaster.ray.intersectSphere(sphere, hitPt)) {
                const d = this.raycaster.ray.origin.distanceToSquared(hitPt);
                if (d < bestDist) {
                    bestDist = d;
                    bestEnemy = e;
                }
            }
        }
        for (const dog of this.wildDogs) {
            if (!dog.isHittable()) continue;
            sphere.center.set(dog.pos.x, dog.pos.y + 0.65, dog.pos.z);
            sphere.radius = 0.95;
            if (this.raycaster.ray.intersectSphere(sphere, hitPt)) {
                const d = this.raycaster.ray.origin.distanceToSquared(hitPt);
                if (d < bestDist) {
                    bestDist = d;
                    bestEnemy = dog;
                }
            }
        }
        return bestEnemy;
    }

    pickGroundPoint() {
        if (!this.raycaster.ray.intersectPlane(this.groundPlane, this.mouseHitPt)) return null;
        const stageDef = STAGES[this.stageIdx];
        const minWalkX = stageDef && stageDef.isBonus ? this.stageMinX : Math.max(this.stageMinX, this.camX - 8.2);
        const maxWalkX =
            stageDef && stageDef.isBonus
                ? this.stageMaxX
                : this.waveActive
                    ? Math.min(this.stageMaxX, this.waveLockX + 7.6)
                    : this.stageMaxX;
        const gx = Math.max(minWalkX, Math.min(maxWalkX, this.mouseHitPt.x));
        const gz = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, this.mouseHitPt.z));
        return new THREE.Vector3(gx, 0, gz);
    }

    onCanvasPointerDown(e) {
        this.sound.ensureContext();
        this.updateMouseRay(e.clientX, e.clientY);

        // 1. 3D HERO SELECT: Click directly on any 3D champion (double-click to embark!)
        if (this.mode === 'HERO_SELECT') {
            if (e.button !== 0) return;
            const hits = this.raycaster.intersectObjects(this.heroPickTargets, false);
            if (hits.length > 0) {
                const idx = hits[0].object.userData.heroIdx;
                if (typeof idx === 'number') {
                    const now = performance.now();
                    const isDoubleClick = idx === this.lastHeroPickIdx && now - this.lastHeroPickTime < 400;
                    this.lastHeroPickIdx = idx;
                    this.lastHeroPickTime = now;
                    this.selectHero(idx, true);
                    if (isDoubleClick) {
                        const startIdx = parseInt(this.ui.selectStageJump.value, 10) || 0;
                        this.startNewCampaign(startIdx);
                    }
                }
            }
            return;
        }

        if (this.mode !== 'PLAYING' || !this.player) return;

        // 2. RIGHT-CLICK: 360° Spinning Heavy Attack (Sword Spin up close, Twin Arrows at range for Archer!)
        if (e.button === 2) {
            const pt = this.pickGroundPoint();
            if (pt) this.player.facingRight = pt.x >= this.player.pos.x;
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            const closeMelee = this.isCloseRangeForArcher();
            if (this.player.triggerSpin(closeMelee)) {
                if (this.player.isArcherHero && !closeMelee) this.sound.playBowDraw();
                else this.sound.playSlash(true);
            }
            return;
        }

        // 3. MIDDLE-CLICK: Jump!
        if (e.button === 1) {
            e.preventDefault();
            if (this.player.triggerJump()) this.sound.playUi(320);
            return;
        }

        if (e.button !== 0) return;
        this.mouseDown = true;

        // 4. LEFT-CLICK ON AN ENEMY / THIEF / DOG: Sword melee up close, or Bow shot from range if Archer Hero!
        const enemy = this.pickEnemyAtRay();
        if (enemy) {
            this.mouseAttackTarget = enemy;
            this.mouseMoveTarget = null;
            const dx = enemy.pos.x - this.player.pos.x;
            const dz = Math.abs(enemy.pos.z - this.player.pos.z);
            this.player.facingRight = dx >= 0;
            const strikeRangeX = this.player.isArcherHero ? 9.5 : 2.45;
            if (Math.abs(dx) <= strikeRangeX && dz <= 1.2) {
                const closeMelee = this.player.isArcherHero ? Math.abs(dx) <= 2.75 : true;
                if (this.player.triggerAttack(closeMelee)) {
                    if (this.player.isArcherHero && !closeMelee) this.sound.playBowDraw();
                    else this.sound.playSlash(false);
                }
            } else {
                this.mouseSprint = Math.abs(dx) > 4.2;
            }
            return;
        }

        // 5. LEFT-CLICK ON GROUND: Move smoothly to clicked point (far or double-click = sprint!)
        const pt = this.pickGroundPoint();
        if (pt) {
            const now = performance.now();
            const dist = Math.hypot(pt.x - this.player.pos.x, pt.z - this.player.pos.z);
            this.mouseSprint = dist > 4.5 || now - this.lastGroundClickTime < 300;
            this.lastGroundClickTime = now;
            this.mouseAttackTarget = null;
            this.mouseMoveTarget = pt;
            this.vfx.spawnMoveRing(pt.x, pt.z, this.mouseSprint);
        }
    }

    onCanvasPointerMove(e) {
        this.updateMouseRay(e.clientX, e.clientY);

        if (this.mode === 'HERO_SELECT') {
            const hits = this.raycaster.intersectObjects(this.heroPickTargets, false);
            this.canvas.style.cursor = hits.length > 0 ? 'pointer' : 'default';
            return;
        }

        if (this.mode !== 'PLAYING' || !this.player) {
            this.canvas.style.cursor = 'default';
            return;
        }

        // Hover cue: crosshair over enemies, pointer over walkable ground
        const hoverEnemy = this.pickEnemyAtRay();
        this.canvas.style.cursor = hoverEnemy ? 'crosshair' : 'pointer';

        // Holding Left Mouse Button smoothly steers the hero toward the cursor!
        if (this.mouseDown && !this.mouseAttackTarget) {
            const pt = this.pickGroundPoint();
            if (pt) {
                const dist = Math.hypot(pt.x - this.player.pos.x, pt.z - this.player.pos.z);
                this.mouseSprint = dist > 4.2;
                this.mouseMoveTarget = pt;
            }
        }
    }

    // =========================================================================
    // AUTHENTIC TIERED HERO MAGIC (Actor.java UsingMagic + Volcano/Fire/Lightning)
    // =========================================================================
    getBossMinHpFloor(enemy) {
        if (!enemy.isBoss) return 0;
        // Enemy.java:579 — Boss cannot drop below MAX_ENERGY/4 (20 HP) while non-boss enemies live!
        const nonBossAlive = this.enemies.some(
            (other) => other !== enemy && !other.isBoss && other.role !== 'thief' && other.state !== 'DEAD'
        );
        return nonBossAlive || this.pendingReinforcements.length > 0 ? BOSS_GUARD_MIN_HP : 0;
    }

    castHeroMagic() {
        if (!this.player) return;
        const heroDef = HEROES[this.selectedHeroIdx];
        const tier = getHeroMagicTier(heroDef, this.player.potions);
        if (!tier || !this.player.triggerMagic(tier.consume)) return;

        this.magicUsed++;
        this.magicFreezeTimer = 1.05; // Freezes enemies during magic cast just like Actor.java!
        this.sound.playMagic(heroDef.magicElement);
        this.voice.trigger(heroDef, 'magic', { enemiesLeft: this.enemies.length, priority: true });
        this.showBanner(`✦ ${tier.name} (${tier.damage} DMG)! ✦`, 1.6);
        this.addCameraShake(0.75, 0.36);

        const targets = this.enemies.filter((e) => e.state !== 'DEAD' && e.state !== 'RUN_AWAY');
        const tierPower = Math.min(2.2, Math.max(1.05, tier.damage / 65));
        this.addCameraShake(0.95, 0.44);
        this.vfx.spawnMagicStorm(this.player.pos, heroDef.magicElement, targets, tierPower);

        for (const e of targets) {
            const knockDir = e.pos.x >= this.player.pos.x ? 1 : -1;
            const minFloor = this.getBossMinHpFloor(e);
            // Magic hits even knocked-down foes if alive, and knocks items out of thieves (Thief.isMagicHittable!)
            e.invulnTimer = 0;
            if (e.role === 'thief' && e.itemCount > 0) {
                if (e.takeHit(0, knockDir, true, 0)) {
                    this.vfx.spawnPickup(e.drop || 'potion', e.pos);
                    this.spawnDamagePopup(e.pos, e.drop === 'food' ? 'FOOD!' : 'POTION!', 'dmg-magic');
                    this.score += 100;
                }
            } else if (e.state !== 'DEAD') {
                if (e.state === 'KNOCKDOWN' || e.state === 'GET_UP') {
                    e.state = 'HIT';
                }
                if (e.takeHit(tier.damage, knockDir, true, minFloor)) {
                    const guarded = minFloor > 0 && e.hp === minFloor;
                    this.spawnDamagePopup(e.pos, guarded ? `GUARDED! (${e.hp})` : `-${tier.damage}`, 'dmg-magic');
                    this.score += tier.damage * 4;
                    if (e.state === 'DEAD') this.onEnemyKilled(e);
                }
            }
        }
        // Hero Magic also blasts airborne Sky Firebirds right out of the sky!
        for (const b of this.skyBirds) {
            if (b.alive && b.takeHit(tier.damage)) {
                this.vfx.spawnHitBurst(b.pos, 0xff9a24, true);
                this.spawnDamagePopup(b.pos, `-${tier.damage} SKY KILL!`, 'dmg-magic');
                this.onSkyBirdKilled(b);
            }
        }
        // Hero Magic also obliterates any attacking Wild Dogs / Hellhounds!
        for (const dog of this.wildDogs) {
            if (dog.isHittable()) {
                const knockDir = dog.pos.x >= this.player.pos.x ? 1 : -1;
                const killed = dog.takeDamage(tier.damage, knockDir, true);
                this.vfx.spawnHitBurst(dog.pos.clone().add(new THREE.Vector3(0, 0.7, 0)), 0xff9a24, true);
                this.spawnDamagePopup(dog.pos, killed ? '🐺 HOUND SLAIN!' : `-${tier.damage}`, 'dmg-magic');
                if (killed) this.onWildDogKilled(dog);
            }
        }
        this.updatePlayerHud();
    }

    addCameraShake(duration, magnitude) {
        this.shakeTimer = Math.max(this.shakeTimer, duration);
        this.shakeMag = Math.max(this.shakeMag, magnitude);
    }

    // =========================================================================
    // MAIN GAME LOOP
    // =========================================================================
    loop() {
        requestAnimationFrame(() => this.loop());
        const rawDt = Math.min(0.05, this.clock.getDelta());

        if (this.mode === 'HERO_SELECT') {
            this.updateHeroSelect(rawDt);
        } else if (this.mode === 'PLAYING' || this.mode === 'STAGE_CLEAR') {
            this.updateGameplay(rawDt);
        } else if (this.mode === 'DIALOG' && this.player) {
            this.player.mixer.update(rawDt);
            this.world.update(rawDt, this.camX);
        }

        this.composer.render();
    }

    updateHeroSelect(dt) {
        const t = performance.now() * 0.001;
        const xs = this.getHeroSelectXs();
        const targetX = xs[this.selectedHeroIdx];

        this.selectRing.position.x += (targetX - this.selectRing.position.x) * Math.min(1, dt * 10);
        this.selectRing.rotation.z = t * 1.4;
        this.selectSpot.position.x += (targetX - this.selectSpot.position.x) * Math.min(1, dt * 10);
        this.selectSpot.target.position.set(this.selectSpot.position.x, 1.35, 0.5);
        this.selectSpot.target.updateMatrixWorld();

        // Animate roaring ancient hall fire braziers & drifting golden hall dust motes!
        for (const fp of this.selectHallFires || []) {
            fp.age += dt * fp.speed;
            if (fp.age >= 1.0) fp.age -= 1.0;
            const a = fp.age;
            fp.sprite.position.set(
                fp.ox + Math.sin(t * 7.5 + fp.phase + a * 5.0) * 0.14 * a,
                fp.oy + a * 1.15,
                fp.oz
            );
            fp.sprite.scale.set(0.65 + (1 - a) * 0.35, 0.9 + Math.sin(a * Math.PI) * 0.55, 1);
            fp.mat.opacity = Math.sin(a * Math.PI) * 0.92;
        }
        for (const bl of this.selectHallLights || []) {
            bl.light.intensity = bl.baseInt * (0.82 + 0.18 * Math.sin(t * 14 + bl.phase));
        }
        for (const m of this.selectHallMotes || []) {
            m.mesh.position.y += dt * m.spd * 0.32;
            m.mesh.position.x = m.ox + Math.sin(t * 0.8 + m.phase) * 0.45;
            if (m.mesh.position.y > 5.8) m.mesh.position.y = 0.4;
        }

        this.selectFighters.forEach((f, i) => {
            f.mixer.update(dt);
            const active = i === this.selectedHeroIdx;
            const baseYaw = f.selectBaseYaw || 0;
            const targetYaw = active ? baseYaw + Math.sin(t * 0.9) * 0.26 : baseYaw;
            f.root.rotation.y += (targetYaw - f.root.rotation.y) * Math.min(1, dt * 6);
            if (f.bowRig) f.updateBowAlignment(true);
            if (f.swordRig) f.updateSwordAlignment();
        });
    }

    updateGameplay(dt) {
        if (this.hitStopTimer > 0) {
            this.hitStopTimer -= dt;
            this.updateCamera(dt);
            this.updateWorldHpBars();
            return;
        }

        if (this.magicFreezeTimer > 0) {
            this.magicFreezeTimer -= dt;
        }

        if (this.comboDecayTimer > 0) {
            this.comboDecayTimer -= dt;
            if (this.comboDecayTimer <= 0) {
                this.comboCount = 0;
                this.ui.comboBadge.classList.add('hidden');
            }
        }

        const stageDef = STAGES[this.stageIdx];
        const minWalkX = stageDef.isBonus ? this.stageMinX : Math.max(this.stageMinX, this.camX - 8.2);
        const maxWalkX = stageDef.isBonus
            ? this.stageMaxX
            : this.waveActive
                ? Math.min(this.stageMaxX, this.waveLockX + 7.6)
                : this.stageMaxX;

        // 1. Player Movement & Input
        if (this.mode === 'PLAYING' && this.player) {
            this.updatePlayerMovement();
            this.player.update(dt, minWalkX, maxWalkX);
            this.checkPlayerAttackHits();
        } else if (this.mode === 'STAGE_CLEAR' && this.player) {
            this.player.vel.set(0, 0, 0);
            this.player.update(dt, ROAD_MIN_X, ROAD_MAX_X);
            this.stageClearTimer -= dt;
            if (this.stageClearTimer <= 0) {
                this.advanceToNextStage();
            }
        }

        // 2. Authentic EnemiesManager 2-slot flanking strategy
        this.assignFlankingSlots();

        // 3. Update Enemies & AI (paused during Magic freeze except hit reactions)
        for (let i = this.enemies.length - 1; i >= 0; i--) {
            const e = this.enemies[i];
            if (this.mode === 'PLAYING' && this.player && this.player.state !== 'DEAD' && this.magicFreezeTimer <= 0) {
                this.updateEnemyAI(e, dt);
            } else if (this.magicFreezeTimer > 0 && e.isActiveCombatant()) {
                e.vel.x = 0;
                e.vel.z = 0;
            }
            if (e.role === 'archer') {
                // Keep Flame Archers strictly inside the visible arena once entered (NEVER off-screen!)
                const arenaMin = minWalkX + 0.8;
                const arenaMax = maxWalkX - 0.8;
                if (!e.enteredArena && e.pos.x >= arenaMin && e.pos.x <= arenaMax) {
                    e.enteredArena = true;
                }
                const eMin = e.enteredArena ? arenaMin : minWalkX - 4;
                const eMax = e.enteredArena ? arenaMax : maxWalkX + 5;
                e.update(dt, eMin, eMax);
            } else {
                e.update(dt, minWalkX - 4, maxWalkX + 5);
            }
            if (this.magicFreezeTimer <= 0) {
                if (e.pendingArrowFire) {
                    e.pendingArrowFire = false;
                    const dirX = e.facingRight ? 1 : -1;
                    this.sound.playArrowRelease();
                    this.vfx.spawnFlamingArrow(e.getArrowLaunchPoint(), dirX, e.damage, e.eliteArrows);
                }
                this.checkEnemyAttackHit(e);
            }

            if (e.removed) {
                if (this.leftAttacker === e) this.leftAttacker = null;
                if (this.rightAttacker === e) this.rightAttacker = null;
                this.playGroup.remove(e.root);
                const bar = this.hpBarEls.get(e);
                if (bar) {
                    bar.wrap.remove();
                    this.hpBarEls.delete(e);
                }
                this.enemies.splice(i, 1);
            }
        }

        // 3b. Update Airborne Sky Firebirds (Stages 5, 7, 9)
        for (let i = this.skyBirds.length - 1; i >= 0; i--) {
            const b = this.skyBirds[i];
            if (this.mode === 'PLAYING' && this.magicFreezeTimer <= 0) {
                b.update(dt, this.player, this.camX);
                if (b.pendingDrop) {
                    b.pendingDrop = false;
                    this.sound.playBirdScreech();
                    this.vfx.spawnFallingFireball(b.pos, MELEE_DAMAGE);
                }
            }
            if (b.removed) {
                this.playGroup.remove(b.root);
                const bar = this.hpBarEls.get(b);
                if (bar) {
                    bar.wrap.remove();
                    this.hpBarEls.delete(b);
                }
                this.skyBirds.splice(i, 1);
            }
        }

        // 3c. Update Killable 3D Wild War Dogs / Hellhounds
        for (let i = this.wildDogs.length - 1; i >= 0; i--) {
            const dog = this.wildDogs[i];
            if (this.mode === 'PLAYING' && this.magicFreezeTimer <= 0) {
                dog.update(dt, this.player, minWalkX, maxWalkX, (d, dmg, dirX) => {
                    if (this.player && this.player.canBlockFromDirection(dirX)) {
                        this.player.onShieldBlocked(dirX);
                        this.sound.playShieldBlock();
                        this.vfx.spawnBlockSparks(this.player.pos, this.player.facingRight);
                        this.spawnDamagePopup(this.player.pos, '🛡 HOUND BLOCKED!', 'dmg-block');
                        d.deflectByShield(-dirX);
                        this.addCameraShake(0.11, 0.10);
                    } else {
                        this.applyDamageToPlayer(dmg, dirX, false);
                    }
                });
                if (dog.pendingBark) {
                    dog.pendingBark = false;
                    this.sound.playDogBark();
                }
            } else if (!dog.alive) {
                dog.update(dt, this.player, minWalkX, maxWalkX, null);
            }
            if (dog.removed) {
                this.playGroup.remove(dog.root);
                const bar = this.hpBarEls.get(dog);
                if (bar) {
                    bar.wrap.remove();
                    this.hpBarEls.delete(dog);
                }
                this.wildDogs.splice(i, 1);
            }
        }

        // 3d. Deadly Pop-Up Ground Spike Traps (Cursed Graveyard & Death Adder's Castle!)
        if (this.mode === 'PLAYING') {
            this.checkGroundSpikeTraps();
        }

        // 4. Solid 2.5D Body Separation (Zero character-to-character clipping!)
        this.resolveBodySeparation(minWalkX, maxWalkX);

        // 5. VFX, Pickups & Death Adder Fire Waves
        this.vfx.update(
            dt,
            this.player,
            (type, pos) => {
                this.sound.playPickup();
                if (type === 'potion') {
                    this.player.potions = Math.min(this.player.maxPotions, this.player.potions + 1);
                    this.spawnDamagePopup(pos, '+1 MAGIC PENDANT', 'dmg-magic');
                } else if (type === 'health_pill') {
                    // Restores 1 full Health Bar (+16 HP) with emerald healing burst!
                    this.player.hp = Math.min(this.player.maxHp, this.player.hp + ENERGY_PER_BAR);
                    this.vfx.spawnHitBurst(this.player.pos.clone().add(new THREE.Vector3(0, 1.25, 0.2)), 0x52ff96, false);
                    this.spawnDamagePopup(pos, `💊 +1 BAR (+${ENERGY_PER_BAR} HP)`, 'dmg-heal');
                } else {
                    // Exact original Actor.recoverEnergy() = +16 HP (1 full life bar)
                    this.player.hp = Math.min(this.player.maxHp, this.player.hp + ENERGY_PER_BAR);
                    this.vfx.spawnHitBurst(this.player.pos.clone().add(new THREE.Vector3(0, 1.25, 0.2)), 0x52ff96, false);
                    this.spawnDamagePopup(pos, `+${ENERGY_PER_BAR} HP`, 'dmg-heal');
                }
                this.score += 150;
                this.updatePlayerHud();
            },
            (projDmg, knockDirX, heavy = true, unblockable = false) => {
                this.applyDamageToPlayer(projDmg, knockDirX, heavy, unblockable);
            },
            () => {
                this.sound.playMeteorImpact();
                this.addCameraShake(0.14, 0.14);
            }
        );

        // 5b. Update Playable Archer Hero Arrows (Lyra Flamebow) against Enemies, Wild Dogs & Sky Firehawks!
        this.vfx.updateHeroProjectiles(dt, this.enemies, this.wildDogs, this.skyBirds, (kind, target, dmg, knockDir, heavy) => {
            const heroDef = HEROES[this.selectedHeroIdx];
            if (kind === 'bird') {
                if (target.takeHit(dmg)) {
                    this.sound.playHit(true);
                    this.spawnDamagePopup(target.pos, target.alive ? `🏹 SKY HIT -${dmg}!` : '🏹 FIREHAWK SHOT DOWN!', 'dmg-crit');
                    this.score += 120;
                    if (!target.alive) this.onSkyBirdKilled(target);
                }
            } else if (kind === 'dog') {
                const killed = target.takeDamage(dmg, knockDir, heavy);
                this.sound.playHit(heavy);
                this.spawnDamagePopup(target.pos, killed ? '🏹 HOUND SLAIN!' : `-${dmg}`, killed ? 'dmg-crit' : 'dmg-enemy');
                this.comboCount++;
                this.comboDecayTimer = 2.6;
                if (this.comboCount >= 2) {
                    this.ui.comboBadge.textContent = `${this.comboCount} HIT COMBO!`;
                    this.ui.comboBadge.classList.remove('hidden');
                }
                if (killed) this.onWildDogKilled(target);
            } else {
                const minFloor = this.getBossMinHpFloor(target);
                if (target.takeHit(dmg, knockDir, heavy, minFloor)) {
                    this.sound.playHit(heavy);
                    if (target.role === 'thief') {
                        this.vfx.spawnPickup(target.drop || 'potion', target.pos);
                        this.spawnDamagePopup(target.pos, target.drop === 'food' ? 'HEALTH CHEST!' : 'MAGIC PENDANT!', 'dmg-magic');
                        this.score += 100;
                    } else {
                        const guarded = minFloor > 0 && target.hp === minFloor;
                        const label = guarded ? 'GUARDS FIRST!' : heavy ? `🏹 PIERCE -${dmg}!` : `-${dmg}`;
                        this.spawnDamagePopup(target.pos, label, heavy ? 'dmg-crit' : 'dmg-enemy');
                        this.score += heavy ? 45 : 22;
                        this.comboCount++;
                        this.comboDecayTimer = 2.6;
                        if (this.comboCount >= 2) {
                            this.ui.comboBadge.textContent = `${this.comboCount} HIT COMBO!`;
                            this.ui.comboBadge.classList.remove('hidden');
                        }
                        this.voice.trigger(heroDef, 'hit', { combo: this.comboCount, enemiesLeft: this.enemies.length });
                        if (target.state === 'DEAD') this.onEnemyKilled(target);
                    }
                }
            }
            this.updatePlayerHud();
        });

        // 6. Reinforcements (`wait_until_actors_death`), Wave Progression & Stage Clear
        if (this.mode === 'PLAYING') {
            const livingDogs = this.wildDogs.filter((d) => d.alive).length;
            const livingNonBoss = this.enemies.filter((e) => !e.isBoss && e.role !== 'thief' && e.state !== 'DEAD').length + livingDogs;
            const livingAll = this.enemies.filter((e) => e.state !== 'DEAD').length + livingDogs;

            // Spawn next reinforcement sub-batch once non-boss foes in current batch fall!
            if (this.waveActive && this.pendingReinforcements.length > 0 && livingNonBoss === 0 && !this.spawningReinforcements) {
                this.spawningReinforcements = true;
                const nextBatch = this.pendingReinforcements.shift();
                this.showBanner('⚔ REINFORCEMENTS ARRIVE!', 1.4);
                this.spawnEnemyBatch(nextBatch).then(() => {
                    this.spawningReinforcements = false;
                });
            }

            if (this.waveActive && !this.spawningWave && livingAll === 0 && this.pendingReinforcements.length === 0 && !this.spawningReinforcements) {
                this.waveActive = false;
                this.waveIdx++;
                this.ui.bossBox.classList.add('hidden');
                if (this.waveIdx >= stageDef.waves.length) {
                    this.onStageCleared();
                } else {
                    this.waveLockX = stageDef.waves[this.waveIdx].lockX;
                    this.ui.goPrompt.classList.remove('hidden');
                    this.sound.playUi(760);
                }
            } else if (!this.waveActive && this.waveIdx < stageDef.waves.length) {
                this.triggerWaveIfReady(false);
            }

            // Player death / respawn handling
            if (this.player && this.player.state === 'DEAD' && this.player.stateTimer <= 0.1) {
                if (this.player.lives > 1) {
                    this.player.lives--;
                    this.usedLives++;
                    this.player.hp = MAX_ENERGY;
                    this.player.state = 'GET_UP';
                    this.player.stateTimer = 0.9;
                    this.player.invulnTimer = 2.0;
                    this.player.playAnim('GetUp', false, 1.8, 0.1);
                    this.vfx.spawnHitBurst(this.player.pos.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xffe066, true);
                    this.showBanner(`HERO RISES! (${this.player.lives} LIVES LEFT)`, 1.5);
                    this.updatePlayerHud();
                } else {
                    this.showEndScreen(false);
                }
            }
        }

        // 7. Real 3D Fleeing Mixamo Villagers (Background Village Lane), Camera, Lighting & HUD
        this.updateVillagers(dt);
        this.updateCamera(dt);
        this.world.update(dt, this.camX, {
            onLightning: () => this.sound.playThunder(),
            onSpikeErupt: () => this.sound.playSpikeErupt(),
        });
        this.updateWorldHpBars();
        this.updateBossBar();
    }

    /**
     * Checks all active erupted floor spike traps: grounded fighters & enemies stepping
     * onto raised steel spikes get impaled! Jumping cleanly clears the spikes!
     */
    checkGroundSpikeTraps() {
        const traps = this.world.spikeTraps;
        if (!traps || traps.length === 0) return;
        const now = performance.now();

        for (const trap of traps) {
            if (trap.state !== 'UP') continue;

            // Player check (jump height >= 0.58m cleanly clears spikes!)
            const p = this.player;
            if (p && p.isHittable() && p.pos.y < 0.58) {
                const last = trap.hitCooldowns.get(p) || 0;
                if (now - last > 950 && Math.abs(p.pos.x - trap.x) < trap.halfW && Math.abs(p.pos.z - trap.z) < trap.halfD) {
                    trap.hitCooldowns.set(p, now);
                    const knockDir = p.pos.x >= trap.x ? 1 : -1;
                    // Floor spikes pierce upward from beneath (cannot be front-shielded — must JUMP!)
                    if (p.takeHit(10, knockDir, true)) {
                        this.damageTaken += 10;
                        this.comboCount = 0;
                        this.ui.comboBadge.classList.add('hidden');
                        this.sound.playHit(true);
                        this.vfx.spawnHitBurst(new THREE.Vector3(p.pos.x, 0.75, p.pos.z), 0xff2818, true);
                        this.spawnDamagePopup(p.pos, 'SPIKED -10! (JUMP!)', 'dmg-player');
                        this.addCameraShake(0.24, 0.24);
                        this.updatePlayerHud();
                    }
                }
            }

            // Enemies walking over active spikes get impaled too!
            for (const e of this.enemies) {
                if (!e.isHittable() || e.role === 'thief' || e.pos.y > 0.55) continue;
                const last = trap.hitCooldowns.get(e) || 0;
                if (now - last > 1100 && Math.abs(e.pos.x - trap.x) < trap.halfW && Math.abs(e.pos.z - trap.z) < trap.halfD) {
                    trap.hitCooldowns.set(e, now);
                    const knockDir = e.pos.x >= trap.x ? 1 : -1;
                    const minFloor = this.getBossMinHpFloor(e);
                    if (e.takeHit(10, knockDir, false, minFloor)) {
                        this.vfx.spawnHitBurst(new THREE.Vector3(e.pos.x, 0.7, e.pos.z), 0xff4228, false);
                        this.spawnDamagePopup(e.pos, 'SPIKED -10', 'dmg-enemy');
                        if (e.state === 'DEAD') this.onEnemyKilled(e);
                    }
                }
            }
        }
    }

    /**
     * Prepares the 10 DISTINCT Mixamo 3D villager variants (kids, boys, girls, young ladies,
     * mothers, youths, townsmen & elders) in a clean uncrowded director pool.
     * Every variant uses ONLY verified 100%-upright forward unarmed running animations
     * (`Jogging.fbx`, `Fast_Run.fbx`, `Jog_Forward.fbx`) — ZERO tumbling/rolling, ZERO backwards running!
     * At most 2–3 villagers appear in the background village lane at once (never crowded!).
     */
    async spawnVillageTownsfolk(myToken) {
        const specs = [
            { model: 'assets/models/Timmy.glb',        name: 'Little Boy',     tint: 0xf4ead8, scale: 0.70, speed: 3.6, anim: 'CivilianFastRun', cadence: 0.96 },
            { model: 'assets/models/Claire.glb',       name: 'Young Lady',     tint: 0xf5e8dc, scale: 0.96, speed: 3.7, anim: 'CivilianRun',     cadence: 0.98 },
            { model: 'assets/models/Amy.glb',          name: 'Little Girl',    tint: 0xf8e2d8, scale: 0.72, speed: 3.3, anim: 'CivilianJog',     cadence: 1.02 },
            { model: 'assets/models/Aj.glb',           name: 'Village Boy',    tint: 0xebe0ce, scale: 0.80, speed: 3.9, anim: 'CivilianFastRun', cadence: 0.96 },
            { model: 'assets/models/Sophie.glb',       name: 'Young Maiden',   tint: 0xf0e4e8, scale: 0.93, speed: 3.5, anim: 'CivilianJog',     cadence: 1.00 },
            { model: 'assets/models/Remy.glb',         name: 'Village Youth',  tint: 0xe6dcc8, scale: 0.95, speed: 4.3, anim: 'CivilianFastRun', cadence: 0.98 },
            { model: 'assets/models/Elizabeth.glb',    name: 'Noble Lady',     tint: 0xf6ebd6, scale: 0.98, speed: 3.6, anim: 'CivilianRun',     cadence: 0.96 },
            { model: 'assets/models/Peasant_Girl.glb', name: 'Village Woman',  tint: 0xf2e4d0, scale: 1.00, speed: 3.4, anim: 'CivilianJog',     cadence: 0.98 },
            { model: 'assets/models/Alex.glb',         name: 'Townsman',       tint: 0xe4d8c8, scale: 1.04, speed: 4.2, anim: 'CivilianFastRun', cadence: 0.95 },
            { model: 'assets/models/Peasant_Man.glb',  name: 'Village Farmer', tint: 0xe8d8be, scale: 1.05, speed: 3.2, anim: 'CivilianRun',     cadence: 0.94 },
        ];

        this.villagerRoster = [];
        for (let i = 0; i < specs.length; i++) {
            const sp = specs[i];
            const model = await loadCachedModel(sp.model);
            if (myToken !== this.loadSeq) return;

            const npc = new Fighter3D(model, this.retargeter, {
                name: sp.name,
                role: 'villager',
                scale: sp.scale,
                hp: 999,
                speed: sp.speed,
                runSpeed: sp.speed,
                tint: sp.tint,
                renderer: this.renderer,
            });
            npc.playAnim(sp.anim, true, sp.cadence, 0.0);
            npc.mixer.update(i * 0.19);
            npc.root.visible = false;
            this.playGroup.add(npc.root);
            this.villagerRoster.push({
                fighter: npc,
                speed: sp.speed,
                anim: sp.anim,
                cadence: sp.cadence,
                active: false,
                dir: -1,
                baseZ: -4.05,
                phase: i * 1.37,
            });
        }

        // Start with just 2 nicely spaced villagers visible on the background village walkway!
        this.villagerNextIdx = 0;
        this.villagerSpawnTimer = 2.8;
        this.launchNextVillager(6.5, -4.25, -1);
        this.launchNextVillager(16.5, -3.86, -1);
    }

    launchNextVillager(startX = null, laneZ = null, forcedDir = null) {
        if (!this.villagerRoster || this.villagerRoster.length === 0) return null;
        // Pick the next inactive unique variant from the 10-villager roster
        let chosen = null;
        for (let tries = 0; tries < this.villagerRoster.length; tries++) {
            const idx = (this.villagerNextIdx + tries) % this.villagerRoster.length;
            if (!this.villagerRoster[idx].active) {
                chosen = this.villagerRoster[idx];
                this.villagerNextIdx = (idx + 1) % this.villagerRoster.length;
                break;
            }
        }
        if (!chosen) return null;

        // Mostly fleeing left away from the invasion, occasionally a villager darting right
        const dir = forcedDir !== null ? forcedDir : (Math.random() < 0.78 ? -1 : 1);
        const z = laneZ !== null ? laneZ : (-4.38 + Math.random() * 0.62); // Strictly behind combat curb!
        const x = startX !== null ? startX : (dir < 0 ? this.camX + 15.5 + Math.random() * 3.5 : this.camX - 15.5 - Math.random() * 3.5);

        chosen.active = true;
        chosen.dir = dir;
        chosen.baseZ = z;
        const f = chosen.fighter;
        f.pos.set(x, 0.12, z);
        f.root.position.set(x, 0.12, z);
        // Face strictly forward along direction of motion (+X = +90 deg, -X = -90 deg)
        const yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        f.facingRight = dir > 0;
        f.currentYaw = yaw;
        f.root.rotation.y = yaw;
        f.root.visible = true;
        f.playAnim(chosen.anim, true, chosen.cadence, 0.0);
        this.villagers.push(chosen);
        return chosen;
    }

    updateVillagers(dt) {
        if (!this.villagerRoster || this.villagerRoster.length === 0) return;

        // Keep the background village lively yet UNCROWDED: max 2–3 villagers visible at once!
        const MAX_ACTIVE_VILLAGERS = 3;
        if (this.villagers.length < MAX_ACTIVE_VILLAGERS) {
            this.villagerSpawnTimer -= dt;
            if (this.villagerSpawnTimer <= 0) {
                // Ensure new villager doesn't overlap an existing one near the spawn edge
                const spawned = this.launchNextVillager();
                // Calm natural spacing between spawns (2.4s .. 4.6s)
                this.villagerSpawnTimer = spawned ? 2.4 + Math.random() * 2.2 : 1.5;
            }
        }

        for (let i = this.villagers.length - 1; i >= 0; i--) {
            const v = this.villagers[i];
            const f = v.fighter;

            // Straight, upright forward running strictly on the raised background village sidewalk!
            f.pos.x += v.dir * v.speed * dt;
            f.root.position.set(f.pos.x, 0.12, v.baseZ);
            const yaw = v.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
            f.currentYaw = yaw;
            f.root.rotation.y = yaw;
            f.mixer.update(dt);

            // Cleanly retire once off-screen so the next unique variant from the 10-character roster cycles in!
            const exitedLeft = v.dir < 0 && f.pos.x < this.camX - 17;
            const exitedRight = v.dir > 0 && f.pos.x > this.camX + 18;
            if (exitedLeft || exitedRight) {
                v.active = false;
                f.root.visible = false;
                this.villagers.splice(i, 1);
            }
        }
    }

    /**
     * Authentic EnemiesManager.java strategy:
     * At most 2 active melee enemies flank the player (leftAttacker & rightAttacker).
     * Closer enemies swap in automatically; extra enemies pace around waiting for an opening!
     */
    assignFlankingSlots() {
        if (!this.player || this.player.state === 'DEAD') {
            this.leftAttacker = null;
            this.rightAttacker = null;
            return;
        }
        if (this.leftAttacker && (!this.enemies.includes(this.leftAttacker) || !this.leftAttacker.isActiveCombatant())) {
            this.leftAttacker = null;
        }
        if (this.rightAttacker && (!this.enemies.includes(this.rightAttacker) || !this.rightAttacker.isActiveCombatant())) {
            this.rightAttacker = null;
        }

        const candidates = this.enemies
            .filter((e) => e.isActiveCombatant())
            .sort((a, b) => a.pos.distanceToSquared(this.player.pos) - b.pos.distanceToSquared(this.player.pos));

        for (const e of candidates) {
            if (e === this.leftAttacker || e === this.rightAttacker) continue;
            const preferRight = e.pos.x >= this.player.pos.x;
            if (preferRight && !this.rightAttacker) {
                this.rightAttacker = e;
                e.flankSide = 1;
            } else if (!preferRight && !this.leftAttacker) {
                this.leftAttacker = e;
                e.flankSide = -1;
            } else if (!this.rightAttacker) {
                this.rightAttacker = e;
                e.flankSide = 1;
            } else if (!this.leftAttacker) {
                this.leftAttacker = e;
                e.flankSide = -1;
            } else {
                // Replace farthest attacker if this candidate is noticeably closer (EnemiesManager.java:159)
                const dNew = e.pos.distanceToSquared(this.player.pos);
                const dL = this.leftAttacker.pos.distanceToSquared(this.player.pos);
                const dR = this.rightAttacker.pos.distanceToSquared(this.player.pos);
                if (dNew + 5 < dL && dL >= dR) {
                    this.leftAttacker = e;
                    e.flankSide = -1;
                } else if (dNew + 5 < dR) {
                    this.rightAttacker = e;
                    e.flankSide = 1;
                }
            }
        }
    }

    updatePlayerMovement() {
        const p = this.player;
        const locked = ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND', 'MAGIC', 'HIT', 'KNOCKDOWN', 'GET_UP', 'DEAD'].includes(p.state);
        // Live weapon readiness for Archer Hero (Lyra): visibly holds Sword when enemies are close, Bow at range!
        if (p.isArcherHero && !locked) {
            p.setArcherCombatMode(this.isCloseRangeForArcher());
        }
        if (locked) {
            // Allow gentle steering drift during the 3x 360° Whirlwind to carve through crowds!
            if (p.state === 'WHIRLWIND') {
                let dx = 0;
                let dz = 0;
                if (this.keys.has('ArrowLeft')) dx -= 1;
                if (this.keys.has('ArrowRight')) dx += 1;
                if (this.keys.has('ArrowUp')) dz -= 1;
                if (this.keys.has('ArrowDown')) dz += 1;
                if (dx !== 0 || dz !== 0) {
                    const len = Math.hypot(dx, dz);
                    p.vel.x = (dx / len) * 2.8;
                    p.vel.z = (dz / len) * 2.1;
                }
            }
            return;
        }

        // Directional Shield Block (Hold C, Shift, or HUD Block button)
        const wantsBlock =
            this.keys.has('KeyC') ||
            this.keys.has('ShiftLeft') ||
            this.keys.has('ShiftRight') ||
            this.mouseBlockHeld;
        if (wantsBlock && p.onGround) {
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            // Allow pivoting shield left/right with Arrow keys to face front threats!
            if (this.keys.has('ArrowLeft')) p.facingRight = false;
            else if (this.keys.has('ArrowRight')) p.facingRight = true;
            p.setBlocking(true);
            return;
        } else if (p.isBlocking) {
            p.setBlocking(false);
        }

        let mx = 0;
        let mz = 0;
        if (this.keys.has('ArrowLeft')) mx -= 1;
        if (this.keys.has('ArrowRight')) mx += 1;
        if (this.keys.has('ArrowUp')) mz -= 1;
        if (this.keys.has('ArrowDown')) mz += 1;

        // Keyboard movement immediately takes priority over any pending mouse waypoint
        if (mx !== 0 || mz !== 0) {
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            const len = Math.hypot(mx, mz);
            mx /= len;
            mz /= len;
            const spd = this.isSprinting ? p.runSpeed : p.speed;
            p.vel.x = mx * spd;
            p.vel.z = mz * spd * 0.78;
            if (mx > 0.05) p.facingRight = true;
            else if (mx < -0.05) p.facingRight = false;

            if (p.onGround) {
                p.state = this.isSprinting ? 'RUN' : 'WALK';
                p.playAnim(this.isSprinting ? 'Run' : 'Walk', true, this.isSprinting ? 1.25 : 1.15, 0.10);
            }
            return;
        }

        // Mouse Click-to-Attack Target: walk/sprint into strike range then swing!
        if (this.mouseAttackTarget) {
            const target = this.mouseAttackTarget;
            if ((!this.enemies.includes(target) && !this.wildDogs.includes(target)) || !target.isHittable()) {
                this.mouseAttackTarget = null;
            } else {
                const dx = target.pos.x - p.pos.x;
                const dz = target.pos.z - p.pos.z;
                p.facingRight = dx >= 0;
                const rangeX = p.isArcherHero ? 8.8 : 2.25;
                if (Math.abs(dx) <= rangeX && Math.abs(dz) <= 1.05) {
                    p.vel.x = 0;
                    p.vel.z = 0;
                    this.mouseAttackTarget = null;
                    const closeMelee = p.isArcherHero ? Math.abs(dx) <= 2.75 : true;
                    if (p.triggerAttack(closeMelee)) {
                        if (p.isArcherHero && !closeMelee) this.sound.playBowDraw();
                        else this.sound.playSlash(false);
                    }
                    return;
                }
                const flankX = target.pos.x + (dx >= 0 ? -1.65 : 1.65);
                const toX = flankX - p.pos.x;
                const toZ = target.pos.z - p.pos.z;
                const dist = Math.hypot(toX, toZ);
                if (dist > 0.2) {
                    const sprint = this.mouseSprint || dist > 4.0;
                    const spd = sprint ? p.runSpeed : p.speed;
                    p.vel.x = (toX / dist) * spd;
                    p.vel.z = (toZ / dist) * spd * 0.82;
                    if (p.onGround) {
                        p.state = sprint ? 'RUN' : 'WALK';
                        p.playAnim(sprint ? 'Run' : 'Walk', true, sprint ? 1.25 : 1.15, 0.10);
                    }
                    return;
                }
            }
        }

        // Mouse Click/Drag Ground Movement: steer smoothly to clicked destination!
        if (this.mouseMoveTarget) {
            const toX = this.mouseMoveTarget.x - p.pos.x;
            const toZ = this.mouseMoveTarget.z - p.pos.z;
            const dist = Math.hypot(toX, toZ);
            if (dist > 0.35) {
                const spd = this.mouseSprint ? p.runSpeed : p.speed;
                p.vel.x = (toX / dist) * spd;
                p.vel.z = (toZ / dist) * spd * 0.82;
                if (Math.abs(toX) > 0.08) p.facingRight = toX > 0;
                if (p.onGround) {
                    p.state = this.mouseSprint ? 'RUN' : 'WALK';
                    p.playAnim(this.mouseSprint ? 'Run' : 'Walk', true, this.mouseSprint ? 1.25 : 1.15, 0.10);
                }
                return;
            } else {
                this.mouseMoveTarget = null;
                this.mouseSprint = false;
            }
        }

        p.vel.x = 0;
        p.vel.z = 0;
        if (p.onGround && p.state !== 'IDLE') {
            p.state = 'IDLE';
            p.playAnim('Idle', true, 1.0, 0.12);
        }
    }

    updateEnemyAI(e, dt) {
        // Fleeing Thief (Thief.java RunAway)
        if (e.state === 'RUN_AWAY') {
            e.vel.x = e.fleeDir * e.runSpeed;
            e.vel.z = 0;
            e.facingRight = e.fleeDir > 0;
            return;
        }
        if (['DEAD', 'KNOCKDOWN', 'GET_UP', 'HIT', 'WINDUP', 'ARCHER_DRAW', 'ARCHER_SHOOT', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3'].includes(e.state)) {
            return;
        }
        const p = this.player;
        const dx = p.pos.x - e.pos.x;
        const dz = p.pos.z - e.pos.z;
        e.facingRight = dx >= 0;

        // =====================================================================
        // FLAME ARCHER TACTICAL RANGED AI
        // Stays strictly ON-SCREEN inside [camX - 5.8, camX + 5.8], fires blazing
        // flaming arrows from mid-range, and stands her ground when rushed so the
        // player can cleanly catch & punish her (no endless off-screen kiting!).
        // =====================================================================
        if (e.role === 'archer') {
            const absDx = Math.abs(dx);
            const absDz = Math.abs(dz);
            const safeMinX = this.camX - 5.6;
            const safeMaxX = this.camX + 5.6;

            if (e.retreatCooldown === undefined) e.retreatCooldown = 0;
            if (e.retreatTimer === undefined) e.retreatTimer = 0;
            if (e.retreatCooldown > 0) e.retreatCooldown -= dt;

            // If just spawned off-edge, march briskly ONTO the visible screen first!
            if (e.pos.x < safeMinX - 0.4 || e.pos.x > safeMaxX + 0.4) {
                const targetX = e.pos.x < safeMinX ? safeMinX + 1.2 : safeMaxX - 1.2;
                const toX = targetX - e.pos.x;
                e.vel.x = Math.sign(toX) * e.speed * 1.1;
                e.vel.z = Math.sign(dz) * e.speed * 0.4;
                e.facingRight = toX >= 0;
                e.state = 'WALK';
                e.playAnim('Walk', true, 1.1, 0.10);
                return;
            }

            // Brief, catchable tactical hop back (max 0.6s, once every 4.2s, NEVER off-screen!)
            if (e.retreatTimer > 0) {
                e.retreatTimer -= dt;
                const awayDir = dx >= 0 ? -1 : 1;
                const hitWall = (awayDir < 0 && e.pos.x <= safeMinX + 0.5) || (awayDir > 0 && e.pos.x >= safeMaxX - 0.5);
                if (hitWall) {
                    e.retreatTimer = 0;
                } else {
                    e.vel.x = awayDir * (e.speed * 0.68); // Much slower than player walk/sprint so easily catchable!
                    e.vel.z = (dz >= 0 ? -1 : 1) * e.speed * 0.35;
                    e.facingRight = dx >= 0;
                    e.state = 'WALK';
                    e.playAnim('Walk', true, 0.95, 0.10);
                    return;
                }
            }

            // Close quarters: fight back or do ONE short step-back if cooldown ready
            if (absDx < 2.8) {
                const awayDir = dx >= 0 ? -1 : 1;
                const canStepBack =
                    e.retreatCooldown <= 0 &&
                    ((awayDir < 0 && e.pos.x > safeMinX + 1.4) || (awayDir > 0 && e.pos.x < safeMaxX - 1.4));
                if (canStepBack) {
                    e.retreatTimer = 0.55;
                    e.retreatCooldown = 4.2;
                    return;
                }
                // Stand ground & strike back in melee when cornered / on cooldown!
                if (absDx < 2.35 && absDz < 1.15 && e.attackCooldown <= 0 && p.isHittable()) {
                    e.attackCooldown = 1.45;
                    e.triggerEnemyWindup();
                    return;
                }
                e.vel.x = 0;
                e.vel.z = Math.abs(dz) > 0.45 ? Math.sign(dz) * e.speed * 0.55 : 0;
                e.state = Math.abs(e.vel.z) > 0.1 ? 'WALK' : 'IDLE';
                e.playAnim(e.state === 'WALK' ? 'Walk' : 'Idle', true, 1.0, 0.12);
                return;
            }

            // In shooting corridor (on-screen mid-range): align Z and nock a blazing flaming arrow!
            if (absDx >= 3.2 && absDx <= 9.8 && absDz < 0.78 && e.arrowCooldown <= 0 && p.isHittable()) {
                e.arrowCooldown = e.eliteArrows ? 1.85 + Math.random() * 0.65 : 2.35 + Math.random() * 0.85;
                if (e.triggerArcherDraw()) {
                    this.sound.playBowDraw();
                }
                return;
            }

            // Position comfortably on-screen (~5.4m away) & line up Z-lane
            const desiredSide = e.pos.x >= p.pos.x ? 1 : -1;
            const idealX = Math.max(safeMinX, Math.min(safeMaxX, p.pos.x + desiredSide * 5.4));
            const moveX = idealX - e.pos.x;
            const moveZ = p.pos.z - e.pos.z;
            const dist = Math.hypot(moveX, moveZ);
            if (dist > 0.55) {
                e.vel.x = (moveX / dist) * e.speed * 0.85;
                e.vel.z = (moveZ / dist) * e.speed * 0.82;
                e.state = 'WALK';
                e.playAnim('Walk', true, 1.0, 0.12);
            } else {
                e.vel.set(0, 0, 0);
                e.state = 'IDLE';
                e.playAnim('Idle', true, 1.0, 0.12);
            }
            return;
        }

        // Active Thief darting around the arena (Thief.java Idle/Walking)
        if (e.role === 'thief') {
            e.aiTimer -= dt;
            if (e.aiTimer <= 0 || e.wanderTargetX === null) {
                e.aiTimer = 1.0 + Math.random() * 1.1;
                e.wanderTargetX = this.camX + (Math.random() - 0.5) * 12;
                e.wanderTargetZ = (Math.random() - 0.5) * 5.2;
            }
            const tx = e.wanderTargetX - e.pos.x;
            const tz = e.wanderTargetZ - e.pos.z;
            const dist = Math.hypot(tx, tz);
            if (dist > 0.5) {
                e.vel.x = (tx / dist) * e.speed;
                e.vel.z = (tz / dist) * e.speed * 0.78;
                e.facingRight = e.vel.x >= 0;
                e.state = 'RUN';
                e.playAnim('Run', true, 1.32, 0.10);
            } else {
                e.vel.set(0, 0, 0);
                e.state = 'IDLE';
                e.playAnim('Idle', true, 1.0, 0.10);
            }
            return;
        }

        // Boss Signature AoE Fireball / Meteor Rain Magic!
        // Marks a glowing danger zone around the player — RUN OUT OF THE ZONE to survive!
        if (e.bossMagic && e.bossMagicCooldown <= 0 && this.vfx.bossMagicZones.length < 2 && Math.abs(dx) < 11.5 && p.isHittable()) {
            const bm = e.bossMagic;
            e.bossMagicCooldown = (bm.cooldown || 6.5) + Math.random() * 2.2;
            e.state = 'ATTACK_1';
            e.stateTimer = 0.72;
            e.attackHitApplied = true;
            e.vel.set(0, 0, 0);
            e.facingRight = dx >= 0;
            e.playAnim('Magic', false, 1.35, 0.08);
            this.sound.playBossMagicCast();
            this.showBanner(`☄ ${e.name.toUpperCase()}: ${bm.name} — RUN OUT OF THE ZONE!`, 1.85);
            this.addCameraShake(0.28, 0.16);

            // Clamp danger zone cleanly inside the walkable arena so the hero always has escape space!
            const zoneX = Math.max(this.camX - 5.5, Math.min(this.camX + 5.5, p.pos.x));
            const zoneZ = Math.max(ROAD_MIN_Z + 0.45, Math.min(ROAD_MAX_Z - 0.45, p.pos.z));
            this.vfx.spawnBossMagicZone(new THREE.Vector3(zoneX, 0, zoneZ), {
                radius: bm.radius,
                colorHex: bm.colorHex,
                coreHex: bm.coreHex,
                meteorCount: bm.meteorCount,
                damage: bm.damage,
                telegraphSec: 1.45,
            });
            return;
        }

        // Death Adder's mid/long-range fire wave (Enemy.java:502)
        if (e.hasFireball && e.fireballCooldown <= 0 && Math.abs(dx) > 4.2 && Math.abs(dz) < 1.35 && p.isHittable()) {
            e.fireballCooldown = 3.2 + Math.random() * 1.8;
            e.state = 'ATTACK_1';
            e.stateTimer = 0.48;
            e.attackHitApplied = true;
            e.vel.set(0, 0, 0);
            e.playAnim('Magic', false, 1.7, 0.08);
            this.sound.playMagic('fire');
            this.vfx.spawnFireball(e.pos, dx >= 0 ? 1 : -1, MELEE_DAMAGE);
            return;
        }

        // Axe-Throwing Enemies (Axe Marauders, Bone Axe-Throwers, Skeleton Lord, Bad Brothers, Death Adder!)
        if (e.canThrowAxe && e.axeCooldown <= 0 && Math.abs(dx) >= 3.3 && Math.abs(dx) <= 9.8 && Math.abs(dz) < 0.95 && p.isHittable()) {
            e.axeCooldown = e.isBoss ? 2.6 + Math.random() * 1.1 : 3.2 + Math.random() * 1.5;
            e.state = 'ATTACK_1';
            e.stateTimer = 0.46;
            e.attackHitApplied = true;
            e.vel.set(0, 0, 0);
            e.facingRight = dx >= 0;
            e.playAnim('Attack3', false, 1.55, 0.07);
            this.sound.playAxeThrow();
            this.vfx.spawnThrownAxe(e.pos, dx >= 0 ? 1 : -1, MELEE_DAMAGE, Boolean(e.heavyAxe));
            return;
        }

        // Knife-Throwing Enemies (Storchinaya Amazons & Lieutenant Bitter!)
        if (e.canThrowKnife && e.knifeCooldown <= 0 && Math.abs(dx) >= 3.1 && Math.abs(dx) <= 10.2 && Math.abs(dz) < 0.90 && p.isHittable()) {
            e.knifeCooldown = e.isBoss ? 2.4 + Math.random() * 1.1 : 3.0 + Math.random() * 1.5;
            e.state = 'ATTACK_1';
            e.stateTimer = 0.40;
            e.attackHitApplied = true;
            e.vel.set(0, 0, 0);
            e.facingRight = dx >= 0;
            e.playAnim('Attack1', false, 1.65, 0.06);
            this.sound.playKnifeThrow();
            this.vfx.spawnThrownKnife(e.pos, dx >= 0 ? 1 : -1, 6, e.knifeColor);
            return;
        }

        // Non-assigned extra enemies pace/circle around waiting for an opening (Enemy.java:240 updateRandomWalk)
        const isAssigned = e === this.leftAttacker || e === this.rightAttacker;
        if (!isAssigned) {
            e.aiTimer -= dt;
            if (e.aiTimer <= 0 || e.wanderTargetX === null) {
                e.aiTimer = 1.1 + Math.random() * 1.2;
                const offsetSide = e.pos.x >= p.pos.x ? 1 : -1;
                e.wanderTargetX = p.pos.x + offsetSide * (4.2 + Math.random() * 2.2);
                e.wanderTargetZ = (Math.random() - 0.5) * 4.8;
            }
            const tx = e.wanderTargetX - e.pos.x;
            const tz = e.wanderTargetZ - e.pos.z;
            const dist = Math.hypot(tx, tz);
            if (dist > 0.6) {
                e.vel.x = (tx / dist) * e.speed * 0.85;
                e.vel.z = (tz / dist) * e.speed * 0.68;
                e.state = 'WALK';
                e.playAnim('Walk', true, 0.95, 0.14);
            } else {
                e.vel.set(0, 0, 0);
                e.state = 'IDLE';
                e.playAnim('Idle', true, 1.0, 0.14);
            }
            return;
        }

        // Assigned left/right flanker: approach, occasionally sprint-charge, and strike by original attackFreq!
        const idealDist = e.isBoss || e.role === 'mini_boss' ? 2.15 : 1.75;
        const slotX = p.pos.x + e.flankSide * idealDist;
        const slotZ = p.pos.z + (e.flankSide > 0 ? 0.12 : -0.12);
        const toX = slotX - e.pos.x;
        const toZ = slotZ - e.pos.z;
        const slotDist = Math.hypot(toX, toZ);
        const playerDistX = Math.abs(dx);
        const playerDistZ = Math.abs(dz);

        // Occasional sprint-charge from distance (Enemy.java:365-376)
        if (!e.charging && playerDistX > 4.6 && playerDistZ < 1.2 && Math.random() < dt * (0.25 + e.attackFreq * 0.04)) {
            e.charging = true;
            e.chargeTimer = 1.1;
        }
        if (e.charging) {
            e.chargeTimer -= dt;
            if (e.chargeTimer <= 0 || playerDistX <= idealDist + 0.5) {
                e.charging = false;
                if (playerDistX <= idealDist + 0.7 && playerDistZ <= 1.1 && p.isHittable()) {
                    e.attackCooldown = Math.max(0.55, 2.05 - e.attackFreq * 0.13);
                    e.triggerEnemyWindup();
                    return;
                }
            } else {
                e.vel.x = Math.sign(dx) * e.runSpeed;
                e.vel.z = Math.sign(dz) * e.speed * 0.45;
                e.state = 'RUN';
                e.playAnim('Run', true, 1.25, 0.08);
                return;
            }
        }

        if (playerDistX <= idealDist + 0.55 && playerDistZ <= 1.05 && e.attackCooldown <= 0 && p.isHittable()) {
            // Cooldown mirrors original *_attack_frequency (2 -> ~1.8s, 6 -> ~1.1s, 10 -> ~0.72s, 12 -> ~0.55s)
            const baseCd = Math.max(0.48, 2.05 - e.attackFreq * 0.13);
            e.attackCooldown = baseCd + Math.random() * 0.35;
            e.triggerEnemyWindup();
            return;
        }

        if (slotDist > 0.42) {
            e.vel.x = (toX / slotDist) * e.speed;
            e.vel.z = (toZ / slotDist) * e.speed * 0.78;
            e.state = 'WALK';
            e.playAnim('Walk', true, Math.max(0.9, e.speed / 2.4), 0.12);
        } else {
            e.vel.x = 0;
            e.vel.z = 0;
            e.state = 'IDLE';
            e.playAnim('Idle', true, 1.0, 0.12);
        }
    }

    /**
     * Checks whether any living enemy or wild dog is within close-quarters melee distance
     * so Lyra Flamebow automatically draws her Elven Sword up close and shoots Arrows at range!
     */
    isCloseRangeForArcher() {
        const p = this.player;
        if (!p || !p.isArcherHero) return true;
        // When airborne with Sky Firehawks overhead and no close ground foe, prefer shooting sky arrows!
        for (const e of this.enemies) {
            if (!e.isHittable()) continue;
            const dx = e.pos.x - p.pos.x;
            const dz = Math.abs(e.pos.z - p.pos.z);
            if (Math.abs(dx) <= 2.75 && dz <= 1.35) return true;
        }
        for (const dog of this.wildDogs) {
            if (!dog.isHittable()) continue;
            const dx = dog.pos.x - p.pos.x;
            const dz = Math.abs(dog.pos.z - p.pos.z);
            if (Math.abs(dx) <= 2.75 && dz <= 1.35) return true;
        }
        return false;
    }

    checkPlayerAttackHits() {
        const p = this.player;
        if (!p.isInActiveAttackWindow()) return;

        const heroDef = HEROES[this.selectedHeroIdx];
        const isWhirlwind = p.state === 'WHIRLWIND';

        // Special handling for the natural 4th-hit 3× 360° Whirlwind Blade / Arrow Cyclone!
        if (isWhirlwind) {
            const rev = p.whirlwindRevPending;
            p.whirlwindRevPending = -1;
            const isFinalSpin = rev === 2;
            const accentHex = new THREE.Color(heroDef.accentColor).getHex();

            if (p.isArcherHero) {
                this.sound.playArrowRelease();
                // Fire 4 radial blazing starlight arrows on every 360° spin revolution!
                for (const [ax, az] of [[1, 0], [-1, 0], [0.85, 0.52], [-0.85, -0.52]]) {
                    this.vfx.spawnHeroArrow(p.pos, ax, az, { damage: isFinalSpin ? 12 : 9, heavy: isFinalSpin });
                }
            } else {
                this.sound.playSlash(true);
            }
            this.vfx.spawnSlashArc(p.pos, p.facingRight, 'spin', isFinalSpin ? 0xffe066 : accentHex);
            if (rev === 0) {
                this.spawnDamagePopup(p.pos, p.isArcherHero ? '🏹 360° ARROW CYCLONE!' : '⚔ 360° WHIRLWIND!', 'dmg-crit');
                this.voice.trigger(heroDef, 'whirlwind', { combo: this.comboCount, enemiesLeft: this.enemies.length, priority: true });
            }

            const dmg = isFinalSpin ? 12 : MELEE_DAMAGE;
            const radius = 3.55;
            let landedAny = false;

            for (const e of this.enemies) {
                if (!e.isHittable()) continue;
                const dx = e.pos.x - p.pos.x;
                const dz = e.pos.z - p.pos.z;
                const dist = Math.hypot(dx, dz);
                if (dist <= radius) {
                    // Radial outward knockback away from the spinning hero in all 360°!
                    const knockDir = dx >= 0 ? 1 : -1;
                    const minFloor = this.getBossMinHpFloor(e);
                    if (e.takeHit(dmg, knockDir, isFinalSpin, minFloor)) {
                        landedAny = true;
                        const hitPos = e.pos.clone().add(new THREE.Vector3(0, 1.35, 0.25));
                        this.vfx.spawnHitBurst(hitPos, isFinalSpin ? 0xff7b18 : 0xffe07a, isFinalSpin);

                        if (e.role === 'thief') {
                            this.vfx.spawnPickup(e.drop || 'potion', e.pos);
                            this.spawnDamagePopup(e.pos, e.drop === 'food' ? 'FOOD!' : 'POTION!', 'dmg-magic');
                            this.score += 100;
                        } else {
                            const guarded = minFloor > 0 && e.hp === minFloor;
                            const label = guarded ? 'GUARDS FIRST!' : isFinalSpin ? `CYCLONE -${dmg}!` : `-${dmg}`;
                            this.spawnDamagePopup(e.pos, label, isFinalSpin ? 'dmg-crit' : 'dmg-enemy');
                            this.score += isFinalSpin ? 60 : 25;
                            this.comboCount++;
                            this.comboDecayTimer = 2.8;
                            if (this.comboCount >= 2) {
                                this.ui.comboBadge.textContent = `${this.comboCount} HIT COMBO!`;
                                this.ui.comboBadge.classList.remove('hidden');
                            }
                            if (e.state === 'DEAD') this.onEnemyKilled(e);
                        }
                    }
                }
            }

            for (const dog of this.wildDogs) {
                if (!dog.isHittable()) continue;
                const ddx = dog.pos.x - p.pos.x;
                const ddz = dog.pos.z - p.pos.z;
                if (Math.hypot(ddx, ddz) <= radius) {
                    const knockDir = ddx >= 0 ? 1 : -1;
                    const killed = dog.takeDamage(dmg, knockDir, isFinalSpin);
                    landedAny = true;
                    this.vfx.spawnHitBurst(dog.pos.clone().add(new THREE.Vector3(0, 0.7, 0)), 0xffe07a, isFinalSpin);
                    this.spawnDamagePopup(dog.pos, killed ? '🐺 HOUND SLAIN!' : `-${dmg}`, isFinalSpin ? 'dmg-crit' : 'dmg-enemy');
                    if (killed) this.onWildDogKilled(dog);
                }
            }

            if (landedAny) {
                this.sound.playHit(isFinalSpin);
                this.hitStopTimer = isFinalSpin ? 0.065 : 0.025;
                this.addCameraShake(isFinalSpin ? 0.28 : 0.12, isFinalSpin ? 0.28 : 0.10);
                this.updatePlayerHud();
            }
            return;
        }

        if (!p.slashSpawned) {
            p.slashSpawned = true;
            if (p.isArcherHero && !p.archerMeleeMode) {
                // Playable Archer Champion (Lyra Flamebow) at LONG RANGE: loose gleaming piercing arrows straight from her bow hand!
                p.attackHitApplied = true;
                this.sound.playArrowRelease();
                const dirX = p.facingRight ? 1 : -1;
                const bowOrigin = p.getArrowLaunchPoint();
                if (p.state === 'SPIN') {
                    // 360° Spin Volley: twin arrows flying left & right!
                    this.vfx.spawnHeroArrow(bowOrigin, 1, 0, { damage: 10, heavy: true, exactOrigin: true });
                    this.vfx.spawnHeroArrow(bowOrigin, -1, 0, { damage: 10, heavy: true, exactOrigin: true });
                    this.vfx.spawnSlashArc(p.pos, p.facingRight, 'spin', 0x38ff9c);
                } else if (!p.onGround) {
                    // Jump-Shot: fires angled toward airborne Sky Firehawks (or crisp forward aerial arrow!)
                    const nearBird = this.skyBirds.find((b) => b.alive && Math.abs(b.pos.x - p.pos.x) < 11);
                    const vy = nearBird ? Math.max(0.5, (nearBird.pos.y - bowOrigin.y) * 2.2) : 0.4;
                    this.vfx.spawnHeroArrow(bowOrigin, dirX, 0, { damage: 11, heavy: true, vy, exactOrigin: true });
                } else {
                    const isFinisher = p.state === 'ATTACK_3' && !p.comboQueued;
                    const dmg = isFinisher ? 12 : p.state === 'ATTACK_2' ? 9 : MELEE_DAMAGE;
                    this.vfx.spawnHeroArrow(bowOrigin, dirX, 0, { damage: dmg, heavy: isFinisher, exactOrigin: true });
                    if (isFinisher) {
                        // 3rd-shot rapid fan adds a slight angled twin arrow!
                        this.vfx.spawnHeroArrow(bowOrigin, dirX, 0.24, { damage: 9, heavy: false, exactOrigin: true });
                        this.vfx.spawnHeroArrow(bowOrigin, dirX, -0.24, { damage: 9, heavy: false, exactOrigin: true });
                    }
                }
                return;
            }
            const type = p.state === 'SPIN' ? 'spin' : p.state === 'ATTACK_3' ? 'attack3' : p.state === 'ATTACK_2' ? 'attack2' : 'attack1';
            const col = p.state === 'SPIN' || p.state === 'ATTACK_3' || p.isArcherHero ? new THREE.Color(heroDef.accentColor).getHex() : 0x8be4ff;
            this.vfx.spawnSlashArc(p.pos, p.facingRight, type, col);
        }

        const isSpin = p.state === 'SPIN';
        // If the 4th-hit Whirlwind is queued during Attack 3, keep foes staggered so all 3 spins connect!
        const isHeavy = (p.state === 'ATTACK_3' && !p.comboQueued) || isSpin || !p.onGround;
        const reachX = isSpin ? 2.95 : p.state === 'ATTACK_3' ? 2.75 : 2.45;
        const reachZ = isSpin ? 2.15 : 1.30;
        const dmg = MELEE_DAMAGE; // Exact original collider ATTACK 8!

        let landedAny = false;
        for (const e of this.enemies) {
            if (!e.isHittable()) continue;
            const dx = e.pos.x - p.pos.x;
            const dz = Math.abs(e.pos.z - p.pos.z);
            const inFront = isSpin || (p.facingRight ? dx > -0.65 && dx < reachX : dx < 0.65 && dx > -reachX);
            const inDist = Math.abs(dx) <= reachX && dz <= reachZ;

            if (inFront && inDist) {
                const knockDir = dx >= 0 ? 1 : -1;
                const minFloor = this.getBossMinHpFloor(e);
                if (e.takeHit(dmg, knockDir, isHeavy, minFloor)) {
                    landedAny = true;
                    const hitPos = e.pos.clone().add(new THREE.Vector3(0, 1.35, 0.25));
                    this.vfx.spawnHitBurst(hitPos, isHeavy ? 0xff9430 : 0xffe07a, isHeavy);

                    if (e.role === 'thief') {
                        this.vfx.spawnPickup(e.drop || 'potion', e.pos);
                        this.spawnDamagePopup(e.pos, e.drop === 'food' ? 'FOOD!' : 'POTION!', 'dmg-magic');
                        this.score += 100;
                    } else {
                        const guarded = minFloor > 0 && e.hp === minFloor;
                        const label = guarded ? 'GUARDS FIRST!' : isHeavy ? `-${dmg} KNOCKDOWN!` : `-${dmg}`;
                        this.spawnDamagePopup(e.pos, label, isHeavy ? 'dmg-crit' : 'dmg-enemy');
                        this.score += 20;
                        this.comboCount++;
                        this.comboDecayTimer = 2.6;
                        if (this.comboCount >= 2) {
                            this.ui.comboBadge.textContent = `${this.comboCount} HIT COMBO!`;
                            this.ui.comboBadge.classList.remove('hidden');
                        }
                        if (e.state === 'DEAD') this.onEnemyKilled(e);
                    }
                }
            }
        }

        // Ground/Jump/Spin melee strikes also slice and KILL attacking Wild Dogs / Hellhounds!
        for (const dog of this.wildDogs) {
            if (!dog.isHittable()) continue;
            const ddx = dog.pos.x - p.pos.x;
            const ddz = Math.abs(dog.pos.z - p.pos.z);
            const inFront = isSpin || (p.facingRight ? ddx > -0.75 && ddx < reachX + 0.25 : ddx < 0.75 && ddx > -(reachX + 0.25));
            if (inFront && Math.abs(ddx) <= reachX + 0.25 && ddz <= reachZ + 0.25) {
                const knockDir = ddx >= 0 ? 1 : -1;
                const killed = dog.takeDamage(dmg, knockDir, isHeavy);
                landedAny = true;
                this.vfx.spawnHitBurst(dog.pos.clone().add(new THREE.Vector3(0, 0.7, 0)), isHeavy ? 0xff9430 : 0xffe07a, isHeavy);
                this.spawnDamagePopup(dog.pos, killed ? '🐺 HOUND SLAIN!' : `-${dmg}`, killed ? 'dmg-crit' : 'dmg-enemy');
                this.comboCount++;
                this.comboDecayTimer = 2.6;
                if (this.comboCount >= 2) {
                    this.ui.comboBadge.textContent = `${this.comboCount} HIT COMBO!`;
                    this.ui.comboBadge.classList.remove('hidden');
                }
                if (killed) this.onWildDogKilled(dog);
            }
        }

        // Airborne Jump-Slash hits flying Sky Firebirds (ground slashes cannot reach them!)
        if (!p.onGround && p.pos.y >= 0.72) {
            for (const b of this.skyBirds) {
                if (!b.alive) continue;
                const bdx = b.pos.x - p.pos.x;
                const bdz = Math.abs(b.pos.z - p.pos.z);
                if (Math.abs(bdx) <= 2.95 && bdz <= 1.65) {
                    if (b.takeHit(MELEE_DAMAGE)) {
                        landedAny = true;
                        this.vfx.spawnHitBurst(b.pos, 0xffaa30, true);
                        this.spawnDamagePopup(b.pos, b.alive ? `SKY HIT -${MELEE_DAMAGE}!` : '🔥 FIREBIRD SLAIN!', 'dmg-crit');
                        this.score += 100;
                        if (!b.alive) this.onSkyBirdKilled(b);
                    }
                }
            }
        }

        if (landedAny) {
            p.attackHitApplied = true;
            this.sound.playHit(isHeavy);
            this.hitStopTimer = isHeavy ? 0.060 : 0.032;
            this.addCameraShake(isHeavy ? 0.20 : 0.09, isHeavy ? 0.20 : 0.08);
            this.voice.trigger(heroDef, 'hit', { combo: this.comboCount, enemiesLeft: this.enemies.length });
            this.updatePlayerHud();
        }
    }

    maybeDropHealthPill(pos, isMajor = false) {
        if (!this.player) return;
        this.killsSinceHealthDrop = (this.killsSinceHealthDrop || 0) + 1;

        const injured = this.player.hp < this.player.maxHp;
        const lowHp = this.player.hp <= this.player.maxHp * 0.5;
        let chance = 0.14;
        if (isMajor) {
            chance = injured ? 1.0 : 0.72;
        } else if (injured && this.killsSinceHealthDrop >= 4) {
            chance = 1.0; // Guaranteed health pill pity drop after 4 kills when hurt!
        } else if (lowHp) {
            chance = 0.42;
        } else if (injured) {
            chance = 0.26;
        }

        if (Math.random() < chance) {
            this.killsSinceHealthDrop = 0;
            this.vfx.spawnPickup('health_pill', new THREE.Vector3(pos.x, 0, pos.z));
        }
    }

    onWildDogKilled(dog) {
        this.kills++;
        this.score += dog.isHellhound ? 260 : 180;
        this.sound.playDogDeath();
        this.vfx.spawnHitBurst(dog.pos.clone().add(new THREE.Vector3(0, 0.6, 0)), dog.isHellhound ? 0xff4c1c : 0xffd066, true);
        this.maybeDropHealthPill(dog.pos, false);
        this.voice.trigger(HEROES[this.selectedHeroIdx], 'kill', { combo: this.comboCount, enemiesLeft: this.enemies.length });
        this.updatePlayerHud();
    }

    onSkyBirdKilled(bird) {
        this.kills++;
        this.score += 400;
        this.sound.playBirdScreech();
        this.vfx.spawnHitBurst(bird.pos, 0xffe066, true);
        // Reward jump-kill with a glowing Potion or Food pickup on the road below!
        const dropPos = new THREE.Vector3(bird.pos.x, 0, bird.pos.z);
        this.vfx.spawnPickup(Math.random() < 0.6 ? 'potion' : 'food', dropPos);
        this.voice.trigger(HEROES[this.selectedHeroIdx], 'bird_kill', { priority: true });
        this.updatePlayerHud();
    }

    applyDamageToPlayer(dmg, knockDir, heavy, unblockable = false) {
        if (!this.player || !this.player.isHittable()) return;

        // Directional Front-Only Shield Block!
        // Front blows, arrows, axes & knives clang off the raised shield for 0 damage;
        // back attacks & overhead boss AoE meteors pierce through (run out of boss magic zones!).
        if (!unblockable && this.player.canBlockFromDirection(knockDir)) {
            this.player.onShieldBlocked(knockDir);
            this.sound.playShieldBlock();
            this.vfx.spawnBlockSparks(this.player.pos, this.player.facingRight);
            this.spawnDamagePopup(this.player.pos, '🛡 BLOCKED!', 'dmg-block');
            this.voice.trigger(HEROES[this.selectedHeroIdx], 'block', { priority: true });
            this.addCameraShake(0.12, 0.11);
            this.hitStopTimer = 0.045;
            return;
        }

        const wasBackstab = !unblockable && this.player.isBlocking;
        if (this.player.takeHit(dmg, knockDir, heavy || wasBackstab)) {
            this.damageTaken += dmg;
            this.comboCount = 0;
            this.ui.comboBadge.classList.add('hidden');
            this.sound.playHit(heavy || wasBackstab);
            this.vfx.spawnHitBurst(this.player.pos.clone().add(new THREE.Vector3(0, 1.35, 0.2)), 0xff4228, heavy || wasBackstab);
            const label = unblockable ? `☄ METEOR -${dmg}!` : wasBackstab ? `BACKSTAB -${dmg}!` : `-${dmg}`;
            this.spawnDamagePopup(this.player.pos, label, 'dmg-player');
            this.voice.trigger(HEROES[this.selectedHeroIdx], 'hurt');
            this.addCameraShake(0.22, 0.22);
            this.hitStopTimer = 0.045;
            this.updatePlayerHud();
        }
    }

    checkEnemyAttackHit(e) {
        if (!this.player || !this.player.isHittable()) return;
        if (!e.isInActiveAttackWindow()) return;

        if (!e.slashSpawned) {
            e.slashSpawned = true;
            this.vfx.spawnSlashArc(e.pos, e.facingRight, 'attack1', 0xff5238);
            this.sound.playSlash(e.heavyKnockdown);
        }

        const dx = this.player.pos.x - e.pos.x;
        const dz = Math.abs(this.player.pos.z - e.pos.z);
        const reach = e.isBoss || e.role === 'mini_boss' ? 2.55 : 2.15;
        const inFront = e.facingRight ? dx > -0.4 && dx < reach : dx < 0.4 && dx > -reach;

        if (inFront && dz < 1.1 && this.player.pos.y < 1.15) {
            e.attackHitApplied = true;
            const knockDir = dx >= 0 ? 1 : -1;
            const heavy = e.heavyKnockdown || e.charging || Math.random() < 0.25;
            this.applyDamageToPlayer(e.damage, knockDir, heavy);
        }
    }

    onEnemyKilled(e) {
        this.kills++;
        this.score += e.isBoss ? 1500 : e.role === 'mini_boss' ? 600 : 250;
        this.maybeDropHealthPill(e.pos, Boolean(e.isBoss || e.role === 'mini_boss'));
        this.voice.trigger(HEROES[this.selectedHeroIdx], 'kill', {
            combo: this.comboCount,
            enemiesLeft: Math.max(0, this.enemies.length - 1),
            priority: Boolean(e.isBoss || e.role === 'mini_boss'),
        });
        this.updatePlayerHud();
    }

    resolveBodySeparation(minX, maxX) {
        const all = [];
        if (this.player && this.player.isSolid()) all.push(this.player);
        for (const e of this.enemies) {
            if (e.isSolid()) all.push(e);
        }

        for (let i = 0; i < all.length; i++) {
            for (let j = i + 1; j < all.length; j++) {
                const a = all[i];
                const b = all[j];
                if (Math.abs(a.pos.y - b.pos.y) > 1.3) continue;

                const dx = b.pos.x - a.pos.x;
                const dz = (b.pos.z - a.pos.z) * 1.45;
                const dist = Math.hypot(dx, dz);
                const minDist = a.bodyRadius + b.bodyRadius;
                if (dist < minDist) {
                    const overlap = (minDist - dist) * 0.52;
                    let nx = dist > 0.001 ? dx / dist : (i % 2 === 0 ? 1 : -1);
                    let nz = dist > 0.001 ? dz / dist : 0;
                    a.pos.x = Math.max(minX, Math.min(maxX, a.pos.x - nx * overlap));
                    b.pos.x = Math.max(minX, Math.min(maxX, b.pos.x + nx * overlap));
                    a.pos.z = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, a.pos.z - nz * overlap * 0.65));
                    b.pos.z = Math.max(ROAD_MIN_Z, Math.min(ROAD_MAX_Z, b.pos.z + nz * overlap * 0.65));
                    a.root.position.copy(a.pos);
                    b.root.position.copy(b.pos);
                }
            }
        }
    }

    onStageCleared() {
        this.mode = 'STAGE_CLEAR';
        this.stageClearTimer = 2.6;
        // Original arcade preserves health & potions between stages (campfire stages provide food!)
        this.savedHp = this.player.hp;
        this.savedPotions = this.player.potions;
        this.savedLives = this.player.lives;

        this.player.state = 'CHEER';
        this.player.playAnim('Cheer', true, 1.1, 0.14);
        this.sound.startBgm('victory');
        this.showBanner(`★ ${STAGES[this.stageIdx].title} CLEARED! ★`, 2.5);
    }

    advanceToNextStage() {
        const current = STAGES[this.stageIdx];
        if (this.stageIdx >= STAGES.length - 1) {
            if (current.endingDialog) {
                this.showDialog('KING OF YURIA', current.endingDialog, () => this.showEndScreen(true));
            } else {
                this.showEndScreen(true);
            }
        } else {
            this.loadStage(this.stageIdx + 1, true);
        }
    }

    showEndScreen(victory) {
        this.mode = victory ? 'VICTORY' : 'GAME_OVER';
        this.sound.startBgm(victory ? 'victory' : 'campfire');

        // Exact Player.java:150 Strength Rating formula: 0.075 * (score / usedLives)
        const strength = 0.075 * (this.score / Math.max(1, this.usedLives));
        const grade =
            strength >= 800 ? 'S+' :
            strength >= 520 ? 'S' :
            strength >= 320 ? 'A' :
            strength >= 180 ? 'B' :
            strength >= 80  ? 'C' : 'D';

        this.ui.endTitle.textContent = victory ? 'VICTORY — ZIKLAG & THE BROKEN CITIES RESTORED!' : 'EXPEDITION FALLEN IN BATTLE';
        this.ui.endSubtitle.textContent = victory
            ? `${HEROES[this.selectedHeroIdx].name} led the 4 champions to shatter the ravaging horde, free the captives of Ziklag, and recover all that was lost!`
            : `Fallen during ${STAGES[this.stageIdx].title}. Rise again — the captives of Ziklag still count on you!`;
        this.ui.endGrade.textContent = `${grade} (${strength.toFixed(1)})`;
        this.ui.endStats.innerHTML = `
            <div><span>SCORE</span><strong>${this.score.toLocaleString()}</strong></div>
            <div><span>FOES VANQUISHED</span><strong>${this.kills}</strong></div>
            <div><span>MAGIC CAST</span><strong>${this.magicUsed}</strong></div>
            <div><span>LIVES USED</span><strong>${this.usedLives}</strong></div>
        `;
        this.ui.endPrimaryBtn.textContent = victory ? '⚔ Launch New Expedition' : '⚔ Continue Current Stage';
        this.ui.endOverlay.classList.remove('hidden');
    }

    // =========================================================================
    // CAMERA & HUD PROJECTION
    // =========================================================================
    updateCamera(dt) {
        if (!this.player) return;
        const stageDef = STAGES[this.stageIdx];
        if (stageDef && stageDef.isBonus) {
            this.camX = 0;
        } else {
            const maxCam = this.waveActive ? this.waveLockX : Math.max(0, this.stageMaxX - 10);
            const desiredX = Math.max(0, Math.min(maxCam, this.player.pos.x + 1.8));
            this.camX += (desiredX - this.camX) * Math.min(1, dt * 5.2);
        }

        let sx = 0;
        let sy = 0;
        if (this.shakeTimer > 0) {
            this.shakeTimer -= dt;
            const k = Math.max(0, this.shakeTimer * 4);
            sx = (Math.random() - 0.5) * 2 * this.shakeMag * Math.min(1, k);
            sy = (Math.random() - 0.5) * 2 * this.shakeMag * Math.min(1, k);
        }

        this.camera.position.set(this.camX + sx, 4.95 + sy, 12.2);
        this.camera.lookAt(this.camX + sx * 0.4, 1.55, -0.3);
    }

    updatePlayerHud() {
        if (!this.player) return;
        const heroDef = HEROES[this.selectedHeroIdx];
        this.ui.heroPortrait.src = heroDef.portrait;
        this.ui.heroName.textContent = heroDef.name;
        this.ui.heroLives.textContent = `❤ ×${this.player.lives}`;
        const pct = Math.max(0, Math.min(100, (this.player.hp / this.player.maxHp) * 100));
        this.ui.hpFill.style.width = `${pct}%`;
        const bars = (this.player.hp / ENERGY_PER_BAR).toFixed(1).replace(/\.0$/, '');
        this.ui.hpText.textContent = `${bars}/5 BARS (${Math.ceil(this.player.hp)})`;
        this.ui.scoreVal.textContent = this.score.toLocaleString();

        const nextTier = getHeroMagicTier(heroDef, this.player.potions);
        this.ui.magicLabel.textContent = nextTier
            ? `${heroDef.magicName} • ${nextTier.damage} DMG (1✦) [D]`
            : `NO MAGIC MARBLES [D]`;

        this.ui.potionRow.innerHTML = '';
        for (let i = 0; i < this.player.maxPotions; i++) {
            const gem = document.createElement('span');
            gem.className = `potion-gem ${i < this.player.potions ? 'filled' : ''}`;
            this.ui.potionRow.appendChild(gem);
        }
    }

    updateWorldHpBars() {
        const w = window.innerWidth;
        const h = window.innerHeight;
        // Update hero speech bubble projection right over the champion's head
        if (this.ui.speechBubble && this.heroSpeechTimer > 0 && this.player) {
            this.heroSpeechTimer -= 0.016;
            if (this.heroSpeechTimer <= 0) {
                this.ui.speechBubble.classList.add('hidden');
            } else {
                this.projVec.copy(this.player.pos);
                this.projVec.y += 2.85;
                this.projVec.project(this.camera);
                const sx = (this.projVec.x * 0.5 + 0.5) * w;
                const sy = (-this.projVec.y * 0.5 + 0.5) * h;
                this.ui.speechBubble.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
            }
        }

        for (const [enemy, refs] of this.hpBarEls.entries()) {
            const isBird = enemy instanceof SkyFirebird;
            const isDog = enemy instanceof WildDog3D;
            if (((isBird || isDog) && !enemy.alive) || (!isBird && !isDog && (enemy.state === 'DEAD' || enemy.state === 'RUN_AWAY'))) {
                refs.wrap.style.display = 'none';
                continue;
            }
            this.projVec.copy(enemy.pos);
            this.projVec.y += isBird ? 0.95 : isDog ? 1.45 : enemy.isBoss || enemy.role === 'mini_boss' ? 2.95 : 2.35;
            this.projVec.project(this.camera);
            if (this.projVec.z > 1 || this.projVec.x < -1.1 || this.projVec.x > 1.1) {
                refs.wrap.style.display = 'none';
                continue;
            }
            const sx = (this.projVec.x * 0.5 + 0.5) * w;
            const sy = (-this.projVec.y * 0.5 + 0.5) * h;
            refs.wrap.style.display = 'block';
            refs.wrap.style.transform = `translate(${sx - 44}px, ${sy - 20}px)`;
            if (isBird) {
                refs.nameEl.textContent = '🔥 Sky Firebird (JUMP!)';
                refs.fill.style.width = `${Math.max(0, (enemy.hp / enemy.maxHp) * 100)}%`;
            } else if (isDog) {
                refs.nameEl.textContent = enemy.isHellhound ? '🔥 Hellhound' : '🐺 Wild Dog';
                refs.fill.style.width = `${Math.max(0, (enemy.hp / enemy.maxHp) * 100)}%`;
            } else if (enemy.role === 'thief') {
                const icon = enemy.drop === 'food' ? '🍖' : '✦';
                refs.nameEl.textContent = `${enemy.name} ${icon}×${enemy.itemCount}`;
                refs.fill.style.width = `${Math.min(100, (enemy.itemCount / 3) * 100)}%`;
            } else {
                refs.fill.style.width = `${Math.max(0, (enemy.hp / enemy.maxHp) * 100)}%`;
            }
        }
    }

    updateBossBar() {
        const boss = this.enemies.find((e) => (e.isBoss || e.role === 'mini_boss') && e.state !== 'DEAD');
        if (!boss) {
            this.ui.bossBox.classList.add('hidden');
            return;
        }
        this.ui.bossBox.classList.remove('hidden');
        const guarded = this.getBossMinHpFloor(boss) > 0;
        this.ui.bossName.textContent = guarded ? `${boss.name}  (GUARDED)` : boss.name;
        this.ui.bossFill.style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
    }
}

window.addEventListener('DOMContentLoaded', () => {
    try {
        window.__goldenAxe = new GoldenAxeWebGame();
    } catch (err) {
        console.error('Golden Axe init error:', err);
        const lbl = document.getElementById('loading-label');
        if (lbl) lbl.textContent = `Init error: ${err.message}`;
    }
});
