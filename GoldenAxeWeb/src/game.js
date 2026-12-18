import * as THREE from 'three';
import { RenderPipeline } from './render/pipeline.js';
import { LightPool, VirtualLight } from './render/lights.js';
import { SoundEngine } from './audio.js';
import { HeroVoiceEngine } from './voice.js';
import { SkyFirebird, preloadSkyBirdModel } from './skyBirds.js';
import { WildDog3D, preloadWildDogModels } from './wildDog.js';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { StageWorld3D, ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { VfxManager } from './vfx.js';
import { GraveFx } from './graveFx.js';
import { Fighter3D, loadCachedModel } from './fighter.js';
import { CombatDirector } from './ai.js';
import { FightCamera } from './fightCamera.js';
import { BossMoves } from './bossMoves.js';
import { Hud } from './hud.js';
import { LootRunner } from './runner.js';
import { SlaveCaravan } from './caravan.js';
import { Grapple } from './grapple.js';
import { preloadWarHorse } from './warHorse.js';
import { Cavalry, preloadCavalry } from './cavalry.js';
import { Interlude } from './interlude.js';
import { Finale } from './finale.js';
import { Prologue } from './prologue.js';
import { Scoreboard } from './scoreboard.js';
import { formatTime, newId } from './highScores.js';
import { TOUCH } from './platform.js';
import { freeMemory, watchMemory } from './phoneMemory.js';
import { TouchPad } from './touch.js';
import {
    HEROES, ENEMY_ARCHETYPES, CAPTIVE_MODELS, STAGES, DIFFICULTIES, HERO_POWER_NAME,
    VALOR_MAX, ART_LEVELS, ART_UNIT_POWER, ART_REACH, ART_LOCKOUT, RUNNER_MODEL, MELEE_DAMAGE, stageCaptives, stageNeed, rescueTitle, RESCUE_NEED,
} from './stages.js';

const SETTINGS_KEY = 'ziklag.settings.v1';
const SAVE_KEY = 'ziklag.save.v1';
// Campaign totals carried in a save, written at the start of every chapter.
const SAVED_STATS = ['score', 'kills', 'bestCombo', 'damageTaken', 'revivesUsed', 'captivesFreed', 'captivesLost', 'rescueStreak', 'rescueBoon', 'lives', 'parries', 'campaignTime', 'attacksUsed', 'valor', 'bonusMaxHp'];
// What a chapter played again is put back to.
const CHAPTER_START_STATS = ['captivesFreed', 'captivesLost', 'rescueStreak', 'rescueBoon', 'lives', 'score', 'valor', 'bonusMaxHp'];
const RESCUE_SCORE = 1000;       // for each person freed, before the streak
const VALOR_CAP = VALOR_MAX * ART_LEVELS;
const SPOILS_TIME = 5;           // seconds to gather the rewards once the last boss is down; then the chapter ends
const SPOILS_LEAST = 2.4;        // never sooner than this, even with everything picked up
const CIRCLE_DRAIN = 0.2;        // share of the hero's full health a boss's burning circle takes each second (times enemyDamage)
const CIRCLE_TICK = 0.25;
// How near the hero somebody has to be for the view to make room for him.
const FIGHT_REACH = 8;
const STRIKE_REACH = 10.5;       // a boss, a rider, or anybody who can shoot, throw or cast from there
const RUN_ON = 0.4;              // seconds sooner that it makes room for somebody he is running at
// How far up the road from where a fight is held the hero can go. It is to the edge of the picture, whatever its shape,
// but never less than the first of these, nor so far as the second, where the next wagon's guards are waiting.
const HELD_LEAST = 7.6;
const HELD_MOST = 10.5;
const ENTRY_ROOM = 5;            // nobody walks into the picture nearer to the hero than this
const WALK_ON = 2.5;             // a click at the very edge of the picture takes him this much further than that
// The select screen's line-up: evenly spread and centred, closing up as the company grows.
const HERO_GAP = Math.min(2.5, 8 / Math.max(1, HEROES.length - 1));
const HERO_XS = HEROES.map((_, i) => (i - (HEROES.length - 1) / 2) * HERO_GAP);
const ATTACK_STATES = ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND'];
const MOVE_LOCKED = ['ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'SPIN', 'WHIRLWIND', 'MAGIC', 'HIT', 'KNOCKDOWN', 'GET_UP', 'DEAD', 'DASH', 'KICK', 'KNEE', 'BACKHAND', 'DIVE', 'RECOVER', 'HELD'];
const LIGHTS_BY_QUALITY = { mobile: 1, low: 1, medium: 2, high: 3, ultra: 3 };
const AMBIENCE_BY_ENV = { ashes: 'fire', negev: 'wind', besor: 'stream', thornwood: 'forest', nightpass: 'rain', hollow: 'forest', camp: 'fire', palace: 'fire', stronghold: 'wind' };
// Chapter order of saves written before chapters were stored by id.
const LEGACY_STAGE_IDS = ['ashes', 'negev', 'besor', 'nightpass', 'camp', 'stronghold'];

// Below this, whoever is falling is not coming back.
const FALL_DEATH_Y = -7;

// On a phone whose screen shows 120 pictures a second every other one is enough: it stays cooler, and the battery lasts.
const LEAST_FRAME = TOUCH ? 10 : 0;     // ms
if (TOUCH) watchMemory();

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

function loadSettings() {
    const base = { quality: 'auto', sound: true, voice: true, voiceChosen: false, shake: true, musicVolume: 0.6, sfxVolume: 0.9, difficulty: 'warrior', hero: 0 };
    try {
        const saved = { ...base, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
        // Hero voice is on unless the player has switched it off themselves.
        if (!saved.voiceChosen) saved.voice = true;
        return saved;
    } catch {
        return base;
    }
}

class Game {
    constructor() {
        this.settings = loadSettings();
        this.hud = new Hud();
        this.canvas = document.getElementById('game-canvas');

        this.pipeline = new RenderPipeline(this.canvas, { quality: this.settings.quality });
        this.renderer = this.pipeline.renderer;
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.3, 600);
        this.camera.position.set(0, 2.6, 9.6);
        this.camera.lookAt(0, 1.4, -0.4);

        this.world = new StageWorld3D(this.scene, this.pipeline);
        this.lightPool = new LightPool(this.scene, LIGHTS_BY_QUALITY[this.pipeline.qualityName] || 2);
        this.lightFocus = new THREE.Vector3();
        this.vfx = new VfxManager(this.scene);
        this.sound = new SoundEngine();
        this.voice = new HeroVoiceEngine((line, speaker, dur) => {
            // the battle subtitle belongs to the fight HUD, which the title screen hides: there the line goes under the hero's name
            if (this.mode === 'TITLE') this.hud.heroQuote(line, dur || 3.2);
            else this.hud.subtitle(line, dur || 2.6, speaker || '');
        });
        this.retargeter = new MixamoAnimRetargeter();
        this.director = new CombatDirector(this);
        this.grapple = new Grapple(this);
        this.interlude = new Interlude(this);   // the night vigil shown between chapters
        this.finale = new Finale(this);         // the breaking of the great gate, when the last chapter is won
        this.prologue = new Prologue(this);     // the opening: the raid on Ziklag, before the title screen
        this.scoreboard = new Scoreboard();     // the player's name and the high scores

        this.playGroup = new THREE.Group();
        this.selectGroup = new THREE.Group();
        this.scene.add(this.playGroup, this.selectGroup);
        this.graveFx = new GraveFx(this.playGroup);
        this.bossMoves = new BossMoves(this);
        this.cavalry = new Cavalry(this);       // the Horde's riders and their horses

        // Soft key light that travels with the fight so fighters always read against the scene.
        this.heroLight = new VirtualLight(0xfff0de, 0, 15, 1.5);
        this.heroLight.priority = 3;
        this.heroLight.soft = true;
        this.playGroup.add(this.heroLight);

        this.clock = new THREE.Clock();
        this.mode = 'LOADING';
        this.paused = false;
        this.preview = false;        // only being looked at, with ?ending
        this.loadSeq = 0;
        this.chapterIsReady = false;

        this.heroIdx = clamp(this.settings.hero | 0, 0, HEROES.length - 1);
        this.difficulty = DIFFICULTIES.find((d) => d.id === this.settings.difficulty) || DIFFICULTIES[1];

        // Entities
        this.player = null;
        this.enemies = [];
        this.wildDogs = [];
        this.skyBirds = [];
        this.caravans = [];          // the chapter's slave wagons, in the order they are met
        this.caravan = null;         // the one being fought over
        this.runner = null;
        this.runnersLeft = 0;
        this.runnerTimer = 0;
        this.runnerSeen = false;
        this.artStrikes = [];
        this.artCooldown = 0;
        this.kickHit = new Set();
        this.queuedHeroIdx = null;
        this.queuedFighter = null;
        this.queueSeq = 0;
        this.fallenHeroes = [];
        this.selectFighters = [];
        this.heroPickTargets = [];
        this.barEntities = [];

        // Stage state
        this.stageIdx = 0;
        this.stageMinX = -6;
        this.stageMaxX = 92;
        this.view = new FightCamera();
        this.inFight = [];
        this.camX = 0;               // the middle of the view
        this.waveIdx = 0;
        this.waveActive = false;
        this.spawningWave = false;
        this.spawningReinforcements = false;
        this.pendingReinforcements = [];
        this.waveLockX = 0;
        this.bossEnemy = null;
        this.bossFoes = [];          // every boss sharing the plate (the Twin Reavers are two)
        this.bossIntroDone = false;
        this.bossTalkTimer = 0;
        this.bossGloatTimer = 0;
        this.bossRituals = [];       // bosses lying struck down while they take a follower's life
        this.bossPhaseShown = 1;
        this.hintsSeen = {};
        this.spoils = null;          // set between the last enemy falling and the victory cheer
        this.magicFreezeTimer = 0;
        this.hitStopTimer = 0;
        this.slowMoTimer = 0;
        this.shakeTimer = 0;
        this.shakeMag = 0;
        this.stageClearTimer = 0;
        this.dialogLines = null;
        this.dialogIdx = 0;

        // Campaign state
        this.resetCampaignStats();

        // Input
        this.keys = new Set();
        this.stick = null;           // on a phone: which way the thumb points (see touch.js)
        this.isSprinting = false;
        this.lastArrowTap = { code: '', time: 0 };
        this.mouseDown = false;
        this.mouseBlockHeld = false;
        this.mouseMoveTarget = null;
        this.mouseAttackTarget = null;
        this.mouseSprint = false;
        this.lastGroundClickTime = 0;
        this.raycaster = new THREE.Raycaster();
        this.mouseNdc = new THREE.Vector2();
        this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        this.mouseHitPt = new THREE.Vector3();
        this.prevPlayerState = 'IDLE';
        this.attackSerial = 0;

        this.pipeline.onQualityChanged = (q, name) => this.onQualityChanged(q, name);
        this.sound.muted = !this.settings.sound;
        this.sound.musicVolume = this.settings.musicVolume;
        this.sound.sfxVolume = this.settings.sfxVolume;
        this.voice.enabled = this.settings.voice;

        this.bindUi();
        this.bindEvents();
        this.touch = TOUCH ? new TouchPad(this) : null;
        this.onResize();
        this.boot();
    }

    resetCampaignStats() {
        this.score = 0;
        this.kills = 0;
        this.comboCount = 0;
        this.bestCombo = 0;
        this.comboDecayTimer = 0;
        this.damageTaken = 0;
        this.revivesUsed = 0;
        this.captivesFreed = 0;
        this.captivesLost = 0;
        this.rescueStreak = 0;       // wagons opened one after another, without one getting away
        this.rescueBoon = 0;         // what the last chapter's rescues did to the hero's lives: +1, 0 or -1
        this.lives = this.difficulty.revives;   // what this chapter was begun with; while it is played, the player's own count
        this.parries = 0;
        this.campaignTime = 0;
        this.attacksUsed = 0;        // every blow, kick, shot, sweep and call on grace, whether it landed or not
        this.runId = null;           // what a campaign goes by in the high scores; only one begun at Chapter I has it
        this.valor = 0;
        this.bonusMaxHp = 0;
    }

    saveSettings() {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
        } catch {
            // Storage can be unavailable (private mode); settings then last for the session only.
        }
    }

    // ---- saved progress (browser storage) ----
    readSave() {
        try {
            const d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
            if (!d || typeof d.stage !== 'number' || !HEROES[d.hero]) return null;
            // A chapter is saved by id, so adding one to the campaign never moves a saved game.
            const id = d.stageId || LEGACY_STAGE_IDS[d.stage];
            const idx = STAGES.findIndex((st) => st.id === id);
            if (idx < 0) return null;
            d.stage = idx;
            return d;
        } catch {
            return null;
        }
    }

    /** Called at the start of every chapter: the campaign resumes from here. */
    writeSave(stageIdx = this.stageIdx) {
        const d = { v: 2, hero: this.heroIdx, difficulty: this.difficulty.id, stage: stageIdx, stageId: STAGES[stageIdx].id, savedAt: Date.now() };
        for (const k of SAVED_STATS) d[k] = this[k];
        if (this.runId) d.run = this.runId;
        try {
            localStorage.setItem(SAVE_KEY, JSON.stringify(d));
            return true;
        } catch {
            return false; // storage unavailable (private mode): the game still plays, it just cannot resume
        }
    }

    /**
     * A chapter left half-way is played again from its start, but the time and the attacks already spent on it
     * still count, as they do when it is lost and tried again.
     */
    bankEffort() {
        if (this.prologue.active || this.preview || !['PLAYING', 'STAGE_CLEAR', 'END'].includes(this.mode)) return;
        const d = this.readSave();
        if (!d || d.stage !== this.stageIdx) return;
        d.campaignTime = this.campaignTime;
        d.attacksUsed = this.attacksUsed;
        try { localStorage.setItem(SAVE_KEY, JSON.stringify(d)); } catch { /* storage unavailable */ }
    }

    clearSave() {
        try {
            localStorage.removeItem(SAVE_KEY);
        } catch {
            // nothing to clear
        }
    }

    refreshContinue() {
        const d = this.readSave();
        if (!d) {
            this.hud.setContinue(null);
            return;
        }
        const stage = STAGES[d.stage];
        const diff = DIFFICULTIES.find((x) => x.id === d.difficulty) || DIFFICULTIES[1];
        this.hud.setContinue({
            label: `Continue — ${stage.subtitle}`,
            detail: `${stage.title} · ${this.hero.name} · ${diff.name} · ${d.captivesFreed || 0} freed`,
        });
    }

    continueCampaign() {
        if (this.mode !== 'TITLE') return;
        const d = this.readSave();
        if (!d || this.scoreboard.askName(() => this.continueCampaign())) return;
        this.sound.ensureContext();
        this.sound.playUi(700);
        // The save gives the chapter, the difficulty and the tallies. The champion is whoever is picked on the
        // title screen: taking the save's hero here made Continue (and Enter, once a save exists) always start
        // as the hero who fought last, whatever had just been chosen.
        this.setDifficulty(d.difficulty);
        this.resetCampaignStats();
        for (const k of SAVED_STATS) if (typeof d[k] === 'number') this[k] = d[k];
        // Saved when every chapter still gave a full set of lives: it has that set one last time.
        if (typeof d.lives !== 'number') this.lives = Math.max(0, this.difficulty.revives + this.rescueBoon);
        this.runId = d.run || null;
        this.loadStage(d.stage, {});
    }

    get hero() {
        return HEROES[this.heroIdx];
    }

    // =====================================================================
    // Boot & UI wiring
    // =====================================================================
    async boot() {
        try {
            this.hud.setLoading(0.02, 'Loading motion capture');
            await this.retargeter.preloadAll((pct) => this.hud.setLoading(0.02 + pct * 0.38, 'Loading motion capture'));

            let done = 0;
            this.hud.setLoading(0.4, 'Loading champions');
            await Promise.all(HEROES.map((h) => loadCachedModel(h.model).then(() => {
                done++;
                this.hud.setLoading(0.4 + (done / HEROES.length) * 0.2, 'Loading champions');
            })));

            const share = this.prologue.due ? 0.22 : 0.36;       // the opening has people of its own to load
            await this.world.preload((r, label) => this.hud.setLoading(0.6 + r * share, label || 'Building the world'));

            this.hud.setLoading(0.61 + share, 'Raising the gate');
            await this.buildTitleScene();
            if (!await this.prologue.begin((r) => this.hud.setLoading(0.83 + r * 0.17, 'Waking the village'))) await this.enterTitle();
            this.hud.setLoading(1, '');
            this.hud.hideLoading();
            let last = -Infinity;
            this.renderer.setAnimationLoop((now) => {
                if (now - last < LEAST_FRAME) return;
                last = now;
                this.loop();
            });
            // Preview a night vigil without playing up to it: ?vigil=4 shows the night before
            // Chapter IV. ?ending goes from the last chapter's title card straight to the breaking of the gate
            // and the credits. &hero=1..5 picks the champion. Nothing is saved, and both end at the title.
            const query = new URLSearchParams(window.location.search);
            if (query.has('vigil') || query.has('ending')) {
                const who = parseInt(query.get('hero'), 10);
                if (who >= 1 && who <= HEROES.length) this.heroIdx = who - 1;
                if (query.has('ending')) this.loadStage(STAGES.length - 1, { preview: true });
                else this.interlude.begin(clamp((parseInt(query.get('vigil'), 10) || 2) - 1, 1, STAGES.length - 1), { preview: true });
            }
        } catch (err) {
            console.error('Boot failed:', err);
            this.hud.fatal(`The game could not start.\n${err && err.message ? err.message : err}`);
        }
    }

    bindUi() {
        const el = this.hud.el;
        this.hud.buildTitle({
            heroes: HEROES,
            difficulties: DIFFICULTIES,
            stages: STAGES,
            powerName: HERO_POWER_NAME,
            onHero: (i) => { this.sound.ensureContext(); this.selectHero(i); },
            onDifficulty: (id) => this.setDifficulty(id),
            onQueueHero: (i) => this.queueHero(i),
            onBegin: () => this.beginCampaign(),
            onContinue: () => this.continueCampaign(),
            onSettings: () => this.openSettings(),
        });
        this.hud.buildSettings({
            onQuality: (q) => {
                this.settings.quality = q;
                this.pipeline.setQuality(q);
                this.saveSettings();
                this.refreshSettingsUi();
                if (this.paused || this.mode === 'TITLE') this.renderOnce();
            },
            onSound: (on) => {
                this.settings.sound = on;
                if (this.sound.muted === on) this.sound.toggleMute();
                this.saveSettings();
            },
            onVoice: (on) => {
                this.settings.voice = on;
                this.settings.voiceChosen = true;
                if (this.voice.enabled !== on) this.voice.toggle();
                this.saveSettings();
            },
            onShake: (on) => {
                this.settings.shake = on;
                this.saveSettings();
            },
            onMusicVolume: (v) => {
                this.settings.musicVolume = v;
                this.sound.setMusicVolume(v);
                this.saveSettings();
            },
            onSfxVolume: (v, done) => {
                this.settings.sfxVolume = v;
                this.sound.setSfxVolume(v);
                this.saveSettings();
                if (done) this.sound.playSlash(false);
            },
        });
        this.hud.setDifficulty(this.difficulty.id);
        this.refreshSettingsUi();

        el.pauseBtn.addEventListener('click', () => this.togglePause());
        el.resume.addEventListener('click', () => this.togglePause(false));
        el.pauseClose.addEventListener('click', () => this.togglePause(false));
        el.restart.addEventListener('click', () => {
            this.togglePause(false);
            this.loadStage(this.stageIdx, { retry: true });
        });
        el.quit.addEventListener('click', () => {
            this.togglePause(false);
            this.enterTitle();
        });
        el.chapterBtn.addEventListener('click', () => this.continueFromChapter());
        el.dialogBtn.addEventListener('click', () => this.advanceDialog());
        el.endPrimary.addEventListener('click', () => this.onEndPrimary());
        el.endTitleBtn.addEventListener('click', () => this.enterTitle());
    }

    refreshSettingsUi() {
        this.hud.setSettings({
            quality: this.settings.quality,
            activeQuality: this.pipeline.quality.label,
            renderStats: this.pipeline.stats(),
            sound: this.settings.sound,
            voice: this.settings.voice,
            shake: this.settings.shake,
            musicVolume: this.settings.musicVolume,
            sfxVolume: this.settings.sfxVolume,
        });
    }

    bindEvents() {
        window.addEventListener('resize', () => this.onResize());
        // Browsers only allow sound after a gesture; the first one starts the score.
        const unlock = () => this.sound.ensureContext();
        window.addEventListener('pointerdown', unlock, { capture: true });
        window.addEventListener('keydown', unlock, { capture: true });
        window.addEventListener('keydown', (e) => this.onKeyDown(e));
        window.addEventListener('keyup', (e) => this.onKeyUp(e));
        window.addEventListener('blur', () => {
            this.keys.clear();
            this.isSprinting = false;
            this.mouseDown = false;
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && this.mode === 'PLAYING' && !this.paused) this.togglePause(true);
            if (document.hidden) this.bankEffort();
        });
        window.addEventListener('pagehide', () => this.bankEffort());
        this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
        this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
        window.addEventListener('pointerup', () => { this.mouseDown = false; });
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    onResize() {
        const w = window.innerWidth;
        const h = window.innerHeight;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.pipeline.setSize(w, h);
        this.hud.resize(w, h);
        if (this.paused) {
            this.refreshSettingsUi();
            this.renderOnce();
        }
    }

    onQualityChanged(q, name) {
        this.lightPool.setCount(LIGHTS_BY_QUALITY[name] || 2);
        this.world.applyQuality(q);
        this.refreshSettingsUi();
    }

    renderOnce() {
        this.lightPool.update(this.lightFocus);
        this.pipeline.render(this.scene, this.camera, 0);
    }

    // =====================================================================
    // Title / champion select
    // =====================================================================
    async buildTitleScene() {
        for (let i = 0; i < HEROES.length; i++) {
            const h = HEROES[i];
            const root = await loadCachedModel(h.model);
            const f = new Fighter3D(root, this.retargeter, {
                name: h.name,
                role: 'player',
                model: h.model,
                scale: h.scale,
                hp: h.hp,
                gearPreset: h.gearPreset,
                isArcherHero: Boolean(h.isArcherHero),
                renderer: this.renderer,
            });
            const baseYaw = h.selectBaseYaw || 0;
            f.setPosition(HERO_XS[i], 0, 0);
            f.currentYaw = baseYaw;
            f.root.rotation.y = baseYaw;
            f.selectPose = h.selectPose || 'Idle';
            f.selectBaseYaw = baseYaw;
            f.playAnim(f.selectPose, true, 1.0, 0);
            f.mixer.update(i * 0.35);
            if (f.bowRig) f.updateBowAlignment(true);
            if (f.swordRig) f.updateSwordAlignment();
            if (!f.isArcherHero && f.heroSword && f.hipScabbardSword) f.setSwordSheathed(true);
            this.selectGroup.add(f.root);
            this.selectFighters.push(f);

            const pick = new THREE.Mesh(
                new THREE.CylinderGeometry(0.95, 0.95, 2.8, 10),
                new THREE.MeshBasicMaterial({ visible: false })
            );
            pick.position.set(HERO_XS[i], 1.4, 0.2);
            pick.userData.heroIdx = i;
            this.selectGroup.add(pick);
            this.heroPickTargets.push(pick);
        }

        this.selectRing = new THREE.Mesh(
            new THREE.RingGeometry(0.86, 0.94, 64),
            new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, fog: false, depthWrite: false })
        );
        this.selectRing.rotation.x = -Math.PI / 2;
        this.selectRing.position.set(HERO_XS[this.heroIdx], 0.03, 0.65);
        this.selectGroup.add(this.selectRing);

        // Key light for whoever is selected; a virtual light, so it costs no shader rebuild.
        this.selectLight = new VirtualLight(0xffe2b8, 68, 4.8, 1.6);
        this.selectLight.priority = 6;
        this.selectLight.position.set(HERO_XS[this.heroIdx], 3.1, 3.2);
        this.selectGroup.add(this.selectLight);
        // Soft wash so those who are not selected still read clearly.
        const wash = new VirtualLight(0xffd2a6, 168, 26, 1.5);
        wash.priority = 5;
        wash.position.set(0, 5.2, 7.5);
        this.selectGroup.add(wash);

        this.heroTagPositions = HERO_XS.map((x) => v3(x, 2.45, 0));
    }

    async enterTitle() {
        const token = ++this.loadSeq;
        this.bankEffort();
        this.interlude.cancel();
        this.finale.cancel();
        this.prologue.cancel();
        this.mode = 'TITLE';
        this.paused = false;
        this.preview = false;
        this.sound.startBgm('title');
        this.sound.setAmbience('fire');
        this.clearGameplay();
        this.world.clear();
        this.world.buildShowcase();
        this.lightPool.prune();
        this.selectGroup.visible = true;
        this.heroLight.intensity = 0;
        this.hud.hidePause();
        this.hud.hideEnd();
        this.hud.hideChapter();
        this.hud.hideDialog();
        this.hud.showHud(false);
        this.hud.showTitle(true);
        this.scoreboard.onTitle();
        this.refreshContinue();
        this.camera.position.set(0, 2.6, 9.6);
        this.camera.lookAt(0, 1.4, -0.4);
        this.camera.updateMatrixWorld();
        this.lightFocus.set(0, 1.4, 0);
        this.selectHero(this.heroIdx, false);
        try {
            await this.pipeline.warmUp(this.scene, this.camera);
        } catch (err) {
            console.warn('Shader warm-up skipped:', err);
        }
        if (token !== this.loadSeq) return;
        this.canvas.style.cursor = 'default';
    }

    selectHero(idx, flourish = true) {
        this.heroIdx = ((idx % HEROES.length) + HEROES.length) % HEROES.length;
        this.settings.hero = this.heroIdx;
        this.saveSettings();
        const hero = this.hero;
        this.hud.setSelectedHero(this.heroIdx);
        this.refreshContinue();          // the Continue note names the hero who will fight
        this.selectRing.material.color.set(hero.accentColor);
        if (flourish) {
            this.sound.playUi(480 + this.heroIdx * 90);
            this.voice.trigger(hero, 'select', { interrupt: true });   // the picked hero answers
        }

        this.selectFighters.forEach((f, i) => {
            const active = i === this.heroIdx;
            f.selectTargetZ = active ? 0.65 : 0;
            const pose = f.selectPose || 'Idle';
            const sheathe = (on) => {
                if (!f.isArcherHero && f.heroSword && f.hipScabbardSword) f.setSwordSheathed(on);
            };
            if (active && flourish) {
                sheathe(false);
                f.playAnim(f.isArcherHero ? 'BowShoot' : 'Attack1', false, 1.3, 0.08);
                setTimeout(() => {
                    if (this.mode === 'TITLE' && this.heroIdx === i) {
                        sheathe(true);
                        f.playAnim(pose, true, 1.0, 0.16);
                    }
                }, 720);
            } else {
                sheathe(true);
                f.playAnim(pose, true, 1.0, 0.14);
            }
        });
    }

    setDifficulty(id) {
        this.difficulty = DIFFICULTIES.find((d) => d.id === id) || DIFFICULTIES[1];
        this.settings.difficulty = this.difficulty.id;
        this.saveSettings();
        this.hud.setDifficulty(this.difficulty.id);
        this.sound.playUi(520);
    }

    updateTitle(dt) {
        const t = performance.now() * 0.001;
        const targetX = HERO_XS[this.heroIdx];
        const k = Math.min(1, dt * 9);
        this.selectRing.position.x += (targetX - this.selectRing.position.x) * k;
        this.selectLight.position.x += (targetX - this.selectLight.position.x) * k;
        // A hero may ask for a softer key light: bare skin takes it far more strongly than dark armour.
        const keyLight = HEROES[this.heroIdx].selectLight ?? 0.7;
        this.selectLightScale = (this.selectLightScale ?? keyLight) + (keyLight - (this.selectLightScale ?? keyLight)) * k;
        this.selectLight.intensity = (68 + Math.sin(t * 2.1) * 3) * this.selectLightScale;

        this.selectFighters.forEach((f, i) => {
            f.mixer.update(dt);
            const active = i === this.heroIdx;
            const yaw = (f.selectBaseYaw || 0) + (active ? Math.sin(t * 0.9) * 0.22 : 0);
            f.root.rotation.y += (yaw - f.root.rotation.y) * Math.min(1, dt * 6);
            f.pos.z += ((f.selectTargetZ || 0) - f.pos.z) * Math.min(1, dt * 7);
            f.root.position.z = f.pos.z;
            if (f.bowRig) f.updateBowAlignment(true);
            if (f.swordRig) f.updateSwordAlignment();
        });

        // Slow breathing camera.
        this.camera.position.set(Math.sin(t * 0.21) * 0.22, 2.6 + Math.sin(t * 0.17) * 0.05, 9.6);
        this.camera.lookAt(0, 1.4, -0.4);
        this.camera.updateMatrixWorld();
        this.lightFocus.set(targetX, 1.4, 0.6);
        this.world.update(dt, 0);
        this.hud.placeHeroTags(this.camera, this.heroTagPositions);
    }

    openSettings() {
        this.refreshSettingsUi();
        this.paused = true;
        this.hud.showPause('settings');
    }

    // =====================================================================
    // Campaign & chapter flow
    // =====================================================================
    beginCampaign() {
        if (this.mode !== 'TITLE' || this.scoreboard.askName(() => this.beginCampaign())) return;
        this.sound.ensureContext();
        this.sound.playUi(700);
        this.resetCampaignStats();
        if (this.hud.chapterIndex === 0) this.runId = newId();
        this.loadStage(this.hud.chapterIndex, {});
    }

    clearGameplay() {
        for (const e of this.enemies) this.playGroup.remove(e.root);
        for (const d of this.wildDogs) this.playGroup.remove(d.root);
        for (const b of this.skyBirds) this.playGroup.remove(b.root);
        for (const car of this.caravans) car.dispose();
        this.grapple.clear();
        if (this.player) this.playGroup.remove(this.player.root);
        if (this.runner) this.playGroup.remove(this.runner.root);
        this.runner = null;
        if (this.queuedFighter) this.playGroup.remove(this.queuedFighter.root);
        for (const fh of this.fallenHeroes) this.playGroup.remove(fh.fighter.root);
        this.queuedFighter = null;
        this.queuedHeroIdx = null;
        this.queueSeq++;
        this.fallenHeroes = [];
        this.quivers = new Map();   // hero id -> arrows left, for a champion who steps out and back in this chapter
        this.hud.setQueuedHero(this.heroIdx, null, 0);
        this.artStrikes = [];
        this.artCooldown = 0;
        this.player = null;
        this.enemies = [];
        this.wildDogs = [];
        this.skyBirds = [];
        this.caravans = [];
        this.caravan = null;
        this.bossEnemy = null;
        this.bossFoes = [];
        this.bossIntroDone = false;
        this.spoils = null;
        this.bossRituals = [];
        this.voice.stopBoss();
        this.bossMoves.clear();
        this.cavalry.clear();
        this.vfx.clear();
        this.graveFx.clear();
        this.director.reset();
        this.hud.clearWorld();
        this.hud.hideBoss();
        this.hud.setCaravan(null);
        this.hud.hideTally();
        this.hud.setAdvance(false);
        this.hud.setCombo(0);
        this.hud.objective('');
        this.mouseMoveTarget = null;
        this.mouseAttackTarget = null;
        this.magicFreezeTimer = 0;
        this.hitStopTimer = 0;
        this.slowMoTimer = 0;
        this.shakeTimer = 0;
    }

    /** @param {boolean} [opts.preview] the chapter's ending only, without the fights (see boot): nothing is saved */
    async loadStage(stageIndex, { retry = false, preview = false } = {}) {
        const token = ++this.loadSeq;
        this.preview = preview;
        this.interlude.cancel();
        this.finale.cancel();
        this.prologue.cancel();
        const stage = STAGES[stageIndex];
        const hero = this.hero;
        this.stageIdx = stageIndex;
        this.mode = 'CHAPTER';
        this.chapterIsReady = false;
        this.paused = false;

        this.hud.showTitle(false);
        this.hud.showHud(false);
        this.hud.hideEnd();
        this.hud.hidePause();
        this.hud.hideDialog();
        // A retry starts the chapter clean but keeps what earlier chapters earned.
        if (retry) for (const k of CHAPTER_START_STATS) this[k] = this.stageStart ? this.stageStart[k] : 0;
        this.stageStart = {};
        for (const k of CHAPTER_START_STATS) this.stageStart[k] = this[k];
        this.hud.showChapter({ kicker: stage.subtitle, title: stage.title, text: stage.chapter, note: this.rescueBrief(stage) });
        this.sound.stopBgm();
        if (preview) this.hud.el.chapterSaved.textContent = 'A look at the ending. Nothing is saved.';
        else this.hud.setChapterSaved(this.writeSave());

        try {
            // Let the chapter card paint before the heavy work starts.
            await new Promise((r) => setTimeout(r, 60));
            if (token !== this.loadSeq) return;

            this.clearGameplay();
            this.selectGroup.visible = false;
            this.world.clear();
            if (TOUCH) freeMemory();
            this.world.buildForStage(stage);
            this.lightPool.prune();
            this.hud.setChapterProgress(0.2);

            // Everything this chapter can spawn, loaded up front so nothing hitches mid-fight.
            const keys = new Set();
            for (const w of stage.waves) {
                w.enemies.forEach((k) => keys.add(k));
                for (const batch of w.reinforcements || []) batch.forEach((k) => keys.add(k));
                if (!w.caravan) continue;
                keys.add(w.caravan.driver || 'raider');
                for (const batch of w.caravan.pursuit || []) batch.forEach((k) => keys.add(k));
            }
            // ...and whoever a boss can call in.
            for (const k of [...keys]) {
                const { summons } = ENEMY_ARCHETYPES[k] || {};
                if (summons) summons.men.forEach((m) => keys.add(m));
            }
            const urls = new Set([hero.model, RUNNER_MODEL]);
            for (const k of keys) if (ENEMY_ARCHETYPES[k]) urls.add(ENEMY_ARCHETYPES[k].model);
            const aboard = stageCaptives(stage);
            const firstCaptive = stageIndex * 3;   // so that the faces in the wagons change from chapter to chapter
            for (let i = 0; i < Math.min(aboard, CAPTIVE_MODELS.length); i++) urls.add(CAPTIVE_MODELS[(firstCaptive + i) % CAPTIVE_MODELS.length].model);
            if (stage.gate) {
                // The chapter ends at the great gate: every champion comes to break it, and all the people come out.
                for (const h of HEROES) urls.add(h.model);
                for (const c of CAPTIVE_MODELS) urls.add(c.model);
            }

            const tasks = [...urls].map((u) => loadCachedModel(u));
            if (stage.skyBirds > 0) tasks.push(preloadSkyBirdModel());
            if (aboard > 0) tasks.push(preloadWarHorse());
            const riders = [...keys].some((k) => ENEMY_ARCHETYPES[k] && ENEMY_ARCHETYPES[k].mounted);
            if (riders) tasks.push(preloadCavalry());
            if ([...keys].some((k) => ENEMY_ARCHETYPES[k] && ENEMY_ARCHETYPES[k].spawnsDogs)) tasks.push(preloadWildDogModels());
            let done = 0;
            await Promise.all(tasks.map((t) => Promise.resolve(t).then(() => {
                done++;
                if (token === this.loadSeq) this.hud.setChapterProgress(0.2 + (done / tasks.length) * 0.5);
            })));
            if (token !== this.loadSeq) return;

            // Player
            const p = await this.buildHeroFighter(hero);
            if (token !== this.loadSeq) return;
            p.lives = this.lives;
            p.setPosition(-2.5, 0, 0.2);
            p.setFacingInstant(true);
            this.playGroup.add(p.root);
            this.player = p;
            this.prevPlayerState = 'IDLE';

            this.stageMinX = stage.minX ?? -6;
            this.stageMaxX = stage.maxX ?? 92;
            this.view.reset();
            this.camX = 0;
            this.waveIdx = 0;
            this.waveActive = false;
            this.spawningWave = false;
            this.spawningReinforcements = false;
            this.pendingReinforcements = [];
            this.waveLockX = stage.waves.length ? stage.waves[0].lockX : this.stageMaxX;
            this.stageTime = 0;
            this.lastSafe = { x: p.pos.x, z: p.pos.z };
            this.camLift = 0;
            this.terrainHintShown = false;

            // The slave wagons, with everyone who rides in them and walks beside them.
            let captive = firstCaptive;
            for (const w of stage.waves) {
                if (!w.caravan) continue;
                const car = new SlaveCaravan(this, w);
                this.caravans.push(car);
                await car.build(captive, () => token !== this.loadSeq);
                if (token !== this.loadSeq) return;
                captive += w.caravan.captives;
            }
            this.hud.setChapterProgress(0.8);

            // The scavenger: built now, hidden until its moment.
            const runnerModel = await loadCachedModel(RUNNER_MODEL);
            if (token !== this.loadSeq) return;
            this.runner = new LootRunner(new Fighter3D(runnerModel, this.retargeter, {
                name: 'Scavenger', role: 'captive', model: RUNNER_MODEL, scale: 0.74, renderer: this.renderer,
            }));
            this.runner.root.visible = true;
            this.playGroup.add(this.runner.root);
            this.runnersLeft = stageIndex >= 3 ? 3 : 2;
            this.lifeThief = Math.random() < 0.5 ? 1 : 2;   // which of them has the chapter's extra life; 0 once he has come
            this.runnerTimer = 9 + Math.random() * 6;

            // Everyone the last scene needs is built now, behind the title card, not while it plays.
            if (stage.gate && this.world.gate) {
                await this.finale.prepare();
                if (token !== this.loadSeq) return;
                this.hud.setChapterProgress(0.9);
            }

            await this.bossMoves.stock(stage);
            if (token !== this.loadSeq) return;

            // Compile shaders and upload textures for every enemy type before the first frame.
            const warm = new THREE.Group();
            warm.position.set(6, 0, -1);
            for (const k of keys) {
                const arch = ENEMY_ARCHETYPES[k];
                if (!arch) continue;
                const m = await loadCachedModel(arch.model);
                if (token !== this.loadSeq) return;
                const f = new Fighter3D(m, this.retargeter, { ...arch, renderer: this.renderer });
                warm.add(f.root);
            }
            warm.add(...this.bossMoves.warmUpRoots());
            if (riders) warm.add(...await this.cavalry.warmUpRoots());
            const finaleRoots = this.finale.warmUpRoots();
            for (const r of finaleRoots) {
                r.visible = true;
                warm.add(r);
            }
            this.playGroup.add(warm);
            this.updateCamera(0);
            try {
                await this.pipeline.warmUp(this.scene, this.camera);
            } catch (err) {
                console.warn('Shader warm-up skipped:', err);
            }
            warm.traverse((o) => {
                const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
                for (const m of mats) {
                    for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
                        if (m[key]) this.renderer.initTexture(m[key]);
                    }
                }
            });
            this.playGroup.remove(warm);
            for (const r of finaleRoots) r.visible = false;
            this.runner.root.visible = false;
            if (token !== this.loadSeq) return;

            this.hud.setHero(hero);
            this.hud.setStage(stage.subtitle, stage.title);
            this.syncLives();
            this.syncHud();
            this.hud.setChapterProgress(1);
            this.chapterIsReady = true;
            this.hud.chapterReady();
        } catch (err) {
            console.error('Chapter failed to load:', err);
            if (token === this.loadSeq) this.hud.fatal(`This chapter could not be loaded.\n${err && err.message ? err.message : err}`);
        }
    }

    /** Show the lives the hero has left, and in the pause menu what they mean for whoever waits to step in. */
    syncLives() {
        this.hud.setLives(this.player.lives, this.difficulty.revives);
        this.syncQueueUi();
    }

    /** What the chapter card says about the people on this road, and what the last one's rescues earned. */
    rescueBrief(stage) {
        const all = stageCaptives(stage);
        const lines = [];
        if (all) {
            const wagons = stage.waves.filter((w) => w.caravan).length;
            const where = stage.env === 'palace' ? 'in the palace' : 'on this road';
            lines.push(`${['No', 'One', 'Two', 'Three', 'Four'][wagons] || wagons} slave wagon${wagons === 1 ? '' : 's'} ${where}, ${all} people inside. Free at least ${stageNeed(stage)}.`);
            // What is at stake, said while something can still be done about it. After the last chapter there is nothing to spend a life on.
            if (this.stageIdx + 1 < STAGES.length) lines.push(`Free them all to earn a life. Free fewer than ${stageNeed(stage)} and you lose one.`);
        }
        if (this.rescueBoon > 0) lines.push('Nobody was lost in the last chapter: one extra life.');
        else if (this.rescueBoon < 0) lines.push('Too few were freed in the last chapter: one life fewer.');
        return lines;
    }

    continueFromChapter() {
        if (this.mode !== 'CHAPTER' || !this.chapterIsReady) return;
        const stage = STAGES[this.stageIdx];
        this.sound.ensureContext();
        this.sound.playUi(640);
        this.hud.hideChapter();
        if (this.preview) {
            this.previewEnding();
            return;
        }
        this.hud.showHud(true);
        this.clock.getDelta();
        if (stage.intro && stage.intro.length) {
            this.mode = 'DIALOG';
            this.dialogLines = stage.intro;
            this.dialogIdx = 0;
            this.hud.showDialog(this.hero.name, this.dialogLines[0]);
        } else {
            this.startFighting();
        }
    }

    /** The champion at the great gate with the Warlord down and everybody freed on the way, as if it had all been played. */
    previewEnding() {
        const { gate } = this.world;
        this.sound.setAmbience(AMBIENCE_BY_ENV[STAGES[this.stageIdx].env] || 'wind');
        this.captivesFreed = STAGES.reduce((n, stage) => n + stageCaptives(stage), 0);
        this.player.setPosition(gate.x - 4, this.world.heightFn(gate.x - 4, 0.5), 0.5);
        this.view.reset();
        this.view.x = gate.x;
        this.updateCamera(0);
        this.clock.getDelta();
        this.finale.begin();
    }

    advanceDialog() {
        if (this.mode !== 'DIALOG') return;
        this.sound.playUi(560);
        this.dialogIdx++;
        if (this.dialogIdx >= this.dialogLines.length) {
            this.hud.hideDialog();
            this.startFighting();
        } else {
            this.hud.showDialog(this.hero.name, this.dialogLines[this.dialogIdx]);
        }
    }

    startFighting() {
        const stage = STAGES[this.stageIdx];
        this.mode = 'PLAYING';
        this.sound.startBgm(stage.bgm || 'wilderness');
        this.sound.setAmbience(AMBIENCE_BY_ENV[stage.env] || 'wind');
        this.hud.banner(stage.title, { kicker: stage.subtitle, dur: 2.6 });
        this.voice.trigger(this.hero, 'start', { priority: true });
        if (stage.terrain?.vaults) {
            this.hud.objective(`Jump at the red cloth to vault. Free at least ${stageNeed(stage)} captives in the halls.`, 8);
        } else if (this.caravans.length) {
            const need = stageNeed(stage);
            setTimeout(() => {
                if (this.mode === 'PLAYING' && this.waveIdx === 0) this.hud.objective(`Free at least ${need} of the ${stageCaptives(stage)} people on this road`, 6);
            }, 2800);
        }
        this.triggerWaveIfReady();
    }

    // =====================================================================
    // Waves & spawning
    // =====================================================================
    arena() {
        // The hero may stand well over to one side of the view; there is always some ground behind him.
        const min = Math.max(this.stageMinX, Math.min(this.camX - 8.2, this.player.pos.x - 2.5));
        const max = this.waveActive ? Math.min(this.stageMaxX, this.waveLockX + HELD_LEAST) : this.stageMaxX;
        return { min, max };
    }

    /** Where the hero stands, for the view: on the ground under him, so that it does not move when he jumps. */
    heroSpot() {
        const { pos, floorY } = this.player;
        return { x: pos.x, y: Math.min(pos.y, Math.max(0, floorY)), z: pos.z };
    }

    /**
     * Where the hero and the fight are held: up the road that is at the edge of the picture. On broken ground a
     * fight stays on the level stretch around its lock point: nobody is fought on a ledge or knocked into a ravine.
     */
    fightArena() {
        const a = this.arena();
        const edge = this.view.edge(this.heroSpot());
        if (this.waveActive) {
            const far = clamp(Math.max(0, this.camX - this.waveLockX) + edge, HELD_LEAST, HELD_MOST);
            a.max = Math.min(this.stageMaxX, this.waveLockX + far);
        }
        // Where the road begins as well, though not in the village, where houses stand round the practice ground.
        if (!this.prologue.active) a.min = Math.min(a.min, Math.max(this.camX - edge, -HELD_MOST));
        const terrain = this.world.terrain;
        if (!terrain || !this.waveActive) return a;
        const zone = terrain.flatZone(this.waveLockX);
        if (!zone) return a;
        const min = Math.max(a.min, zone.x0 + 0.7);
        const max = Math.min(a.max, zone.x1 - 0.7);
        return min < max ? { min, max } : a;
    }

    /** Build one enemy at a spot on the road, with the difficulty's numbers. The caller puts it on the field. */
    async createEnemy(key, x, z, side) {
        const arch = ENEMY_ARCHETYPES[key];
        const diff = this.difficulty;
        const model = await loadCachedModel(arch.model);
        const enemy = new Fighter3D(model, this.retargeter, {
            ...arch,
            hp: Math.round(arch.hp * diff.enemyHp),
            damage: arch.damage * diff.enemyDamage,
            flankSide: side,
            renderer: this.renderer,
        });
        enemy.barHeight = 1.78 * (arch.scale || 1.24);
        const terrain = this.world.terrain;
        if (terrain) {
            // Never put anyone down over a ravine; start on whatever rock is there.
            x = terrain.safeX(x, side);
            enemy.terrain = terrain;
        }
        enemy.setPosition(x, terrain ? terrain.surface(x, z) : 0, z);
        enemy.setFacingInstant(x < this.player.pos.x);
        enemy.attackTempo = diff.attackSpeed || 1;
        enemy.riseSpeed = diff.riseSpeed || 1;
        return enemy;
    }

    /** Someone who came with a slave wagon joins the fight where he stands. */
    enlistEnemy(e) {
        // A wagon out of view keeps its men hidden, and an arrow can reach it there. Once one of them is in the
        // fight the wagon no longer shows or hides him, so he has to be shown here.
        e.root.visible = true;
        this.enemies.push(e);
        this.director.onEnemySpawn(e);
        e.brain.state = 'CIRCLE';
    }

    /** More of the Horde come after the hero for as long as a wagon is on the road (see SlaveCaravan.roll). */
    sendPursuit(batch) {
        this.spawningReinforcements = true;
        this.hud.banner('More of them', { style: 'small', dur: 1.1 });
        this.spawnEnemyBatch(batch).then(() => { this.spawningReinforcements = false; });
    }

    /** How many are still on the field to fight, hounds included. */
    livingFoes() {
        return this.enemies.filter((e) => e.isAlive()).length + this.wildDogs.filter((d) => d.alive).length;
    }

    async spawnEnemyBatch(keys) {
        const token = this.loadSeq;
        let right = 0;
        let left = 0;
        let risen = 0;
        for (let i = 0; i < keys.length; i++) {
            const arch = ENEMY_ARCHETYPES[keys[i]];
            if (!arch) continue;

            // Enter from off screen, alternating sides; early in a stage there is no room behind the player.
            let side = i % 2 === 0 ? 1 : -1;
            const leftX = this.entryX(-1) - left * 1.5;
            if (side < 0 && leftX < this.stageMinX - 2.5) side = 1;
            let spawnX;
            let spawnZ = ((i % 3) - 1) * 1.45;
            let riseDelay = -1;
            if (arch.rises) {
                // The barrow dead do not walk in: they come up inside the arena, in a loose ring
                // around the hero, one after another.
                const { min, max } = this.fightArena();
                const px = this.player.pos.x;
                const ringSide = risen % 2 === 0 ? 1 : -1;
                const reach = 3.0 + Math.floor(risen / 2) * 1.5 + Math.random() * 0.8;
                spawnX = clamp(px + ringSide * reach, min + 1.3, max - 1.3);
                if (Math.abs(spawnX - px) < 2.2) spawnX = clamp(px - ringSide * reach, min + 1.3, max - 1.3);
                spawnZ = clamp((((risen * 2 + 1) % 5) - 2) * 1.15 + (Math.random() - 0.5) * 0.5, ROAD_MIN_Z + 0.5, ROAD_MAX_Z - 0.5);
                if (this.caravan && this.caravan.blocks(spawnX, spawnZ)) spawnZ = 0.2 + Math.random() * 1.8;   // not up through a wagon
                side = spawnX >= px ? 1 : -1;
                riseDelay = 0.55 + risen * 0.4;
                risen++;
            } else if (side > 0) {
                spawnX = Math.max(this.entryX(1), this.waveLockX + 9.0) + right * 1.6;
                right++;
            } else {
                spawnX = leftX;
                left++;
            }

            const enemy = await this.createEnemy(keys[i], spawnX, spawnZ, side);
            if (token !== this.loadSeq) return;
            spawnX = enemy.pos.x;
            this.playGroup.add(enemy.root);
            this.enemies.push(enemy);
            this.director.onEnemySpawn(enemy);
            if (arch.mounted) {
                await this.cavalry.mount(enemy);
                if (token !== this.loadSeq) return;
            }
            if (riseDelay >= 0) {
                enemy.beginRise(riseDelay);
                // A cold glow on the ground marks where each one is about to break through.
                this.vfx.spawnGroundTell(v3(spawnX, 0, spawnZ), 0.85, riseDelay + 0.4, 0x7affc0);
            }

            if (enemy.isBoss || (enemy.role === 'mini_boss' && !this.bossEnemy && this.currentWave() && this.currentWave().boss)) {
                enemy.voiceId = arch.voice || null;
                enemy.toneHex = arch.bossMagic ? arch.bossMagic.colorHex : (arch.auraColor || 0xff8a3c);
                enemy.reviveHealth = arch.reviveHealth || 0.35;
                enemy.revivesLeft = arch.revives ?? (enemy.isBoss ? 1 : 0);
                if (enemy.revivesLeft > 0) enemy.deathWard = (e) => this.beginBossRevive(e);
                if (!this.bossEnemy || (enemy.isBoss && !this.bossEnemy.isBoss)) {
                    this.bossEnemy = enemy;
                    this.bossFoes = [enemy];
                    const tone = arch.bossMagic ? arch.bossMagic.colorHex : arch.auraColor;
                    this.hud.showBoss(enemy.name, enemy.epithet, tone ? `#${tone.toString(16).padStart(6, '0')}` : '');
                    this.voice.preloadBoss(enemy.voiceId);
                    this.bossIntroDone = false;
                    this.bossTalkTimer = 1.0;
                    this.bossGloatTimer = 0;
                    this.bossPhaseShown = 1;
                } else if (enemy.isBoss) {
                    this.bossFoes.push(enemy);
                }
            }
            if (enemy.spawnsDogs > 0 && !enemy.dogsSpawned) {
                enemy.dogsSpawned = true;
                this.spawnWildDogs(spawnX, spawnZ, enemy.spawnsDogs, enemy.dogVariant);
            }
        }
    }

    currentWave() {
        const stage = STAGES[this.stageIdx];
        return stage ? stage.waves[this.waveIdx] : null;
    }

    spawnWildDogs(originX, originZ, count, variant) {
        this.sound.playDogBark();
        this.hud.banner(variant === 'hellhound' ? 'Hounds of the pit' : 'War hounds', { style: 'small danger', dur: 1.5 });
        for (let d = 0; d < count; d++) {
            const dx = originX + (d % 2 === 0 ? -1.4 : 1.4);
            const dz = clamp(originZ + (d === 0 ? -0.9 : 0.9), ROAD_MIN_Z + 0.4, ROAD_MAX_Z - 0.4);
            const dog = new WildDog3D(dx, dz, variant);
            dog.barHeight = 1.25;
            this.playGroup.add(dog.root);
            this.wildDogs.push(dog);
        }
    }

    async triggerWaveIfReady() {
        const stage = STAGES[this.stageIdx];
        if (!stage || this.waveActive || this.spawningWave || this.waveIdx >= stage.waves.length) return;
        const wave = stage.waves[this.waveIdx];
        const car = wave.caravan ? this.caravans.find((c) => c.wave === wave) : null;
        // A wagon's guards see the hero coming a little sooner, and sooner still if they are shot at. But the wagon never
        // sets off before the player has it in the picture: straight out of another fight the hero can be well over to
        // one side of that, and then he goes on a step or two first.
        const gap = wave.lockX - this.player.pos.x;
        const met = car ? (gap <= 7 || car.provoked) && (!car.outOfPicture || gap < 3) : gap <= 6;
        if (!met) {
            this.hud.setAdvance(true);
            return;
        }

        const token = this.loadSeq;
        this.waveActive = true;
        this.spawningWave = true;
        this.waveLockX = wave.lockX;
        this.pendingReinforcements = (wave.reinforcements || []).map((b) => [...b]);
        this.spawningReinforcements = false;
        this.hud.setAdvance(false);

        if (wave.boss) {
            this.world.setBossMood(true);
            this.sound.startBgm('boss');
            this.hud.banner(wave.banner || 'A champion of the Horde', { kicker: 'Stands in your way', dur: 2.8, style: 'danger' });
            // The boss speaks first, as it walks in; the hero answers (see updateBossTalk).
        } else if (wave.notice) {
            this.hud.banner(wave.notice, { style: 'small danger', dur: 2.0 });
        }
        if (car) {
            // Its guards were built with the chapter and are standing around it.
            this.caravan = car;
            car.start();
            this.hud.banner('Slave wagon', { kicker: `${car.count} people inside`, style: 'road danger', dur: 1.8 });
            this.hintOnce('wagon', 'Break the lock on the door before the wagon gets away', 6);
            this.voice.trigger(this.hero, 'wagon', { priority: true, insist: true });
        }

        const maxBirds = stage.skyBirds || 0;
        if (maxBirds > 0 && this.skyBirds.length < maxBirds && (this.waveIdx % 2 === 0 || wave.boss)) {
            const n = Math.min(maxBirds - this.skyBirds.length, wave.boss ? maxBirds : 1);
            for (let b = 0; b < n; b++) {
                const bird = new SkyFirebird(this.waveLockX + (b === 0 ? 5.5 : -5.5), b === 0 ? -0.8 : 0.9);
                bird.barHeight = 0.9;
                this.playGroup.add(bird.root);
                this.skyBirds.push(bird);
            }
            this.sound.playBirdScreech();
        }

        try {
            if (!car) await this.spawnEnemyBatch(wave.enemies);
        } finally {
            if (token === this.loadSeq) this.spawningWave = false;
        }
    }

    updateWaves() {
        const stage = STAGES[this.stageIdx];
        const car = this.caravan;
        if (car && car.rolling) {
            // The fight goes along the road with the wagon, and is not over while the wagon is still on it.
            this.waveLockX = Math.max(this.waveLockX, car.x + 1.0);
            return;
        }
        const dogs = this.wildDogs.filter((d) => d.alive).length;
        const livingNonBoss = this.enemies.filter((e) => !e.isBoss && e.isAlive()).length + dogs;
        const livingAll = this.enemies.filter((e) => e.isAlive()).length + dogs;

        if (this.waveActive && !this.spawningWave && this.pendingReinforcements.length > 0 && livingNonBoss === 0 && !this.spawningReinforcements && !this.bossMoves.routed) {
            this.spawningReinforcements = true;
            const batch = this.pendingReinforcements.shift();
            this.hud.banner('Reinforcements', { style: 'small', dur: 1.3 });
            this.spawnEnemyBatch(batch).then(() => { this.spawningReinforcements = false; });
        }

        // With the last boss down the chapter is won: his men are running, and nobody has to hunt them.
        const { routed } = this.bossMoves;
        const cleared = livingAll === 0 && this.pendingReinforcements.length === 0 && !this.spawningReinforcements && !this.bossMoves.mustering;
        if (this.waveActive && !this.spawningWave && (routed || cleared)) {
            this.waveActive = false;
            this.waveIdx++;
            this.bossEnemy = null;
            this.bossFoes = [];
            this.caravan = null;
            this.hud.hideBoss();
            if (this.waveIdx >= stage.waves.length) {
                this.beginSpoils();
            } else {
                this.waveLockX = stage.waves[this.waveIdx].lockX;
                this.hud.setAdvance(true);
                this.sound.playUi(760);
            }
        } else if (!this.waveActive && this.waveIdx < stage.waves.length) {
            this.triggerWaveIfReady();
        }
    }

    // ---- The slave wagons: what is won and lost with them (the wagon itself is caravan.js) ----

    /** Say something once in a session. */
    hintOnce(key, text, dur) {
        if (this.hintsSeen[key]) return;
        this.hintsSeen[key] = true;
        this.hud.objective(text, dur);
    }

    /** How this chapter's people stand: in all, enough, freed and carried off so far. */
    rescueTally() {
        const stage = STAGES[this.stageIdx];
        const from = this.stageStart || { captivesFreed: 0, captivesLost: 0 };
        return {
            all: stageCaptives(stage),
            need: stageNeed(stage),
            freed: this.captivesFreed - from.captivesFreed,
            lost: this.captivesLost - from.captivesLost,
        };
    }

    /** The lock is broken. Everyone inside goes free, and the hero is the better for it. */
    onWagonOpened(car) {
        const p = this.player;
        const left = Math.max(0, Math.round(car.clock));
        this.rescueStreak++;
        const times = Math.min(2, 1 + (this.rescueStreak - 1) * 0.25);
        const won = Math.round(RESCUE_SCORE * car.count * times) + left * 25;
        this.captivesFreed += car.count;
        this.score += won;
        // Every wagon opened makes the hero a little hardier for the rest of the campaign.
        this.bonusMaxHp += 5;
        p.maxHp += 5;
        const next = this.queuedFighter;
        if (next) next.hp = next.maxHp += 5;
        const heal = Math.round(p.maxHp * 0.25);
        p.hp = Math.min(p.maxHp, p.hp + heal);
        this.addValor(40);
        this.sound.playPickup();
        this.pipeline.addFlash(0.22);
        const kicker = this.rescueStreak > 1 ? `${this.rescueStreak} wagons in a row  ·  score ×${times}` : `${left} seconds to spare`;
        this.hud.banner(`${car.count} set free`, { kicker, style: 'road', dur: 2.4 });
        this.pop(v3(car.x + 1, 0, car.z + 1), `+${won.toLocaleString('en-US')}`, 'valor', 1.7);
        this.pop(p.pos, `+${heal}  ·  max health +5`, 'heal', 2.3);
        this.tellProgress();
    }

    /** It got away. Whoever was in it is gone. */
    onWagonEscaped(car) {
        this.captivesLost += car.count;
        this.rescueStreak = 0;
        this.sound.playUi(150);
        this.hud.banner('Carried off', { kicker: `${car.count} people lost`, style: 'road danger', dur: 2.4 });
        this.tellProgress();
    }

    /** After each wagon: whether enough are free, or still can be. */
    tellProgress() {
        const { all, need, freed, lost } = this.rescueTally();
        if (freed >= all) this.hud.objective('Everyone in the wagons is free', 4);
        else if (freed >= need) this.hud.objective(`${freed} of ${all} free. That is enough${freed + lost < all ? ', but there is another wagon ahead' : ''}.`, 4.5);
        else if (all - lost < need) this.hud.objective(`${lost} lost. Freeing ${need} is no longer possible.`, 4.5);
        else if (lost) this.hud.objective(`${lost} lost. The next wagon must not get away.`, 4.5);
        else this.hud.objective(`${freed} of ${all} free. At least ${need} are needed.`, 4.5);
    }

    /** One of them is coming to take hold of the hero. */
    onSeizeTell(e) {
        this.pop(e.pos, 'Grab!', 'grab', e.barHeight + 0.2);
        this.sound.at(this.panAt(e.pos.x)).playUi(240);
    }

    onHeroSeized() {
        this.mouseAttackTarget = null;
        this.mouseMoveTarget = null;
        this.comboCount = 0;
        this.sound.playSeize();
        this.addCameraShake(0.16, 0.12);
        this.voice.trigger(this.hero, 'hurt', {});
        this.hintOnce('seized', `A guard has hold of you. ${TOUCH ? 'Tap' : 'Press A'} quickly to break free.`, 4);
    }

    onHeroBrokeFree() {
        const p = this.player;
        this.score += 150;
        this.addValor(8);
        this.pop(p.pos, 'Broke free', 'valor', 2.6);
        this.vfx.spawnShockwave(p.pos, 2.8, 0xffe2a0, 0.4);
        this.hitStopTimer = 0.06;
    }

    onDriverUnseated(car, driver) {
        this.score += 300;
        this.addCombo();
        this.addValor(10);
        this.hitStopTimer = 0.06;
        this.addCameraShake(0.2, 0.16);
        this.pop(v3(driver.pos.x, 0, driver.pos.z + 0.6), 'Driver down', 'note', 3.1);
    }

    onCaptiveOut(car, pos) {
        this.pop(v3(pos.x, 0, pos.z + 0.8), '+1 free', 'note', 2.9);
        this.sound.at(this.panAt(pos.x)).playUi(880);
        // The hero sends them on their way as the first of them steps down, not into the crash of the door.
        if (this.cheeredCar !== car) {
            this.cheeredCar = car;
            this.voice.trigger(this.hero, 'freed', { priority: true, insist: true });
        }
    }

    /**
     * A chapter is over. The hero goes on with the lives he has left, for the rest of the campaign: nothing gives
     * them back but freeing everyone, which earns one more, and the scavenger's hidden pill (updateRunner).
     * Too few freed costs him one.
     */
    settleRescues() {
        const { all, need, freed } = this.rescueTally();
        const grade = !all ? 0 : freed >= all ? 1 : freed < need ? -1 : 0;
        this.lives = Math.max(0, this.player.lives + grade);
        this.rescueBoon = this.lives - this.player.lives;   // with none left there is none to take
        if (!all) return;
        const more = this.stageIdx + 1 < STAGES.length;
        let text = 'Enough came home.';
        if (freed >= all) text = more ? 'Nobody was lost. One extra life.' : 'Nobody was lost.';
        else if (freed < need) text = more && this.rescueBoon ? `${need} were needed. One life fewer.` : `${need} were needed.`;
        this.hud.showTally({ freed, all, need, text, grade });
    }

    /**
     * The boss is down and the chapter is won. The hero has SPOILS_TIME to pick up what he likes of the rewards;
     * then the victory cheer plays and the chapter closes, whatever is still lying there.
     */
    beginSpoils() {
        this.spoils = { t: 0, shown: -1, takenAt: 0 };
        if (this.world.standard) this.hud.objective('Take the blue banner at the foot of the throne', 0);
        this.hud.setAdvance(false);
        this.world.setBossMood(false);
        this.vfx.dispelBossMagic();
        // The Horde's fire-birds drop out of the sky with their master.
        for (const b of this.skyBirds) if (b.alive) b.takeHit(9999);
    }

    updateSpoils(dt) {
        const s = this.spoils;
        if (!s) return;
        const p = this.player;
        s.t += dt;
        const left = this.vfx.pickups.length;
        const steady = p.isAlive() && p.airY < 0.05 && !['KNOCKDOWN', 'GET_UP', 'HIT'].includes(p.state);
        const standard = this.world.standard;
        if (standard && standard.visible) {
            // The banner is what the chapter was fought for, so this one thing is waited for.
            if (!steady || Math.hypot(p.pos.x - standard.position.x, p.pos.z - standard.position.z) > 1.6) return;
            standard.visible = false;
            s.takenAt = s.t;
            this.sound.playUi(840);
            this.hud.objective('Banner recovered', 3);
        }
        const secs = Math.ceil(SPOILS_TIME - s.t);
        if (!standard && left > 0 && secs > 0 && secs !== s.shown) {
            s.shown = secs;
            this.hud.objective(`Gather the spoils: ${secs}`, 0);
        }
        const done = s.t >= SPOILS_TIME || (left === 0 && s.t >= SPOILS_LEAST);
        if (done && steady && s.t >= s.takenAt + (standard ? 1.2 : 0)) {
            this.spoils = null;
            if (s.shown > 0) this.hud.objective('');
            this.onStageCleared();
        }
    }

    /** A fallen boss throws its rewards clear of the body, toward the middle of the field. */
    dropBossSpoils(e) {
        const lastOne = !this.bossFoes.some((f) => f !== e && f.isAlive());
        const loot = lastOne ? ['valor', 'valor', 'valor'] : ['valor'];
        const spread = [[2.3, 0], [1.6, -1.05], [1.6, 1.05]];
        const { min, max } = this.arena();
        const dir = e.pos.x > this.camX ? -1 : 1;
        const from = v3(e.pos.x, 1.3, e.pos.z);
        loot.forEach((type, i) => {
            const at = v3(
                clamp(e.pos.x + dir * spread[i][0], min + 0.6, max - 0.6),
                0,
                clamp(e.pos.z + spread[i][1], ROAD_MIN_Z + 0.5, ROAD_MAX_Z - 0.5)
            );
            this.vfx.spawnPickup(type, at, from);
        });
        this.pop(e.pos, lastOne ? 'Spoils of war' : `${HERO_POWER_NAME} flask`, 'note', 2.0);
    }

    /** Boss banter: an opening threat, then a taunt every so often for as long as it stands. */
    updateBossTalk(dt) {
        if (this.bossGloatTimer > 0) this.bossGloatTimer -= dt;
        const b = this.bossEnemy;
        if (!b || !b.isAlive() || this.magicFreezeTimer > 0) return;
        this.bossTalkTimer -= dt;
        if (this.bossTalkTimer > 0) return;
        if (!this.bossIntroDone) {
            // Hold the opening line until the boss has walked into view.
            if (Math.abs(b.pos.x - this.camX) > 9.6) return;
            this.bossIntroDone = true;
            this.bossTalkTimer = 11 + Math.random() * 4;
            const answer = () => {
                if (this.mode === 'PLAYING' && this.bossEnemy) this.voice.trigger(this.hero, 'boss', { priority: true });
            };
            if (!b.voiceId || !this.voice.speakBoss(b.voiceId, 'intro', b.name, { force: true, onEnd: answer })) answer();
            return;
        }
        const spoke = this.player.isAlive() && this.bossSay('taunt');
        if (!spoke) this.bossTalkTimer = 2.5;
    }

    // ---- Boss powers: rising on a follower's life, and feeding on the hero's ----

    isLivingFollower(d) {
        return d.takeDamage ? d.alive : d.isAlive() && !d.removed;
    }

    /** The nearest follower a struck-down boss can feed on: its soldiers first, then its hounds. */
    findLifeDonor(boss) {
        const taken = new Set(this.bossRituals.map((b) => b.ritual && b.ritual.donor));
        const nearest = (list, ok) => {
            let best = null;
            let bestD = Infinity;
            for (const o of list) {
                if (!ok(o) || taken.has(o)) continue;
                const d = Math.hypot(o.pos.x - boss.pos.x, o.pos.z - boss.pos.z);
                if (d < bestD) {
                    bestD = d;
                    best = o;
                }
            }
            return best;
        };
        return nearest(this.enemies, (o) => o !== boss && !o.isBoss && !o.removed && o.isAlive() && o.role !== 'captive' && o.state !== 'RISE')
            || nearest(this.wildDogs, (o) => o.alive);
    }

    /**
     * Asked by a boss at the moment it is struck down (Fighter3D.deathWard). While one of
     * its followers still lives, the boss does not die: it falls, drains that follower and
     * rises again with part of its health. Returns true if the death is being held off.
     * The hero can break the rite by cutting the follower down before the boss is up.
     */
    beginBossRevive(e) {
        if (this.mode !== 'PLAYING' || !(e.revivesLeft > 0) || e.ritual) return false;
        const donor = this.findLifeDonor(e);
        if (!donor) return false;
        e.ritual = { donor, t: 0, dur: 1.9, moteTimer: 0 };
        this.bossRituals.push(e);
        this.director.releaseTokens(e);
        this.hud.banner(`${e.name} will not die`, { kicker: 'Taking a life', style: 'small danger', dur: 1.9 });
        this.hud.setBossCast('Taking a life', 2.3);
        this.sound.playBossMagicCast();
        this.addCameraShake(0.3, 0.2);
        this.vfx.spawnShockwave(e.pos, 2.6, e.toneHex, 0.5);
        if (!this.hintsSeen.revive) {
            this.hintsSeen.revive = true;
            this.hud.objective('The boss is feeding on a follower. Cut the follower down before the boss rises.', 6);
        }
        return true;
    }

    updateBossRituals(dt) {
        for (let i = this.bossRituals.length - 1; i >= 0; i--) {
            const e = this.bossRituals[i];
            const r = e.ritual;
            if (!r || e.removed || !this.enemies.includes(e)) {
                this.bossRituals.splice(i, 1);
                continue;
            }
            if (!this.isLivingFollower(r.donor)) {
                // The follower was cut down first. Another will do; with none left, the boss is finished.
                const next = this.findLifeDonor(e);
                if (!next) {
                    this.bossRituals.splice(i, 1);
                    e.ritual = null;
                    this.failBossRevive(e);
                    continue;
                }
                r.donor = next;
                r.t = Math.min(r.t, r.dur * 0.4);
            }
            const d = r.donor;
            r.t += dt;

            // The follower is held where it stands while its life is pulled out of it.
            if (!d.takeDamage && d.isActiveCombatant()) {
                if (d.state !== 'HIT') d.playAnim('Hit', false, 0.6, 0.1);
                d.state = 'HIT';
                d.stateTimer = 0.25;
                d.vel.x = 0;
                d.vel.z = 0;
                d.charging = false;
                d.pendingArrowFire = false;
                d.pendingSlam = false;
                d.superArmor = false;
            }
            r.moteTimer -= dt;
            if (r.moteTimer <= 0) {
                r.moteTimer = 0.035;
                const from = v3(d.pos.x + (Math.random() - 0.5) * 0.5, (d.takeDamage ? 0.6 : 1.25) + (Math.random() - 0.5) * 0.7, d.pos.z + 0.15);
                this.vfx.lifeMote(from, e.pos, { color: e.toneHex, dur: 0.5, yTo: 0.55, size: 0.72 });
                // The follower glows as it is emptied, so it is plain whom to cut down.
                if (Math.random() < 0.35) this.vfx.glowPuff(from, { color: e.toneHex, size: 1.3, grow: 0.6, life: 0.3, opacity: 0.55 });
            }

            if (r.t >= r.dur) {
                this.bossRituals.splice(i, 1);
                e.ritual = null;
                this.completeBossRevive(e, d);
            }
        }
    }

    completeBossRevive(e, donor) {
        const p = this.player;
        e.revivesLeft--;

        // The follower pays.
        this.vfx.spawnHitBurst(v3(donor.pos.x, donor.takeDamage ? 0.6 : 1.2, donor.pos.z + 0.2), e.toneHex, true);
        if (donor.takeDamage) {
            donor.takeDamage(99999, 0, false);
            this.sound.playDogDeath();
        } else {
            this.director.releaseTokens(donor);
            if (donor.isBlocking) donor.setBlocking(false);
            donor.invulnTimer = 0;
            donor.hp = 0;
            donor.vel.set(0, 0, 0);
            donor.state = 'DEAD';
            donor.stateTimer = 2.2;
            donor.playAnim('Death', false, 1.35, 0.08);
            if (donor.shatters) {
                this.graveFx.shatter(donor, Math.sign(e.pos.x - donor.pos.x) || 1, donor.tint);
                donor.root.visible = false;
                donor.stateTimer = 0.05;
                this.sound.at(this.panAt(donor.pos.x)).playBoneShatter();
            } else {
                this.sound.at(this.panAt(donor.pos.x)).playDeath();
            }
        }

        // The boss rises on what it took.
        e.hp = Math.max(1, Math.round(e.maxHp * e.reviveHealth));
        e.consecutiveLightHits = 0;
        e.stateTimer = 0.01;   // ends the knockdown: it gets up, briefly untouchable
        this.pop(e.pos, `+${e.hp}`, 'heal', e.barHeight);
        this.vfx.spawnShockwave(e.pos, 4.8, e.toneHex, 0.7);
        this.pipeline.addFlash(0.4);
        this.addCameraShake(0.55, 0.3);
        this.sound.playBossMagicCast();
        this.hud.banner(`${e.name} rises`, { kicker: 'On stolen life', style: 'small danger', dur: 2.0 });
        this.hud.setBossCast('Risen', 2.4);
        this.bossSay('taunt', true, e);
        if (p && p.isAlive()) {
            const dx = p.pos.x - e.pos.x;
            if (Math.hypot(dx, p.pos.z - e.pos.z) < 4.2) {
                p.setBlocking(false);
                p.vel.x = (dx >= 0 ? 1 : -1) * 9;
            }
        }
    }

    /** No follower left to feed on: the death that was held off lands after all. */
    failBossRevive(e) {
        e.revivesLeft = 0;
        e.hp = 0;
        e.state = 'DEAD';
        e.stateTimer = 2.2;
        this.hud.setBossCast('');
        this.hud.banner('The rite is broken', { style: 'small', dur: 1.6 });
        this.onEnemyKilled(e);
    }

    /**
     * A burning circle takes the life of a hero who stands in it, all the time it burns and wherever in it he is;
     * being knocked down by the fire does not spare him. The boss gets what he loses.
     */
    updateBossCircles(dt) {
        const p = this.player;
        if (this.magicFreezeTimer > 0) return;
        for (const z of this.vfx.bossMagicZones) {
            const boss = z.owner;
            const burning = z.age >= z.telegraphSec && (z.meteorsLeft > 0 || z.lingering > 0.45);
            const inside = Math.hypot(p.pos.x - z.center.x, p.pos.z - z.center.z) <= z.radius;
            if (!burning || !inside || !p.isAlive() || p.state === 'MAGIC' || !boss || !boss.isAlive()) continue;
            z.sapTimer = (z.sapTimer ?? CIRCLE_TICK) - dt;
            if (z.sapTimer > 0) continue;
            z.sapTimer += CIRCLE_TICK;
            const lost = Math.min(p.hp, Math.max(1, Math.round(p.maxHp * CIRCLE_DRAIN * CIRCLE_TICK * this.difficulty.enemyDamage)));
            p.sapLife(lost);
            this.damageTaken += lost;
            this.comboCount = 0;
            this.director.onPlayerHurt();
            this.pop(p.pos, `-${lost}`, 'hurt', 2.3);
            this.pipeline.addDamagePulse(0.4);
            this.feedBoss(boss, lost, 6);
            if (!p.isAlive()) this.bossSay('gloat', true, boss);
        }
    }

    /** Whatever health a boss's circle takes from the hero is added to the boss's own. */
    feedBoss(boss, lost, motes = 14) {
        const p = this.player;
        if (!boss || boss.removed || !boss.isAlive() || lost <= 0) return;
        const gain = Math.max(0, Math.min(Math.round(lost), Math.round(boss.maxHp - boss.hp)));
        const from = v3(p.pos.x, p.state === 'KNOCKDOWN' ? 0.5 : 1.25, p.pos.z + 0.2);
        for (let i = 0; i < motes; i++) {
            this.vfx.lifeMote(from, boss.pos, { color: 0xff3348, size: 0.66, dur: 0.6, delay: i * 0.04, yTo: boss.state === 'KNOCKDOWN' ? 0.55 : 1.5 });
        }
        if (gain > 0) {
            boss.hp += gain;
            this.pop(boss.pos, `+${gain}`, 'heal', boss.barHeight);
        }
        this.hud.setBossCast('Draining your life', 1.8);
        this.sound.playUi(210);
    }

    bossSay(event, force = false, who = this.bossEnemy) {
        if (!who || !who.voiceId || !who.isAlive()) return false;
        const spoke = this.voice.speakBoss(who.voiceId, event, who.name, { force });
        if (spoke) this.bossTalkTimer = 10 + Math.random() * 5;
        return spoke;
    }

    onStageCleared() {
        const stage = STAGES[this.stageIdx];
        this.mode = 'STAGE_CLEAR';
        this.settleRescues();
        this.stageClearTimer = stageCaptives(stage) ? 5.2 : 3.4;   // time to read how many were freed
        this.player.setBlocking(false);
        this.player.vel.set(0, 0, 0);
        this.player.state = 'CHEER';
        this.player.stateTimer = 0;
        this.player.playAnim('Cheer', true, 1.0, 0.15);
        this.sound.startBgm('victory');
        this.sound.playFanfare();
        this.score += 1000;
        this.hud.setAdvance(false);
        const last = this.stageIdx + 1 >= STAGES.length;
        if (last) {
            this.scoreboard.finish(this.runId && {
                run: this.runId, freed: this.captivesFreed, captives: this.captivesFreed + this.captivesLost,
                timeMs: Math.round(this.campaignTime * 1000), attacks: this.attacksUsed, difficulty: this.difficulty.id,
            });
        }
        const victory = stage.standard ? 'The banner of Ziklag is yours' : 'Chapter complete';
        this.hud.banner(last ? 'The Warlord has fallen' : victory, { kicker: stage.title, dur: 3.0 });
    }

    advanceToNextStage() {
        if (this.stageIdx + 1 >= STAGES.length) {
            // The campaign is won. Where the fort has its great gate, the champions break it down
            // and the people come out; that scene brings up the last card itself.
            if (!this.finale.begin()) this.showEnd(true);
        } else {
            // Night falls between chapters: the warrior prays, a scripture is read, and
            // the vigil itself loads the next chapter when the player says Amen.
            this.interlude.begin(this.stageIdx + 1);
        }
    }

    showEnd(victory) {
        const stage = STAGES[this.stageIdx];
        const met = this.captivesFreed + this.captivesLost;
        const enough = met > 0 && this.captivesFreed / met >= RESCUE_NEED;
        const endings = stage.endings || {};
        const ending = (this.captivesLost === 0 ? endings.all : enough ? endings.some : endings.few)
            || { title: 'Ziklag is restored', text: 'The captives walk home under an open sky.' };
        this.mode = 'END';
        this.endVictory = victory;
        this.endShownAt = performance.now();
        // Over the last scene the card is lighter, so the people can still be seen coming out behind it.
        const overFinale = victory && this.finale.active;
        document.getElementById('screen-end').classList.toggle('over-finale', overFinale);
        if (victory && !this.preview) this.clearSave(); // the campaign is finished; there is nothing left to resume
        if (victory) this.sound.startBgm(overFinale ? 'triumph' : 'victory');
        else this.sound.stopBgm();

        // The campaign is judged first of all by how many people it brought home.
        let points = 60 * (met ? this.captivesFreed / met : 0) + 40 - Math.min(26, this.revivesUsed * 5) - Math.min(14, this.damageTaken / 60);
        if (this.difficulty.id === 'champion') points += 8;
        if (this.difficulty.id === 'story') points -= 8;
        if (!enough) points = Math.min(points, 55);   // however well the fights went, too few came home
        const rating = !victory ? '—' : points >= 90 ? 'S' : points >= 74 ? 'A' : points >= 56 ? 'B' : 'C';

        this.hud.showHud(false);
        this.hud.showEnd({
            kicker: victory ? 'The Rescue of Ziklag' : `${stage.subtitle} — ${stage.title}`,
            title: victory ? ending.title : 'You have fallen',
            text: victory
                ? ending.text.replace('{lost}', this.captivesLost)
                : 'The Horde marches on with those you love. Stand up. Go again.',
            rating,
            stats: [
                ['Score', this.score.toLocaleString('en-US')],
                ['Slaves freed', met ? `${this.captivesFreed} of ${met}` : '0'],
                ...(victory && met ? [['Known as', rescueTitle(this.captivesFreed, this.captivesLost)]] : []),
                ['Enemies felled', String(this.kills)],
                ['Best combo', String(this.bestCombo)],
                ['Parries', String(this.parries)],
                ['Lives used', String(this.revivesUsed)],
                ['Attacks used', this.attacksUsed.toLocaleString('en-US')],
                ['Difficulty', this.difficulty.name],
                ['Time', formatTime(this.campaignTime * 1000)],
            ],
            primaryLabel: victory ? 'Play again' : 'Retry chapter',
        });
        this.scoreboard.showResult(victory && !this.preview);
    }

    onEndPrimary() {
        if (this.mode !== 'END') return;
        // The key that skipped the last scene must not also start the campaign again.
        if (performance.now() - (this.endShownAt || 0) < 700) return;
        this.hud.hideEnd();
        if (this.endVictory) {
            this.resetCampaignStats();
            this.runId = newId();
            this.loadStage(this.preview ? this.stageIdx : 0, { preview: this.preview });
        } else {
            this.revivesUsed = 0;
            this.damageTaken = 0;
            this.loadStage(this.stageIdx, { retry: true });
        }
    }

    togglePause(force) {
        const want = force === undefined ? !this.paused : force;
        if (want === this.paused) return;
        if (want && (this.mode !== 'PLAYING' || this.prologue.active)) return;
        this.paused = want;
        if (want) {
            this.keys.clear();
            this.isSprinting = false;
            if (this.player) this.player.setBlocking(false);
            this.refreshSettingsUi();
            this.hud.showPause('pause');
        } else {
            this.hud.hidePause();
            this.clock.getDelta();
        }
    }

    // =====================================================================
    // Input
    // =====================================================================
    onKeyDown(e) {
        if (this.scoreboard.onKey(e)) return;
        const code = e.code;
        if (e.target && e.target.type === 'range') return;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault();
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.prologue.onKey(e)) return;
        const inField = e.target && (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT');

        if (this.paused) {
            if (code === 'Escape' || code === 'KeyP') this.togglePause(false);
            return;
        }

        switch (this.mode) {
            case 'TITLE':
                if (inField && code !== 'Enter') return;
                if (code === 'ArrowLeft') this.selectHero(this.heroIdx - 1);
                else if (code === 'ArrowRight') this.selectHero(this.heroIdx + 1);
                else if (code === 'Enter' && !e.repeat) { e.preventDefault(); if (this.readSave()) this.continueCampaign(); else this.beginCampaign(); }
                else if (/^Digit[1-4]$/.test(code)) this.selectHero(Number(code.slice(5)) - 1);
                return;
            case 'CHAPTER':
                if ((code === 'Enter' || code === 'Space') && !e.repeat) { e.preventDefault(); this.continueFromChapter(); }
                return;
            case 'INTERLUDE':
                this.interlude.onKey(e);
                return;
            case 'FINALE':
                this.finale.onKey(e);
                return;
            case 'DIALOG':
                if ((code === 'Enter' || code === 'Space' || code === 'KeyA') && !e.repeat) { e.preventDefault(); this.advanceDialog(); }
                return;
            case 'END':
                if (code === 'Enter' && !e.repeat) { e.preventDefault(); this.onEndPrimary(); }
                return;
            case 'PLAYING':
                break;
            default:
                return;
        }

        if (code === 'Escape' || code === 'KeyP') {
            this.togglePause(true);
            return;
        }
        if (e.repeat) return;
        this.sound.ensureContext();

        if (code.startsWith('Arrow')) {
            const now = performance.now();
            if ((code === 'ArrowLeft' || code === 'ArrowRight') && this.lastArrowTap.code === code && now - this.lastArrowTap.time < 270) {
                this.isSprinting = true;
            }
            this.lastArrowTap = { code, time: now };
        }
        this.keys.add(code);

        const p = this.player;
        if (!p) return;
        // In a guard's arms every button does the same thing, except the hero's power, which is out of them at once.
        if (this.grapple.on && code !== 'KeyD' && code !== 'KeyL') {
            if (!code.startsWith('Arrow') && code !== 'KeyC' && code !== 'KeyQ' && code !== 'KeyB' && !code.startsWith('Shift')) this.grapple.struggle();
            return;
        }
        switch (code) {
            case 'KeyA': case 'KeyJ':
                this.mouseMoveTarget = null;
                // Attack at a full run becomes a diving thrust.
                if (p.state === 'RUN' && !p.triggerDive()) p.triggerAttack(this.isCloseRangeForArcher());
                else if (p.state !== 'DIVE') p.triggerAttack(this.isCloseRangeForArcher());
                break;
            case 'KeyE': case 'KeyO':
                this.mouseMoveTarget = null;
                this.mouseAttackTarget = null;
                if (p.state === 'RUN') p.triggerDive();
                else p.triggerKick();
                break;
            // The two chain skills: on their own from a standstill, or worked into a chain of attacks.
            case 'KeyW': case 'KeyY':
                this.mouseMoveTarget = null;
                this.mouseAttackTarget = null;
                p.triggerKnee();
                break;
            case 'KeyR': case 'KeyH':
                this.mouseMoveTarget = null;
                this.mouseAttackTarget = null;
                p.triggerBackhand();
                break;
            case 'KeyS': case 'Space': case 'KeyK':
                if (p.triggerJump()) this.sound.playUi(320);
                break;
            case 'KeyF': case 'KeyU':
                p.triggerSpin(this.isCloseRangeForArcher());
                break;
            case 'KeyD': case 'KeyL':
                this.castArt();
                break;
            case 'KeyX': case 'KeyI':
                this.playerDash();
                break;
            case 'KeyQ':
                this.cycleQueuedHero();
                break;
            case 'KeyB':
                this.toggleBow();
                break;
            default:
                break;
        }
    }

    onKeyUp(e) {
        this.keys.delete(e.code);
        if (!this.keys.has('ArrowLeft') && !this.keys.has('ArrowRight')) this.isSprinting = false;
    }

    playerDash() {
        const p = this.player;
        let dx = 0;
        let dz = 0;
        if (this.keys.has('ArrowLeft')) dx -= 1;
        if (this.keys.has('ArrowRight')) dx += 1;
        if (this.keys.has('ArrowUp')) dz -= 1;
        if (this.keys.has('ArrowDown')) dz += 1;
        if (dx === 0 && dz === 0) dx = p.facingRight ? 1 : -1;
        if (p.triggerDash(dx, dz)) {
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            this.sound.playSlash(false);
            this.vfx.spawnMoveRing(p.pos.x, p.pos.z, true);
        }
    }

    updateMouseRay(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
        this.mouseNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        this.mouseNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    }

    pickEnemyAtRay() {
        let best = null;
        let bestDist = Infinity;
        const sphere = new THREE.Sphere();
        const hit = new THREE.Vector3();
        const test = (ent, y, r) => {
            if (!ent.isHittable()) return;
            sphere.center.set(ent.pos.x, ent.pos.y + y, ent.pos.z);
            sphere.radius = r;
            if (this.raycaster.ray.intersectSphere(sphere, hit)) {
                const d = this.raycaster.ray.origin.distanceToSquared(hit);
                if (d < bestDist) {
                    bestDist = d;
                    best = ent;
                }
            }
        };
        for (const e of this.enemies) test(e, 1.15, e.bodyRadius * 1.48);
        for (const d of this.wildDogs) test(d, 0.65, 0.95);
        for (const r of this.cavalry.riders) test(r.mark, 1.15, 1.35);
        // The door of a wagon, when nobody stands in front of it.
        if (!best && this.caravan) test(this.caravan.doorTarget, 1.9, 1.45);
        return best;
    }

    pickGroundPoint() {
        if (!this.raycaster.ray.intersectPlane(this.groundPlane, this.mouseHitPt)) return null;
        const { min, max } = this.fightArena();
        const z = clamp(this.mouseHitPt.z, ROAD_MIN_Z, ROAD_MAX_Z);
        // There is road past the edge of the picture: a click there is to go on, not to stop at it.
        const off = this.mouseHitPt.x - this.camX;
        const on = Math.abs(off) > this.view.edge({ y: 0, z }) ? Math.sign(off) * WALK_ON : 0;
        return v3(clamp(this.mouseHitPt.x + on, min, max), 0, z);
    }

    onPointerDown(e) {
        this.sound.ensureContext();
        // On a phone the stick and the buttons do the fighting: here a tap only turns the page.
        if (this.touch && this.mode !== 'TITLE') {
            if (this.mode === 'DIALOG' && !this.paused) this.advanceDialog();
            return;
        }
        this.updateMouseRay(e.clientX, e.clientY);

        if (this.mode === 'TITLE') {
            if (e.button !== 0 || this.paused) return;
            const hits = this.raycaster.intersectObjects(this.heroPickTargets, false);
            if (hits.length) this.selectHero(hits[0].object.userData.heroIdx);
            return;
        }
        if (this.mode !== 'PLAYING' || this.paused || !this.player) return;
        const p = this.player;
        if (this.grapple.on) {
            this.grapple.struggle();
            return;
        }

        if (e.button === 2) {
            const pt = this.pickGroundPoint();
            if (pt && !MOVE_LOCKED.includes(p.state)) p.facingRight = pt.x >= p.pos.x;
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            p.triggerSpin(this.isCloseRangeForArcher());
            return;
        }
        if (e.button === 1) {
            e.preventDefault();
            if (p.triggerJump()) this.sound.playUi(320);
            return;
        }
        if (e.button !== 0) return;
        this.mouseDown = true;

        const enemy = this.pickEnemyAtRay();
        if (enemy) {
            this.mouseAttackTarget = enemy;
            this.mouseMoveTarget = null;
            const dx = enemy.pos.x - p.pos.x;
            const dz = Math.abs(enemy.pos.z - p.pos.z);
            const range = p.bowReady && !enemy.isDoor ? 9.5 : 2.45;
            if (Math.abs(dx) <= range && dz <= 1.2) {
                if (!MOVE_LOCKED.includes(p.state)) p.facingRight = dx >= 0;
                p.triggerAttack(p.isArcherHero ? Math.abs(dx) <= 2.75 : true);
            } else {
                this.mouseSprint = Math.abs(dx) > 4.2;
            }
            return;
        }

        const pt = this.pickGroundPoint();
        if (pt) {
            const now = performance.now();
            const dist = Math.hypot(pt.x - p.pos.x, pt.z - p.pos.z);
            this.mouseSprint = dist > 4.5 || now - this.lastGroundClickTime < 300;
            this.lastGroundClickTime = now;
            this.mouseAttackTarget = null;
            this.mouseMoveTarget = pt;
            this.vfx.spawnMoveRing(pt.x, pt.z, this.mouseSprint);
        }
    }

    onPointerMove(e) {
        if (this.paused) return;
        if (this.mode === 'TITLE') {
            this.updateMouseRay(e.clientX, e.clientY);
            const hits = this.raycaster.intersectObjects(this.heroPickTargets, false);
            this.canvas.style.cursor = hits.length ? 'pointer' : 'default';
            return;
        }
        if (this.mode !== 'PLAYING' || !this.player) return;
        if (this.mouseDown && !this.mouseAttackTarget) {
            this.updateMouseRay(e.clientX, e.clientY);
            const pt = this.pickGroundPoint();
            if (pt) {
                this.mouseSprint = Math.hypot(pt.x - this.player.pos.x, pt.z - this.player.pos.z) > 4.2;
                this.mouseMoveTarget = pt;
            }
        }
    }

    // =====================================================================
    // Player
    // =====================================================================
    /**
     * The archer looses a shot: one arrow from the quiver, however many shafts the shot throws
     * (the finisher's fan). The sweep's pair and the whirlwind's volleys cost nothing: see
     * checkPlayerAttackHits. False when the quiver is empty.
     */
    spendHeroArrow(p) {
        if (!p.spendArrow()) return false;
        if (p.arrows === 0) {
            this.sound.playUi(300);
            this.hud.objective('The quiver is empty. Sword out.', 4.5);
        } else if (p.arrows === 10) {
            this.hud.objective('Ten arrows left', 2.5);
        }
        return true;
    }

    /** B: the archer puts her bow away, to fight with the sword and keep her arrows, or takes it up again. */
    toggleBow() {
        const p = this.player;
        if (!p || !p.isArcherHero || !Number.isFinite(p.arrows) || this.mode !== 'PLAYING' || p.state === 'DEAD') return;
        if (p.arrows <= 0) {
            this.sound.playUi(210);
            this.hud.objective('The quiver is empty.', 2);
            return;
        }
        p.setBowStowed(!p.bowStowed);
        this.sound.playUi(p.bowStowed ? 260 : 380);
        this.hud.objective(p.bowStowed ? 'Bow away. Sword only, arrows kept.' : 'Bow in hand.', 2.4);
    }

    isCloseRangeForArcher() {
        const p = this.player;
        if (!p || !p.isArcherHero || !p.bowReady) return true;
        const near = (ent) => ent.isHittable() && Math.abs(ent.pos.x - p.pos.x) <= 2.75 && Math.abs(ent.pos.z - p.pos.z) <= 1.35;
        if (this.enemies.some(near) || this.wildDogs.some(near) || this.cavalry.riders.some((r) => near(r.mark))) return true;
        if (this.runner && this.runner.active && Math.abs(this.runner.pos.x - p.pos.x) <= 3 && Math.abs(this.runner.pos.z - p.pos.z) <= 1.6) return true;
        return Boolean(this.caravan) && this.caravan.atDoor(p);
    }

    walk(p, dirX, dirZ, sprint, zScale) {
        const spd = sprint ? p.runSpeed : p.speed;
        p.vel.x = dirX * spd;
        p.vel.z = dirZ * spd * zScale;
        if (p.onGround) {
            p.state = sprint ? 'RUN' : 'WALK';
            p.playAnim(sprint ? 'Run' : 'Walk', true, sprint ? 1.25 : 1.15, 0.10);
        }
    }

    updatePlayerMovement() {
        const p = this.player;
        const locked = MOVE_LOCKED.includes(p.state);
        if (p.isArcherHero && !locked) p.setArcherCombatMode(this.isCloseRangeForArcher());

        let mx = 0;
        let mz = 0;
        if (this.keys.has('ArrowLeft')) mx -= 1;
        if (this.keys.has('ArrowRight')) mx += 1;
        if (this.keys.has('ArrowUp')) mz -= 1;
        if (this.keys.has('ArrowDown')) mz += 1;
        if (this.stick) ({ x: mx, z: mz } = this.stick);

        if (locked) {
            // The whirlwind can be steered through a crowd.
            if (p.state === 'WHIRLWIND' && (mx !== 0 || mz !== 0)) {
                const len = Math.hypot(mx, mz);
                p.vel.x = (mx / len) * 2.8;
                p.vel.z = (mz / len) * 2.1;
            }
            return;
        }

        const wantsBlock = this.keys.has('KeyC') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.mouseBlockHeld;
        if (wantsBlock && p.onGround) {
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            if (mx < 0) p.facingRight = false;
            else if (mx > 0) p.facingRight = true;
            p.setBlocking(true);
            return;
        }
        if (p.isBlocking) p.setBlocking(false);

        if (mx !== 0 || mz !== 0) {
            this.mouseMoveTarget = null;
            this.mouseAttackTarget = null;
            const len = Math.hypot(mx, mz);
            if (mx > 0) p.facingRight = true;
            else if (mx < 0) p.facingRight = false;
            this.walk(p, mx / len, mz / len, this.isSprinting, 0.78);
            return;
        }

        if (this.mouseAttackTarget) {
            const target = this.mouseAttackTarget;
            const stillThere = (target.isDoor || target.isRider || this.enemies.includes(target) || this.wildDogs.includes(target)) && target.isHittable();
            if (!stillThere) {
                this.mouseAttackTarget = null;
            } else {
                const dx = target.pos.x - p.pos.x;
                const dz = target.pos.z - p.pos.z;
                p.facingRight = dx >= 0;
                const rangeX = target.isDoor ? 1.5 : p.bowReady ? 8.8 : 2.25;
                if (!target.isDoor && p.state === 'RUN' && Math.abs(dx) <= 4.6 && Math.abs(dx) > 2.6 && Math.abs(dz) <= 0.8 && p.triggerDive()) {
                    // Sprinting at a clicked enemy ends in a diving thrust.
                    this.mouseAttackTarget = null;
                    return;
                }
                if (Math.abs(dx) <= rangeX && Math.abs(dz) <= 1.05) {
                    p.vel.x = 0;
                    p.vel.z = 0;
                    this.mouseAttackTarget = null;
                    p.triggerAttack(p.isArcherHero ? Math.abs(dx) <= 2.75 : true);
                    return;
                }
                const toX = target.pos.x + (dx >= 0 ? -1.65 : 1.65) - p.pos.x;
                const dist = Math.hypot(toX, dz);
                if (dist > 0.2) {
                    this.walk(p, toX / dist, dz / dist, this.mouseSprint || dist > 4.0, 0.82);
                    return;
                }
            }
        }

        if (this.mouseMoveTarget) {
            const toX = this.mouseMoveTarget.x - p.pos.x;
            const toZ = this.mouseMoveTarget.z - p.pos.z;
            const dist = Math.hypot(toX, toZ);
            if (dist > 0.35) {
                if (Math.abs(toX) > 0.08) p.facingRight = toX > 0;
                this.walk(p, toX / dist, toZ / dist, this.mouseSprint, 0.82);
                return;
            }
            this.mouseMoveTarget = null;
            this.mouseSprint = false;
        }

        p.vel.x = 0;
        p.vel.z = 0;
        if (p.onGround && p.state !== 'IDLE' && p.state !== 'BLOCK') {
            p.state = 'IDLE';
            p.playAnim('Idle', true, 1.0, 0.12);
        }
    }

    /** React to the player's state machine entering a new move (sound, AI awareness). */
    trackPlayerState() {
        const p = this.player;
        const st = p.state;
        if (st === this.prevPlayerState) return;
        this.prevPlayerState = st;
        if (st === 'KICK' || st === 'KNEE' || st === 'BACKHAND' || st === 'DIVE') {
            this.attackSerial++;
            this.kickHit.clear();
            this.director.onPlayerAttackStart(st === 'DIVE' ? 'jump' : 'light');
            this.sound.at(this.panAt(p.pos.x)).playSlash(st === 'DIVE');
            if (st === 'DIVE') this.vfx.spawnMoveRing(p.pos.x, p.pos.z, true);
            return;
        }
        if (!ATTACK_STATES.includes(st)) return;
        this.attackSerial++;
        const bow = p.isArcherHero && !p.archerMeleeMode;
        if (st === 'SPIN') {
            this.director.onPlayerAttackStart('spin');
            if (bow) this.sound.playBowDraw(); else this.sound.at(this.panAt(p.pos.x)).playSlash(true);
        } else if (st === 'WHIRLWIND') {
            this.director.onPlayerAttackStart('whirlwind');
        } else {
            this.director.onPlayerAttackStart(p.onGround ? 'light' : 'jump');
            if (bow) this.sound.playBowDraw(); else this.sound.at(this.panAt(p.pos.x)).playSlash(st === 'ATTACK_3');
        }
    }

    artLevel() {
        return Math.min(ART_LEVELS, Math.floor(this.valor / VALOR_MAX));
    }

    addValor(amount) {
        if (amount <= 0 || this.valor >= VALOR_CAP) return;
        const before = this.artLevel();
        this.valor = Math.min(VALOR_CAP, this.valor + amount);
        const level = this.artLevel();
        if (level > before && this.player) {
            this.sound.playUi(780 + level * 90);
            this.pop(this.player.pos, level > 1 ? `${HERO_POWER_NAME} ×${level}` : `${HERO_POWER_NAME} ready`, 'valor', 2.5);
        }
    }

    addCombo() {
        this.comboCount++;
        this.comboDecayTimer = 2.6;
        if (this.comboCount > this.bestCombo) this.bestCombo = this.comboCount;
    }

    pop(pos, text, cls, y = 2.1) {
        this.hud.popup(pos, text, cls, this.camera, y);
    }

    /**
     * Spend one unit of the hero's power (HERO_POWER_NAME). The blow is modest; what matters is that every enemy
     * in sight is thrown to the ground, which buys room to plan the next attack.
     * Units cannot be chained back to back, and a boss that has just been floored
     * braces against the next cast.
     */
    castArt() {
        const p = this.player;
        const hero = this.hero;
        if (!p || this.mode !== 'PLAYING') return;
        if (this.artLevel() < 1 || this.artCooldown > 0) {
            this.sound.playUi(210);
            return;
        }
        if (!p.triggerMagic()) return;

        this.valor -= VALOR_MAX;
        this.artCooldown = ART_LOCKOUT;
        const form = hero.artElement;
        this.sound.playMagic(form);
        this.voice.trigger(hero, 'magic', { enemiesLeft: this.enemies.length, priority: true });
        if (this.caravan) this.caravan.startle();
        this.cavalry.startle();
        this.hud.banner(hero.artName, { style: 'small', dur: 1.4 });
        this.addCameraShake(0.7, 0.3);
        this.pipeline.addFlash(0.3);

        // Each target is struck when its bolt, fireball, boulder or whirlwind actually arrives.
        const strikes = [];
        const add = (kind, target) => {
            const dx = Math.abs(target.pos.x - p.pos.x);
            if (dx > ART_REACH) return;
            const delay = form === 'whirlwind' ? Math.max(0.08, (dx - 0.4) / 11) : Math.min(1.0, 0.38 + strikes.length * 0.07);
            strikes.push({ kind, target, t: delay, pos: target.pos.clone().setY(0) });
        };
        for (const e of this.enemies) if (e.isAlive()) add('enemy', e);
        for (const d of this.wildDogs) if (d.alive) add('dog', d);
        for (const b of this.skyBirds) if (b.alive) add('bird', b);
        this.artStrikes.push(...strikes);
        this.vfx.spawnArt(form, p.pos, strikes.map((st) => ({ pos: st.pos, delay: st.t })), 2, ART_REACH);
        const longest = strikes.reduce((m, st) => Math.max(m, st.t), 0.5);
        this.magicFreezeTimer = Math.min(1.5, longest + 0.3);
    }

    updateArtStrikes(dt) {
        if (this.artCooldown > 0) this.artCooldown -= dt;
        if (!this.artStrikes.length) return;
        const p = this.player;
        const hero = this.hero;
        for (let i = this.artStrikes.length - 1; i >= 0; i--) {
            const st = this.artStrikes[i];
            st.t -= dt;
            if (st.t > 0) continue;
            this.artStrikes.splice(i, 1);
            const t = st.target;
            const base = hero.artDamage * ART_UNIT_POWER;
            const dir = t.pos.x >= p.pos.x ? 1 : -1;
            if (st.kind === 'bird') {
                if (t.alive && t.takeHit(Math.round(base))) {
                    this.vfx.spawnHitBurst(t.pos, 0xff9a24, true);
                    if (!t.alive) this.onSkyBirdKilled(t);
                }
                continue;
            }
            if (st.kind === 'dog') {
                if (t.isHittable() && t.takeDamage(Math.round(base), dir, true)) this.onWildDogKilled(t);
                continue;
            }
            // A boss in the middle of its phase-change roar is out of reach, magic included.
            if (!t.isAlive() || t.state === 'ROAR') continue;
            const dmg = Math.round(base * (t.isBoss ? 0.55 : t.role === 'mini_boss' ? 0.8 : 1));
            if (t.mount) {
                // A man in the saddle is thrown out of it, which is blow enough.
                this.cavalry.unhorse(t.mount, dir, dmg);
                continue;
            }
            t.invulnTimer = 0;
            t.superArmor = false;
            if (t.state === 'KNOCKDOWN' || t.state === 'GET_UP') t.state = 'HIT';
            // Everyone is thrown to the ground. A boss floored by magic in the last few
            // seconds has braced for it and is only staggered.
            const braced = t.isBoss && this.campaignTime < (t.magicBracedUntil || 0);
            if (!braced) {
                t.consecutiveLightHits = 99;
                if (t.isBoss) t.magicBracedUntil = this.campaignTime + 9;
            }
            if (!t.takeHit(dmg, dir, true)) continue;
            this.pop(t.pos, `-${dmg}`, 'valor', t.barHeight);
            this.score += dmg * 3;
            this.sound.at(this.panAt(t.pos.x)).playHit(true);
            this.director.onEnemyHit(t, true);
            if (hero.artElement === 'whirlwind' && t.state !== 'DEAD' && !t.isBoss) {
                // The whirlwind carries its victims up and away before dropping them.
                t.onGround = false;
                t.vel.y = 8.5;
                t.vel.x = dir * 5;
            }
            if (t.state === 'DEAD') this.onEnemyKilled(t);
        }
    }

    /** One enemy struck by a melee blow; returns true if it took damage. */
    strikeEnemy(e, dmg, knockDir, heavy, color) {
        if (!heavy && e.isGuardingAgainst(knockDir)) {
            if (e._deflectSerial !== this.attackSerial) {
                e._deflectSerial = this.attackSerial;
                const at = e.pos.clone().add(v3(-knockDir * 0.6, 1.35, 0.25));
                this.vfx.spawnHitBurst(at, 0xfff0b0, false);
                this.sound.playShieldBlock();
                this.pop(e.pos, 'Guarded', 'note', e.barHeight);
                e.vel.x = knockDir * 1.6;
            }
            return false;
        }
        if (!e.takeHit(dmg, knockDir, heavy)) return false;
        this.vfx.spawnHitBurst(e.pos.clone().add(v3(0, 1.35, 0.25)), color, heavy);
        this.pop(e.pos, `-${dmg}`, heavy ? 'heavy' : 'hit', e.barHeight);
        this.score += heavy ? 30 : 20;
        this.addCombo();
        this.addValor(dmg * 0.2);
        this.director.onEnemyHit(e, heavy);
        if (e.state === 'DEAD') this.onEnemyKilled(e);
        return true;
    }

    strikeDog(dog, dmg, knockDir, heavy) {
        const killed = dog.takeDamage(dmg, knockDir, heavy);
        this.vfx.spawnHitBurst(dog.pos.clone().setY(0.7), heavy ? 0xff9430 : 0xffe07a, heavy);
        this.pop(dog.pos, `-${dmg}`, heavy ? 'heavy' : 'hit', 1.3);
        this.addCombo();
        this.addValor(dmg * 0.2);
        if (killed) this.onWildDogKilled(dog);
    }

    /** A melee blow that may reach the lock of the wagon being fought over. */
    strikeWagon(reachX, reachZ, allAround, heavy) {
        return Boolean(this.caravan) && this.caravan.strike(reachX, reachZ, allAround, heavy);
    }

    /** Any player blow that reaches the scavenger shakes one item loose. */
    strikeRunner(reachX, reachZ, allAround) {
        const r = this.runner;
        const p = this.player;
        if (!r || !r.active || r.hitSerial === this.attackSerial) return false;
        const dx = r.pos.x - p.pos.x;
        const dz = Math.abs(r.pos.z - p.pos.z);
        const inFront = allAround || (p.facingRight ? dx > -0.8 && dx < reachX + 0.3 : dx < 0.8 && dx > -(reachX + 0.3));
        if (!inFront || Math.abs(dx) > reachX + 0.3 || dz > reachZ + 0.3) return false;
        const drop = r.hit(dx >= 0 ? 1 : -1);
        if (!drop) return false;
        r.hitSerial = this.attackSerial;
        // The drop lands clear of the hero so it is seen before it is picked up.
        const { min, max } = this.arena();
        const at = v3(clamp(r.pos.x + (dx >= 0 ? 2.6 : -2.6), min + 0.5, max - 0.5), 0, r.pos.z);
        this.vfx.spawnPickup(drop, at);
        this.vfx.spawnHitBurst(v3(r.pos.x, 0.8, r.pos.z + 0.2), 0x8fdcff, false);
        this.pop(r.pos, drop === 'valor' ? `${HERO_POWER_NAME} flask` : drop === 'life_pill' ? 'A hidden life' : 'Provisions', 'note', 1.6);
        if (drop === 'life_pill') this.sound.playUi(1320);
        this.score += 100;
        return true;
    }

    updateRunner(dt) {
        const r = this.runner;
        if (!r) return;
        if (r.active) {
            r.update(dt, this.camX, this.outOfSight() + 1.9);
            const terrain = this.world.terrain;
            if (terrain) {
                // The scavenger knows the ground: it scrambles over rock and hops the ravines.
                const pit = terrain.pitAt(r.pos.x);
                const want = pit
                    ? Math.max(terrain.surface(pit.x0 - 0.05), terrain.surface(pit.x1 + 0.05)) + 1.1 * Math.sin(Math.PI * (r.pos.x - pit.x0) / (pit.x1 - pit.x0))
                    : terrain.surface(r.pos.x, r.pos.z);
                this.runnerY = (this.runnerY ?? 0) + (want - (this.runnerY ?? 0)) * Math.min(1, dt * 16);
                r.pos.y = this.runnerY;
                r.root.position.y = this.runnerY;
            }
            return;
        }
        // Shows up between the opening fight and the boss, never while magic is in the air.
        if (this.runnersLeft <= 0 || this.waveIdx < 1 || this.spoils || this.magicFreezeTimer > 0 || (this.caravan && this.caravan.rolling)) return;
        // Every chapter has its extra life. If the hero was too quick for the one who has it, he comes now, before the boss is upon them.
        const overdue = this.lifeThief > 0 && this.waveIdx >= STAGES[this.stageIdx].waves.length - 1;
        if (!overdue) {
            if (this.bossEnemy) return;
            this.runnerTimer -= dt;
            if (this.runnerTimer > 0) return;
        }
        const hasLife = overdue || this.lifeThief === 1;
        this.lifeThief = hasLife ? 0 : Math.max(0, this.lifeThief - 1);
        this.runnersLeft--;
        this.runnerTimer = 22 + Math.random() * 14;
        const side = Math.random() < 0.5 ? 1 : -1;
        const z = (Math.random() * 2 - 1) * 1.6;
        // Two health pills each: they are the only healing in the game. The last in the list is knocked loose first.
        const carried = Math.random() < 0.5 ? ['valor', 'health_pill', 'valor', 'health_pill'] : ['valor', 'health_pill', 'health_pill', 'valor'];
        if (this.stageIdx >= 3) carried.unshift('valor');
        if (hasLife) {
            // In place of a flask, so that his rack gives nothing away, and deep enough to take two or three blows.
            carried.splice(carried.indexOf('valor'), 1);
            carried.splice(carried.length - (Math.random() < 0.5 ? 1 : 2), 0, 'life_pill');
        }
        r.spawn(this.camX + side * this.outOfSight(side), z, -side, carried);
        this.sound.playUi(940);
        if (!this.runnerSeen) {
            this.runnerSeen = true;
            this.hud.objective('A scavenger with stolen flasks. Strike or kick it before it gets away.', 5);
        }
    }

    checkPlayerKickHits() {
        const p = this.player;
        if (!p.kickActive()) return;
        const flying = p.state === 'DIVE';
        const knee = p.state === 'KNEE';
        const dir = p.facingRight ? 1 : -1;
        const reach = flying ? 2.5 : knee ? 1.8 : 2.1;   // the dive leads with the blade; the knee is body to body
        const reachZ = flying ? 1.25 : knee ? 1.0 : 1.1;
        const dmg = Math.round((flying ? 15 : knee ? 11 : 7) * p.power);
        const inPath = (pos) => {
            const dx = (pos.x - p.pos.x) * dir;
            return dx > -0.5 && dx < reach && Math.abs(pos.z - p.pos.z) <= reachZ;
        };
        let landed = false;
        for (const e of this.enemies) {
            if (this.kickHit.has(e) || !e.isHittable() || !inPath(e.pos)) continue;
            this.kickHit.add(e);
            if (flying) {
                // The diving thrust floors anything short of a boss, and keeps going.
                if (!e.isBoss) e.consecutiveLightHits = 99;
                if (this.strikeEnemy(e, dmg, dir, true, 0xffc060)) landed = true;
            } else if (e.state === 'GUARD') {
                // A kick or a knee is the answer to a raised guard.
                e.state = 'HIT';
                e.stateTimer = 0.8;
                e.vel.x = dir * (knee ? 1.6 : 5);
                e.playAnim('Hit', false, 1.1, 0.05);
                this.vfx.spawnHitBurst(e.pos.clone().add(v3(0, 1.1, 0.25)), 0xfff0b0, true);
                this.pop(e.pos, 'Guard broken', 'note', e.barHeight);
                this.addValor(4);
                this.director.onEnemyHit(e, false);
                landed = true;
            } else if (this.strikeEnemy(e, dmg, dir, false, 0xffe07a)) {
                if (e.state === 'HIT' && knee) {
                    // Winded: doubled over where it stands, still there for the next blow.
                    e.vel.x = dir * 1.2;
                    e.stateTimer = 0.62;
                } else if (e.state === 'HIT') {
                    e.vel.x = dir * 8.5; // shoved clear
                }
                landed = true;
            }
        }
        for (const dog of this.wildDogs) {
            if (this.kickHit.has(dog) || !dog.isHittable() || !inPath(dog.pos)) continue;
            this.kickHit.add(dog);
            this.strikeDog(dog, dmg, dir, flying);
            landed = true;
        }
        if (this.strikeRunner(reach, reachZ, false)) landed = true;
        this.cavalry.strike(reach, reachZ, false, false, dmg);
        if (!this.kickHit.size && this.strikeWagon(reach, reachZ, false, flying)) landed = true;
        if (landed) {
            this.sound.at(this.panAt(p.pos.x + dir * 1.2)).playHit(flying);
            this.hitStopTimer = flying ? 0.055 : knee ? 0.045 : 0.03;
            this.addCameraShake(flying ? 0.2 : knee ? 0.14 : 0.1, flying ? 0.2 : knee ? 0.12 : 0.08);
        }
    }

    /**
     * The backhand cut. Wide across the lanes, and it does not stop at the front: the blade
     * comes on round, a beat later, to whoever is close behind the hero.
     */
    checkPlayerBackhandHits() {
        const p = this.player;
        const sides = p.backhandSides();
        if (!sides) return;
        const dir = p.facingRight ? 1 : -1;
        if (!p.slashSpawned) {
            p.slashSpawned = true;
            this.vfx.spawnSlashArc(p.pos, p.facingRight, 'backhand', new THREE.Color(this.hero.accentColor).getHex());
        }
        const front = 2.7;
        const rear = 2.5;       // measured from a hero who has stepped forward into the cut
        const reachZ = 1.75;
        const dmg = Math.round(10 * p.power);
        const inCut = (pos, pad = 0) => {
            if (Math.abs(pos.z - p.pos.z) > reachZ + pad) return false;
            const ahead = (pos.x - p.pos.x) * dir;
            return ahead >= 0 ? (sides & 1) !== 0 && ahead < front + pad : (sides & 2) !== 0 && ahead > -(rear + pad);
        };
        let landed = false;
        for (const e of this.enemies) {
            if (this.kickHit.has(e) || !e.isHittable() || !inCut(e.pos)) continue;
            this.kickHit.add(e);
            if (this.strikeEnemy(e, dmg, e.pos.x >= p.pos.x ? 1 : -1, false, 0xffe07a)) landed = true;
        }
        for (const dog of this.wildDogs) {
            if (this.kickHit.has(dog) || !dog.isHittable() || !inCut(dog.pos, 0.25)) continue;
            this.kickHit.add(dog);
            this.strikeDog(dog, dmg, dog.pos.x >= p.pos.x ? 1 : -1, false);
            landed = true;
        }
        this.cavalry.strike(front, reachZ, sides === 3, false, dmg);
        if (sides & 1) {
            if (!this.kickHit.size && this.strikeWagon(front, reachZ, false, false)) landed = true;
            if (this.strikeRunner(front, reachZ, false)) landed = true;
        }
        if (landed) {
            this.sound.at(this.panAt(p.pos.x)).playHit(false);
            this.hitStopTimer = 0.035;
            this.addCameraShake(0.1, 0.08);
            this.voice.trigger(this.hero, 'hit', { combo: this.comboCount, enemiesLeft: this.enemies.length });
        }
    }

    checkPlayerAttackHits() {
        const p = this.player;
        if (!p.isInActiveAttackWindow()) return;
        const hero = this.hero;
        const accent = new THREE.Color(hero.accentColor).getHex();
        const power = p.power;

        if (p.state === 'WHIRLWIND') {
            const rev = p.whirlwindRevPending;
            p.whirlwindRevPending = -1;
            this.attackSerial++;
            const final = rev === 2;
            const dmg = Math.round((final ? 14 : 8) * power);

            // The archer's blast: shafts fly out all round her with every turn. These cost her nothing,
            // bow in hand or put away; only an empty quiver leaves the turn to the sword alone.
            if (p.isArcherHero && p.arrows > 0) {
                this.sound.playArrowRelease();
                for (const [ax, az] of [[1, 0], [-1, 0], [0.85, 0.52], [-0.85, -0.52]]) {
                    this.vfx.spawnHeroArrow(p.pos, ax, az, { damage: final ? 12 : 9, heavy: final });
                }
            } else {
                this.sound.playSlash(true);
            }
            this.vfx.spawnSlashArc(p.pos, p.facingRight, 'spin', final ? 0xffe066 : accent);
            if (rev === 0) this.voice.trigger(hero, 'whirlwind', { combo: this.comboCount, enemiesLeft: this.enemies.length, priority: true });

            const radius = 3.55;
            let landed = false;
            for (const e of this.enemies) {
                if (!e.isHittable()) continue;
                const dx = e.pos.x - p.pos.x;
                if (Math.hypot(dx, e.pos.z - p.pos.z) > radius) continue;
                if (this.strikeEnemy(e, dmg, dx >= 0 ? 1 : -1, final, final ? 0xff7b18 : 0xffe07a)) landed = true;
            }
            for (const dog of this.wildDogs) {
                if (!dog.isHittable()) continue;
                const dx = dog.pos.x - p.pos.x;
                if (Math.hypot(dx, dog.pos.z - p.pos.z) > radius) continue;
                this.strikeDog(dog, dmg, dx >= 0 ? 1 : -1, final);
                landed = true;
            }
            this.cavalry.strike(radius - 0.5, radius - 0.9, true, false, dmg);
            // Three turns of the blade, but one blow at a lock, and only if it meets nobody on the way round.
            if (final && !landed && this.strikeWagon(radius - 0.5, radius - 0.9, true, true)) landed = true;
            if (this.strikeRunner(radius - 0.4, radius - 0.9, true)) landed = true;
            if (landed) {
                this.sound.playHit(final);
                this.hitStopTimer = final ? 0.065 : 0.025;
                this.addCameraShake(final ? 0.28 : 0.12, final ? 0.26 : 0.10);
            }
            return;
        }

        if (!p.slashSpawned) {
            p.slashSpawned = true;
            if (p.isArcherHero && !p.archerMeleeMode) {
                // At range the archer looses arrows; the arrows do the damage.
                p.attackHitApplied = true;
                // The sweep's pair of shafts is free, like the whirlwind's volleys; every other shot takes an arrow.
                if (p.state === 'SPIN' ? p.arrows <= 0 : !this.spendHeroArrow(p)) return;
                this.sound.playArrowRelease();
                const dirX = p.facingRight ? 1 : -1;
                const origin = p.getArrowLaunchPoint();
                const arrow = (dx, dz, damage, heavy, vy) => this.vfx.spawnHeroArrow(origin, dx, dz, { damage: Math.round(damage * power), heavy, vy, exactOrigin: true, jumped: !p.onGround });
                if (p.state === 'SPIN') {
                    arrow(1, 0, 10, true);
                    arrow(-1, 0, 10, true);
                    this.vfx.spawnSlashArc(p.pos, p.facingRight, 'spin', 0x38ff9c);
                } else if (!p.onGround) {
                    const bird = this.skyBirds.find((b) => b.alive && Math.abs(b.pos.x - p.pos.x) < 11);
                    // From a jump a rider is in her sights, or the man on a wagon's bench.
                    const seat = bird ? null : this.cavalry.arrowMark(origin, dirX, 20.5) || (this.caravan ? this.caravan.driverMark() : null);
                    const ahead = seat ? (seat.x - origin.x) * dirX : 0;
                    if (ahead > 0.6 && ahead < 12) {
                        const across = (seat.z - origin.z) / ahead;
                        arrow(dirX, across, 11, true, ((seat.y - origin.y) * 20.5) / (ahead * Math.hypot(1, across)));
                    } else arrow(dirX, 0, 11, true, bird ? Math.max(0.5, (bird.pos.y - origin.y) * 2.2) : 0.4);
                } else {
                    const finisher = p.state === 'ATTACK_3' && !p.comboQueued;
                    arrow(dirX, 0, finisher ? 12 : p.state === 'ATTACK_2' ? 9 : 8, finisher);
                    if (finisher) {
                        arrow(dirX, 0.24, 9, false);
                        arrow(dirX, -0.24, 9, false);
                    }
                }
                return;
            }
            const type = p.state === 'SPIN' ? 'spin' : p.state === 'ATTACK_3' ? 'attack3' : p.state === 'ATTACK_2' ? 'attack2' : 'attack1';
            const col = p.state === 'SPIN' || p.state === 'ATTACK_3' ? accent : 0xcfe9ff;
            this.vfx.spawnSlashArc(p.pos, p.facingRight, type, col);
        }

        const spin = p.state === 'SPIN';
        const air = !p.onGround;
        // While a whirlwind is queued the finisher only staggers, so all three spins connect.
        const heavy = (p.state === 'ATTACK_3' && !p.comboQueued) || spin || air;
        const reachX = spin ? 2.95 : p.state === 'ATTACK_3' ? 2.75 : 2.45;
        const reachZ = spin ? 2.15 : 1.30;
        const base = spin ? 12 : air ? 11 : p.state === 'ATTACK_3' ? 13 : p.state === 'ATTACK_2' ? 9 : 8;
        const dmg = Math.round(base * power);

        let landed = false;
        for (const e of this.enemies) {
            if (!e.isHittable()) continue;
            const dx = e.pos.x - p.pos.x;
            const dz = Math.abs(e.pos.z - p.pos.z);
            const inFront = spin || (p.facingRight ? dx > -0.65 && dx < reachX : dx < 0.65 && dx > -reachX);
            if (!inFront || Math.abs(dx) > reachX || dz > reachZ) continue;
            if (this.strikeEnemy(e, dmg, dx >= 0 ? 1 : -1, heavy, heavy ? 0xff9430 : 0xffe07a)) landed = true;
        }
        for (const dog of this.wildDogs) {
            if (!dog.isHittable()) continue;
            const dx = dog.pos.x - p.pos.x;
            const dz = Math.abs(dog.pos.z - p.pos.z);
            const r = reachX + 0.25;
            const inFront = spin || (p.facingRight ? dx > -0.75 && dx < r : dx < 0.75 && dx > -r);
            if (!inFront || Math.abs(dx) > r || dz > reachZ + 0.25) continue;
            this.strikeDog(dog, dmg, dx >= 0 ? 1 : -1, heavy);
            landed = true;
        }
        if (air && p.airY >= 0.72) {
            for (const b of this.skyBirds) {
                if (!b.alive) continue;
                if (Math.abs(b.pos.x - p.pos.x) > 2.95 || Math.abs(b.pos.z - p.pos.z) > 1.65) continue;
                if (b.takeHit(dmg)) {
                    landed = true;
                    this.vfx.spawnHitBurst(b.pos, 0xffaa30, true);
                    this.pop(b.pos, `-${dmg}`, 'heavy', 0.6);
                    this.score += 100;
                    if (!b.alive) this.onSkyBirdKilled(b);
                }
            }
        }
        if (air && p.airY >= 0.5 && this.caravan && this.caravan.strikeDriver(p)) landed = true;
        if (this.cavalry.strike(reachX, reachZ, spin, air, dmg)) landed = true;
        // A blow that finds a body goes no further: only a clear swing reaches the lock.
        if (!landed && this.strikeWagon(reachX, reachZ, spin, heavy)) landed = true;
        if (this.strikeRunner(reachX, reachZ, spin)) landed = true;

        if (landed) {
            p.attackHitApplied = true;
            this.sound.at(this.panAt(p.pos.x + (p.facingRight ? 1.5 : -1.5))).playHit(heavy);
            this.hitStopTimer = heavy ? 0.060 : 0.032;
            this.addCameraShake(heavy ? 0.20 : 0.09, heavy ? 0.18 : 0.07);
            this.voice.trigger(hero, 'hit', { combo: this.comboCount, enemiesLeft: this.enemies.length });
        }
    }

    // =====================================================================
    // Damage to the player
    // =====================================================================
    applyDamageToPlayer(dmg, knockDir, heavy, unblockable = false, attacker = null) {
        const p = this.player;
        if (!p || !p.isHittable()) return false;
        dmg = Math.max(1, Math.round(dmg));

        if (!unblockable && p.canBlockFromDirection(knockDir)) {
            if (p.isParryWindow()) {
                // Parry: no damage, the attacker reels, and it feeds the Valor meter.
                this.parries++;
                p.onShieldBlocked(knockDir * 0.3);
                this.sound.playShieldBlock();
                this.vfx.spawnBlockSparks(p.pos, p.facingRight);
                this.vfx.spawnShockwave(p.pos, 1.9, 0xfff0b0, 0.3);
                this.pop(p.pos, 'Parry', 'valor', 2.4);
                this.addValor(10);
                this.score += 60;
                this.hitStopTimer = 0.09;
                this.addCameraShake(0.14, 0.12);
                if (attacker && attacker.isAlive && attacker.isAlive() && !attacker.superArmor) {
                    attacker.takeHit(0, -knockDir, false);
                    if (attacker.state === 'HIT') attacker.stateTimer = 0.95;
                    this.director.onEnemyHit(attacker, false);
                }
                return false;
            }
            if (heavy) {
                // A heavy blow smashes through a held guard: no damage, but the hero is left open.
                p.setBlocking(false);
                p.state = 'HIT';
                p.stateTimer = 0.55;
                p.vel.x = knockDir * 5.0;
                p.invulnTimer = Math.max(p.invulnTimer, 0.2);
                p.playAnim('BlockHit', false, 0.9, 0.05);
                this.sound.playShieldBlock();
                this.sound.playHit(true);
                this.vfx.spawnBlockSparks(p.pos, p.facingRight);
                this.pop(p.pos, 'Guard broken', 'hurt', 2.4);
                this.addCameraShake(0.22, 0.2);
                this.hitStopTimer = 0.05;
                return false;
            }
            p.onShieldBlocked(knockDir);
            this.sound.playShieldBlock();
            this.vfx.spawnBlockSparks(p.pos, p.facingRight);
            this.addValor(3);
            this.voice.trigger(this.hero, 'block', {});
            this.addCameraShake(0.12, 0.09);
            this.hitStopTimer = 0.04;
            return false;
        }

        // Behind a shield held the wrong way, or bent over the lock of a wagon, he is not braced for it.
        const atLock = Boolean(this.caravan && this.caravan.worked);
        const backstab = !unblockable && (p.isBlocking || atLock);
        if (!p.takeHit(dmg, knockDir, heavy || backstab)) return false;
        if (atLock && backstab) this.hintOnce('atLock', 'Any blow floors you while you strike the lock. Turn and meet them first.', 5);
        this.damageTaken += dmg;
        this.comboCount = 0;
        this.director.onPlayerHurt();
        this.sound.at(this.panAt(p.pos.x)).playHit(heavy || backstab);
        this.vfx.spawnHitBurst(p.pos.clone().add(v3(0, 1.35, 0.2)), 0xff4228, heavy || backstab);
        this.pop(p.pos, `-${dmg}`, 'hurt', 2.3);
        // A boss gloats when the hero falls, or is nearly spent.
        if (this.bossEnemy) {
            if (!p.isAlive()) this.bossSay('gloat', true);
            else if (p.hp <= p.maxHp * 0.3 && this.bossGloatTimer <= 0 && this.bossSay('gloat')) this.bossGloatTimer = 20;
        }
        this.voice.trigger(this.hero, 'hurt', {});
        this.addCameraShake(0.22, heavy ? 0.24 : 0.16);
        this.pipeline.addDamagePulse(heavy ? 0.9 : 0.55);
        this.hitStopTimer = 0.045;
        return true;
    }

    checkEnemyAttackHit(e) {
        const p = this.player;
        if (!p || !p.isHittable() || !e.isInActiveAttackWindow()) return;
        if (!e.slashSpawned) {
            e.slashSpawned = true;
            // A whip, a ball on a chain or a boss's blade draws its own line through the air.
            if (!(e.swordRig && (e.swordRig.lash || e.swordRig.trail))) this.vfx.spawnSlashArc(e.pos, e.facingRight, 'foe', e.pendingHeavy ? 0xff3a1c : 0xff7a50);
            const heard = this.sound.at(this.panAt(e.pos.x));
            if (e.stance) heard.playWhip();
            else heard.playSlash(e.pendingHeavy);
        }
        const dx = p.pos.x - e.pos.x;
        const dz = Math.abs(p.pos.z - e.pos.z);
        const big = e.isBoss || e.role === 'mini_boss';
        const reach = e.meleeReach || (big ? 2.55 : 2.15);
        const inFront = e.facingRight ? dx > -0.4 && dx < reach : dx < 0.4 && dx > -reach;
        if (!inFront || dz >= 1.1 || p.airY >= 1.15) return;

        e.attackHitApplied = true;
        const heavy = e.pendingHeavy || e.charging || e.state === 'ATTACK_3';
        const dmg = e.damage * (heavy ? 1.3 : 1) * (e.enraged ? 1.15 : 1);
        this.applyDamageToPlayer(dmg, dx >= 0 ? 1 : -1, heavy, false, e);
    }

    resolveSlam(e) {
        const p = this.player;
        const radius = e.isBoss ? 3.9 : 3.3;
        this.vfx.spawnShockwave(e.pos, radius, 0xff7a30, 0.45);
        this.vfx.spawnHitBurst(e.pos.clone().setY(0.4), 0xffb060, true);
        this.sound.at(this.panAt(e.pos.x)).playMeteorImpact();
        this.addCameraShake(0.35, 0.34);
        if (!p || !p.isHittable() || p.airY > 0.55) return;
        const dx = p.pos.x - e.pos.x;
        const dz = (p.pos.z - e.pos.z) * 1.3;
        if (Math.hypot(dx, dz) <= radius) {
            this.applyDamageToPlayer(e.damage * 1.45, dx >= 0 ? 1 : -1, true, true, e);
        }
    }

    // ---- Callbacks from the combat director ---------------------------------
    onEnemyAttackTell(e, heavy) {
        if (heavy) {
            this.pop(e.pos, '!', 'heavy', e.barHeight + 0.2);
            this.sound.playUi(250);
        }
    }

    onEnemySlamTell(e, windup) {
        this.vfx.spawnGroundTell(e.pos, e.isBoss ? 3.9 : 3.3, windup, 0xff5a20);
        this.sound.playUi(170);
    }

    onBossMagic(e, bm, p) {
        const { min, max } = this.fightArena();
        const cx = clamp(p.pos.x + p.vel.x * 0.35, min + 1.5, max - 1.5);
        const cz = clamp(p.pos.z, ROAD_MIN_Z + 0.6, ROAD_MAX_Z - 0.6);
        this.vfx.spawnBossMagicZone(v3(cx, 0, cz), {
            radius: bm.radius,
            colorHex: bm.colorHex,
            coreHex: bm.coreHex,
            telegraphSec: 1.25,
            meteorCount: bm.meteorCount,
            damage: Math.round(bm.damage * this.difficulty.enemyDamage),
            owner: e,
        });
        this.hud.banner(bm.name, { style: 'small danger', dur: 1.4 });
        this.hintOnce('circle', 'Get out of the circle. It drains your life into the boss.', 5);
        this.hud.setBossCast(bm.name, 2.6);
        this.sound.playBossMagicCast();
        this.addCameraShake(0.3, 0.16);
    }

    onBossPhase(e, phase) {
        const p = this.player;
        this.vfx.spawnShockwave(e.pos, 4.6, phase === 3 ? 0xff3a1c : 0xffa040, 0.6);
        this.sound.playBossMagicCast();
        this.pipeline.addFlash(0.3);
        this.addCameraShake(0.5, 0.3);
        this.hud.banner(phase === 3 ? `${e.name} is enraged` : `${e.name} presses the attack`, { style: 'small danger', dur: 1.8 });
        this.bossSay(phase === 3 ? 'enrage' : 'taunt', true, e);
        this.bossMoves.onPhase(e, phase);
        // The roar throws the hero back so the next phase starts at arm's length.
        if (p && p.isAlive()) {
            const dx = p.pos.x - e.pos.x;
            if (Math.hypot(dx, p.pos.z - e.pos.z) < 4.2) {
                p.setBlocking(false);
                p.vel.x = (dx >= 0 ? 1 : -1) * 9;
            }
        }
    }

    // =====================================================================
    // Kills, drops, pickups
    // =====================================================================
    // Health comes only from the scavenger (strikeRunner). The fallen leave nothing to heal with: fire-birds
    // and bosses drop flasks of the champion's own power and that is all.
    onEnemyKilled(e) {
        const major = e.isBoss || e.role === 'mini_boss';
        this.kills++;
        this.score += e.isBoss ? 1500 : major ? 600 : 250;
        this.director.releaseTokens(e);
        if (e.shatters) {
            // The barrow dead do not fall: they come apart, thrown the way the blow went.
            const dir = Math.sign(e.vel.x) || (e.pos.x >= this.player.pos.x ? 1 : -1);
            this.graveFx.shatter(e, dir, e.tint);
            e.root.visible = false;
            e.stateTimer = Math.min(e.stateTimer, 0.05);
            this.vfx.spawnHitBurst(e.pos.clone().add(v3(0, 1.15, 0.2)), 0xe8e2cc, true);
            this.sound.at(this.panAt(e.pos.x)).playBoneShatter();
        } else {
            this.sound.at(this.panAt(e.pos.x)).playDeath();
        }
        if (e.isBoss) {
            this.dropBossSpoils(e);
            if (!this.bossFoes.some((f) => f !== e && f.isAlive())) this.bossMoves.rout();
            if (e === this.bossEnemy) this.bossEnemy = this.bossFoes.find((f) => f !== e && f.isAlive()) || e;
            // A dead boss has nothing more to say; the hero gets the last word.
            if (this.bossEnemy === e) this.voice.stopBoss();
        }
        this.voice.trigger(this.hero, 'kill', { combo: this.comboCount, enemiesLeft: Math.max(0, this.enemies.length - 1), priority: major });
        if (e === this.bossEnemy || e.isBoss) {
            this.slowMoTimer = 1.1;
            this.pipeline.addFlash(0.45);
            this.addCameraShake(0.6, 0.3);
        }
    }

    onWildDogKilled(dog) {
        this.kills++;
        this.score += dog.isHellhound ? 260 : 180;
        this.sound.playDogDeath();
    }

    onSkyBirdKilled(bird) {
        this.kills++;
        this.score += 400;
        this.sound.playBirdScreech();
        this.vfx.spawnHitBurst(bird.pos, 0xffe066, true);
        this.vfx.spawnPickup('valor', v3(bird.pos.x, 0, bird.pos.z));
        this.voice.trigger(this.hero, 'bird_kill', { priority: true });
    }

    onPickup(type, pos) {
        const p = this.player;
        this.sound.playPickup();
        this.score += 150;
        if (type === 'valor') {
            this.addValor(50);
            this.pop(pos, `+${HERO_POWER_NAME}`, 'valor', 1.4);
            return;
        }
        if (type === 'life_pill') {
            p.lives++;
            this.syncLives();
            this.vfx.spawnHitBurst(p.pos.clone().add(v3(0, 1.25, 0.2)), 0xffe08a, true);
            this.vfx.spawnShockwave(p.pos, 2.6, 0xffe2a0, 0.5);
            this.hud.banner('Extra life', { style: 'small', dur: 1.8 });
            return;
        }
        const heal = Math.round(p.maxHp * (type === 'food' ? 0.3 : 0.2));
        p.hp = Math.min(p.maxHp, p.hp + heal);
        this.vfx.spawnHitBurst(p.pos.clone().add(v3(0, 1.25, 0.2)), 0x52ff96, false);
        this.pop(pos, `+${heal}`, 'heal', 1.4);
    }

    onHeroProjectileHit(kind, target, dmg, knockDir, heavy) {
        if (kind === 'bird') {
            if (target.takeHit(dmg)) {
                this.sound.playHit(true);
                this.pop(target.pos, `-${dmg}`, 'heavy', 0.6);
                this.score += 120;
                if (!target.alive) this.onSkyBirdKilled(target);
            }
        } else if (kind === 'dog') {
            this.sound.playHit(heavy);
            this.strikeDog(target, dmg, knockDir, heavy);
        } else {
            this.attackSerial++;
            if (this.strikeEnemy(target, dmg, knockDir, heavy, heavy ? 0xff9430 : 0xffe07a)) {
                this.sound.playHit(heavy);
                this.voice.trigger(this.hero, 'hit', { combo: this.comboCount, enemiesLeft: this.enemies.length });
            }
        }
    }

    checkSpikeTraps() {
        const traps = this.world.spikeTraps;
        if (!traps || !traps.length) return;
        const now = performance.now();
        const p = this.player;
        for (const trap of traps) {
            if (trap.state !== 'UP') continue;
            const over = (ent) => Math.abs(ent.pos.x - trap.x) < trap.halfW && Math.abs(ent.pos.z - trap.z) < trap.halfD;
            if (p && p.isHittable() && p.pos.y < 0.58 && over(p) && now - (trap.hitCooldowns.get(p) || 0) > 950) {
                trap.hitCooldowns.set(p, now);
                this.applyDamageToPlayer(10, p.pos.x >= trap.x ? 1 : -1, true, true);
            }
            for (const e of this.enemies) {
                if (!e.isHittable() || e.pos.y > 0.55 || !over(e)) continue;
                if (now - (trap.hitCooldowns.get(e) || 0) < 1100) continue;
                trap.hitCooldowns.set(e, now);
                if (e.takeHit(10, e.pos.x >= trap.x ? 1 : -1, false)) {
                    this.vfx.spawnHitBurst(v3(e.pos.x, 0.7, e.pos.z), 0xff4228, false);
                    this.pop(e.pos, '-10', 'hit', e.barHeight);
                    if (e.state === 'DEAD') this.onEnemyKilled(e);
                }
            }
        }
    }

    resolveBodySeparation(foeMinX, foeMaxX, heroMinX, heroMaxX) {
        const all = [];
        if (this.player && this.player.isSolid()) all.push(this.player);
        for (const e of this.enemies) if (e.isSolid()) all.push(e);
        for (let i = 0; i < all.length; i++) {
            for (let j = i + 1; j < all.length; j++) {
                const a = all[i];
                const b = all[j];
                if (Math.abs(a.pos.y - b.pos.y) > 1.3) continue;
                const dx = b.pos.x - a.pos.x;
                const dz = (b.pos.z - a.pos.z) * 1.45;
                const dist = Math.hypot(dx, dz);
                const minDist = a.bodyRadius + b.bodyRadius;
                if (dist >= minDist) continue;
                const overlap = (minDist - dist) * 0.52;
                const nx = dist > 0.001 ? dx / dist : (i % 2 === 0 ? 1 : -1);
                const nz = dist > 0.001 ? dz / dist : 0;
                // Dashing heroes slip past bodies instead of being shoved.
                if (a === this.player && a.state === 'DIVE') continue;
                const aw = a === this.player && a.state === 'DASH' ? 0 : 1;
                a.pos.x = clamp(a.pos.x - nx * overlap * aw, a === this.player ? heroMinX : foeMinX, a === this.player ? heroMaxX : foeMaxX);
                b.pos.x = clamp(b.pos.x + nx * overlap, foeMinX, foeMaxX);
                a.pos.z = clamp(a.pos.z - nz * overlap * 0.65 * aw, ROAD_MIN_Z, ROAD_MAX_Z);
                b.pos.z = clamp(b.pos.z + nz * overlap * 0.65, ROAD_MIN_Z, ROAD_MAX_Z);
                a.root.position.copy(a.pos);
                b.root.position.copy(b.pos);
            }
        }
    }

    addCameraShake(duration, magnitude) {
        if (!this.settings.shake) return;
        this.shakeTimer = Math.max(this.shakeTimer, duration);
        this.shakeMag = Math.max(this.shakeMag, magnitude);
    }

    // =====================================================================
    // Frame
    // =====================================================================
    loop() {
        if (this.touch) this.touch.update();
        const frameTime = this.clock.getDelta();
        let dt = Math.min(0.05, frameTime);
        if (this.paused) return;

        switch (this.mode) {
            case 'TITLE':
                this.updateTitle(dt);
                break;
            case 'PLAYING':
            case 'STAGE_CLEAR':
                if (this.slowMoTimer > 0) {
                    this.slowMoTimer -= dt;
                    dt *= 0.35;
                }
                this.updateGameplay(dt);
                if (this.prologue.active) this.prologue.lesson.update(dt);
                break;
            case 'FINALE':
                if (!this.finale.update(dt)) return;
                break;
            case 'PROLOGUE':
                if (!this.prologue.update(dt)) return;
                break;
            case 'DIALOG':
            case 'END':
                if (this.finale.active) {
                    // the last scene plays on behind the card
                    this.finale.update(dt);
                } else if (this.player) {
                    this.player.mixer.update(dt);
                    for (const car of this.caravans) car.update(dt, false);
                    this.updateCamera(dt);
                    this.world.update(dt, this.camX);
                }
                break;
            case 'CHAPTER':
                if (!this.chapterIsReady) return;
                this.updateCamera(dt);
                this.world.update(dt, this.camX);
                break;
            case 'INTERLUDE':
                if (!this.interlude.update(dt)) return;
                break;
            default:
                return;
        }

        this.lightPool.update(this.lightFocus);
        // Slow motion changes animation time, but never the cost of a frame.
        this.pipeline.render(this.scene, this.camera, dt, frameTime);
    }

    updateGameplay(dt) {
        const p = this.player;
        if (this.hitStopTimer > 0) {
            this.hitStopTimer -= dt;
            this.updateCamera(dt);
            return;
        }
        if (this.magicFreezeTimer > 0) this.magicFreezeTimer -= dt;
        if (this.comboDecayTimer > 0) {
            this.comboDecayTimer -= dt;
            if (this.comboDecayTimer <= 0) this.comboCount = 0;
        }

        const { min: minX, max: maxX } = this.arena();
        // The hero and the AI are held to the level part of the arena; see fightArena().
        const { min: heroMinX, max: heroMaxX } = this.fightArena();
        // How far off screen an enemy may stand. On broken ground the limit never sits in a
        // ravine, or it would drag whoever is waiting behind it over the edge.
        const terrain = this.world.terrain;
        const off = this.outOfSight() + 1.6;
        const farLeft = Math.min(minX - 4, this.camX - off);
        const farRight = Math.max(maxX + 5, this.camX + off);
        const foeMinX = terrain ? terrain.safeX(farLeft, -1) : farLeft;
        const foeMaxX = terrain ? terrain.safeX(farRight, 1) : farRight;
        const playing = this.mode === 'PLAYING';

        if (playing) {
            this.stageTime += dt;
            this.campaignTime += dt;
            this.updatePlayerMovement();
            p.update(dt, heroMinX, heroMaxX);
            this.trackFooting(p);
            this.trackPlayerState();
            this.checkPlayerAttackHits();
            this.checkPlayerKickHits();
            this.checkPlayerBackhandHits();
            this.updateRunner(dt);
            this.updateBossTalk(dt);
            this.updateBossRituals(dt);
        } else {
            p.vel.set(0, 0, 0);
            p.update(dt, this.stageMinX, this.stageMaxX);
            this.stageClearTimer -= dt;
            if (this.stageClearTimer <= 0) {
                this.advanceToNextStage();
                return;
            }
        }

        // Enemies
        const aiActive = playing && p.isAlive();
        if (aiActive) {
            this.director.update(dt, heroMinX, heroMaxX);
        }
        for (let i = this.enemies.length - 1; i >= 0; i--) {
            const e = this.enemies[i];
            if (!aiActive && e.isActiveCombatant() && !e.isBusy()) {
                e.vel.x = 0;
                e.vel.z = 0;
                if (e.currentAnimName !== 'Idle') e.playAnim('Idle', true, 1.0, 0.15);
            }
            if (e.role === 'archer') {
                if (!e.enteredArena && e.pos.x >= minX + 0.8 && e.pos.x <= maxX - 0.8) e.enteredArena = true;
                e.update(dt, e.enteredArena ? Math.max(minX + 0.8, heroMinX) : foeMinX, e.enteredArena ? Math.min(maxX - 0.8, heroMaxX) : foeMaxX);
            } else {
                e.update(dt, foeMinX, foeMaxX);
            }
            if (e.pendingRiseFx) {
                // 1: the ground breaks open; 2: the body is half out and shakes the soil off.
                const breaking = e.pendingRiseFx === 1;
                e.pendingRiseFx = 0;
                this.graveFx.spawnDirtBurst(e.pos.x, e.pos.z, breaking ? 1.25 : 0.6);
                if (breaking) {
                    this.graveFx.spawnScar(e.pos.x, e.pos.z);
                    this.sound.at(this.panAt(e.pos.x)).playGraveRise();
                    this.addCameraShake(0.16, 0.1);
                }
            }
            if (this.magicFreezeTimer <= 0 && playing) {
                if (e.pendingArrowFire) {
                    e.pendingArrowFire = false;
                    this.sound.playArrowRelease();
                    this.vfx.spawnFlamingArrow(e.getArrowLaunchPoint(), e.facingRight ? 1 : -1, e.damage, e.eliteArrows);
                }
                if (e.pendingSlam) {
                    e.pendingSlam = false;
                    this.resolveSlam(e);
                }
                this.checkEnemyAttackHit(e);
            }
            if (e.pos.y < FALL_DEATH_Y && !e.removed) this.onEnemyFell(e);
            if (e.removed) {
                this.playGroup.remove(e.root);
                this.director.releaseTokens(e);
                this.enemies.splice(i, 1);
            }
        }

        this.bossMoves.update(dt);

        // Sky birds
        for (let i = this.skyBirds.length - 1; i >= 0; i--) {
            const b = this.skyBirds[i];
            if ((playing && this.magicFreezeTimer <= 0) || !b.alive) {
                b.update(dt, p, this.camX, this.view.edge(this.heroSpot()) - 1);
                if (b.pendingDrop) {
                    b.pendingDrop = false;
                    this.sound.playBirdScreech();
                    this.vfx.spawnFallingFireball(b.pos, Math.round(MELEE_DAMAGE * this.difficulty.enemyDamage));
                }
            }
            if (b.removed) {
                this.playGroup.remove(b.root);
                this.skyBirds.splice(i, 1);
            }
        }

        // Hounds
        for (let i = this.wildDogs.length - 1; i >= 0; i--) {
            const dog = this.wildDogs[i];
            if (playing && this.magicFreezeTimer <= 0) {
                dog.update(dt, p, minX, maxX, (d, dmg, dirX) => {
                    if (p.canBlockFromDirection(dirX)) {
                        p.onShieldBlocked(dirX);
                        this.sound.playShieldBlock();
                        this.vfx.spawnBlockSparks(p.pos, p.facingRight);
                        d.deflectByShield(-dirX);
                        this.addValor(3);
                        this.addCameraShake(0.11, 0.09);
                    } else {
                        this.applyDamageToPlayer(dmg * this.difficulty.enemyDamage, dirX, false);
                    }
                });
                if (dog.pendingBark) {
                    dog.pendingBark = false;
                    this.sound.playDogBark();
                }
            } else if (!dog.alive || dog.state === 'FLEE') {
                dog.update(dt, p, minX, maxX, null);
            }
            if (dog.removed) {
                this.playGroup.remove(dog.root);
                this.wildDogs.splice(i, 1);
            }
        }

        if (playing) this.checkSpikeTraps();
        this.updateArtStrikes(dt);
        if (this.fallenHeroes.length) this.updateFallenHeroes(dt);
        this.resolveBodySeparation(foeMinX, foeMaxX, heroMinX, heroMaxX);
        for (const car of this.caravans) car.update(dt, playing);
        this.cavalry.update(dt, playing);
        this.grapple.update(dt);

        this.graveFx.update(dt);
        this.vfx.update(
            dt,
            p,
            (type, pos) => this.onPickup(type, pos),
            (dmg, knockDir, heavy = true, unblockable = false, drainTo = null) => {
                const before = p.hp;
                const hurt = this.applyDamageToPlayer(dmg, knockDir, heavy, unblockable);
                if (hurt && drainTo) this.feedBoss(drainTo, before - Math.max(0, p.hp));
                return hurt;
            },
            () => {
                this.sound.playMeteorImpact();
                this.addCameraShake(0.14, 0.13);
            }
        );
        this.vfx.updateHeroProjectiles(dt, this.enemies, this.wildDogs, this.skyBirds, (kind, target, dmg, knockDir, heavy) => {
            this.onHeroProjectileHit(kind, target, dmg, knockDir, heavy);
        });

        if (playing) {
            this.updateBossCircles(dt);
            this.updateWaves();
            this.updateSpoils(dt);
            if (this.mode !== 'PLAYING') {
                // The stage was just cleared; keep this frame's view consistent.
                this.updateCamera(dt);
                this.syncHud();
                return;
            }
            if (p.state === 'DEAD' && p.stateTimer <= 0.1) this.onPlayerDown();
            else if (p.pos.y < FALL_DEATH_Y) this.onPlayerFell();
        }

        this.updateCamera(dt);
        this.world.update(dt, this.camX, {
            onLightning: () => {
                this.sound.playThunder();
                this.pipeline.addFlash(0.35);
            },
            onSpikeErupt: () => this.sound.playSpikeErupt(),
        });
        this.syncHud();
    }

    /** A playable fighter for `hero`, at full health including what rescues have added. */
    async buildHeroFighter(hero) {
        const model = await loadCachedModel(hero.model);
        const f = new Fighter3D(model, this.retargeter, {
            name: hero.name,
            role: 'player',
            model: hero.model,
            scale: hero.scale,
            hp: hero.hp,
            power: hero.power,
            damage: MELEE_DAMAGE,
            speed: hero.speed,
            runSpeed: hero.runSpeed,
            gearPreset: hero.gearPreset,
            isArcherHero: Boolean(hero.isArcherHero),
            renderer: this.renderer,
        });
        f.maxHp += this.bonusMaxHp;
        f.hp = f.maxHp;
        f.onAttack = () => { if (this.mode === 'PLAYING') this.attacksUsed++; };
        f.terrain = this.world.terrain;
        // The archer's quiver is filled once a chapter; coming back in after a fall does not refill it.
        if (hero.arrowsPerStage) f.setArrows(this.quivers.has(hero.id) ? this.quivers.get(hero.id) : hero.arrowsPerStage);
        return f;
    }

    // ---- Changing champion ------------------------------------------------
    // A change is only ever queued. The next champion steps in when the current
    // one falls, and that costs a life like any other death, so it can never
    // be used to top up health in the middle of a fight.

    /** Queue `idx` to take over at the next death; the current hero, or null, cancels the queue. */
    queueHero(idx) {
        if (this.mode !== 'PLAYING' && this.mode !== 'DIALOG') return;
        const cancel = idx === null || idx === this.heroIdx;
        const token = ++this.queueSeq;
        if (this.queuedFighter) this.playGroup.remove(this.queuedFighter.root);
        this.queuedFighter = null;
        this.queuedHeroIdx = cancel ? null : idx;
        this.syncQueueUi();
        if (cancel) return;
        this.sound.playUi(620);
        // Built now, out of sight, so the handover itself is instant.
        this.buildHeroFighter(HEROES[idx]).then((f) => {
            if (token !== this.queueSeq) return;
            f.root.visible = false;
            this.playGroup.add(f.root);
            this.queuedFighter = f;
        });
    }

    /** Step the queue on to the next other champion, then back to nobody. */
    cycleQueuedHero() {
        let next = ((this.queuedHeroIdx === null ? this.heroIdx : this.queuedHeroIdx) + 1) % HEROES.length;
        if (next === this.heroIdx) next = null; // gone all the way round: back to nobody
        this.queueHero(next);
        const name = next === null ? null : HEROES[next].name;
        this.hud.objective(name ? `${name} takes over if ${this.hero.name} falls` : 'Champion change cancelled', 3);
    }

    syncQueueUi() {
        const lives = this.player ? this.player.lives : 0;
        this.hud.setQueuedHero(this.heroIdx, this.queuedHeroIdx, lives);
    }

    /** The fallen hero stays where they fell; the queued one drops in beside them. */
    handOverToQueuedHero() {
        const old = this.player;
        const f = this.queuedFighter;
        const idx = this.queuedHeroIdx;
        this.queuedFighter = null;
        this.queuedHeroIdx = null;
        this.queueSeq++;

        this.fallenHeroes.push({ fighter: old, timer: 4 });
        if (this.hero.arrowsPerStage) this.quivers.set(this.hero.id, old.arrows);
        this.heroIdx = idx;
        this.settings.hero = idx;
        this.saveSettings();
        // The saved game follows the new champion, but keeps its chapter-start totals.
        const saved = this.readSave();
        if (saved) {
            saved.hero = idx;
            try { localStorage.setItem(SAVE_KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ }
        }
        const hero = this.hero;

        f.lives = old.lives;
        f.setPosition(old.pos.x, Math.max(0, old.pos.y) + 3.2, old.pos.z);
        f.setFacingInstant(old.facingRight);
        f.onGround = false;
        f.vel.set(0, -2, 0);
        f.state = 'JUMP';
        f.invulnTimer = 2.4;
        f.playAnim('Jump', false, 1.2, 0);
        f.root.visible = true;
        this.player = f;
        this.prevPlayerState = 'JUMP';
        this.mouseMoveTarget = null;
        this.mouseAttackTarget = null;
        this.kickHit.clear();

        this.hud.setHero(hero);
        this.syncLives();
        this.hud.banner(hero.name, { kicker: 'Takes up the fight', style: 'small', dur: 1.8 });
        this.voice.trigger(hero, 'start', { priority: true });
    }

    updateFallenHeroes(dt) {
        for (let i = this.fallenHeroes.length - 1; i >= 0; i--) {
            const fh = this.fallenHeroes[i];
            fh.timer -= dt;
            fh.fighter.mixer.update(dt);
            // Sink out of sight over the last second rather than popping away.
            if (fh.timer < 1) fh.fighter.root.position.y = -(1 - fh.timer) * 1.2;
            if (fh.timer <= 0) {
                this.playGroup.remove(fh.fighter.root);
                this.fallenHeroes.splice(i, 1);
            }
        }
    }

    /** Remember the last firm, level-headed place the hero stood, to be put back on after a fall. */
    trackFooting(p) {
        const terrain = this.world.terrain;
        if (!terrain) return;
        if (p.onGround && p.isAlive() && !terrain.pitAt(p.pos.x, 0.9)) {
            this.lastSafe.x = p.pos.x;
            this.lastSafe.z = p.pos.z;
        }
        if (terrain.pits.length && !this.terrainHintShown && !this.waveActive && this.waveIdx > 0) {
            this.terrainHintShown = true;
            this.hud.objective('Broken ground ahead. Jump the ledges and the ravines: a fall is a death.', 6);
        }
    }

    /** The hero went into a ravine. It costs a life like any other death. */
    onPlayerFell() {
        const p = this.player;
        const terrain = this.world.terrain;
        this.sound.playFall();
        this.addCameraShake(0.3, 0.16);
        this.pipeline.addFlash(0.25);
        const x = terrain ? terrain.safeX(this.lastSafe.x, this.lastSafe.x <= p.pos.x ? -1 : 1) : this.lastSafe.x;
        p.setPosition(x, terrain ? terrain.surface(x, this.lastSafe.z) : 0, this.lastSafe.z);
        p.floorY = p.pos.y;
        p.vel.set(0, 0, 0);
        p.onGround = true;
        p.hp = 0;
        p.state = 'DEAD';
        p.stateTimer = 0;
        if (p.isBlocking) p.setBlocking(false);
        this.comboCount = 0;
        this.mouseMoveTarget = null;
        this.mouseAttackTarget = null;
        this.hud.banner('Lost to the dark', { kicker: p.lives > 0 ? 'The fall took a life' : '', style: 'small danger', dur: 1.6 });
        this.onPlayerDown();
    }

    /** An enemy went into a ravine: it is gone, and it counts. Champions climb back out. */
    onEnemyFell(e) {
        const terrain = this.world.terrain;
        if (!e.isAlive()) {
            e.removed = true;
            return;
        }
        this.sound.at(this.panAt(e.pos.x)).playFall();
        if ((e.isBoss || e.role === 'mini_boss') && terrain) {
            const x = terrain.safeX(e.pos.x, this.player.pos.x >= e.pos.x ? 1 : -1, 1.6);
            e.setPosition(x, terrain.surface(x, e.pos.z) + 3.4, e.pos.z);
            e.vel.set(0, 0, 0);
            e.onGround = false;
            e.takeHit(Math.round(e.maxHp * 0.12), 0, false);
            if (e.state === 'DEAD') this.onEnemyKilled(e);
            return;
        }
        e.hp = 0;
        e.state = 'DEAD';
        e.stateTimer = 0.05;
        e.root.visible = false;
        e.shatters = false;
        this.pop(v3(e.pos.x, 0, e.pos.z), 'FELL', 'valor', 1.4);
        this.addValor(6);
        this.onEnemyKilled(e);
        e.removed = true;
    }

    onPlayerDown() {
        let p = this.player;
        if (p.lives > 0) {
            this.vfx.dispelBossMagic();     // he does not rise into the fire that killed him
            p.lives--;
            this.revivesUsed++;
            const handover = this.queuedHeroIdx !== null && this.queuedFighter;
            if (handover) {
                this.handOverToQueuedHero();
                p = this.player;
                this.vfx.spawnShockwave(p.pos, 4.2, 0xffe2a0, 0.55);
                this.pipeline.addFlash(0.4);
                for (const e of this.enemies) {
                    if (!e.isHittable()) continue;
                    const dx = e.pos.x - p.pos.x;
                    if (Math.hypot(dx, e.pos.z - p.pos.z) < 4.2) e.takeHit(0, dx >= 0 ? 1 : -1, true);
                }
                return;
            }
            p.hp = p.maxHp;
            p.state = 'GET_UP';
            p.stateTimer = 0.9;
            p.invulnTimer = 2.2;
            p.playAnim('GetUp', false, 1.8, 0.1);
            this.vfx.spawnShockwave(p.pos, 4.2, 0xffe2a0, 0.55);
            this.pipeline.addFlash(0.4);
            // Rising throws back whoever was standing over the body.
            for (const e of this.enemies) {
                if (!e.isHittable()) continue;
                const dx = e.pos.x - p.pos.x;
                if (Math.hypot(dx, e.pos.z - p.pos.z) < 4.2) e.takeHit(0, dx >= 0 ? 1 : -1, true);
            }
            this.syncLives();
            this.hud.banner('Rise', { kicker: p.lives === 0 ? 'Last stand' : '', style: 'small', dur: 1.4 });
        } else {
            this.showEnd(false);
        }
    }

    /**
     * How far from the middle of the view somebody has to be to be out of sight, at the back of the lanes people
     * come in by, where the view is widest.
     */
    outOfSight(side = 1) {
        const back = { y: 0, z: -1.5 };
        return Math.max(10.6, (side > 0 ? this.view.sight(back) : this.view.half(back)) + 0.6);
    }

    /** Where somebody comes in from, on one side: out of sight, and not on top of a hero who stands at that edge. */
    entryX(side) {
        const { x } = this.player.pos;
        return this.camX + side * Math.max(this.outOfSight(side), side * (x - this.camX) + ENTRY_ROOM);
    }

    /** Where everybody fighting the hero stands, hounds included: the view has to show them as well as him. */
    foesInFight() {
        const { x } = this.player.pos;
        const on = clamp(this.player.vel.x, -9, 9) * RUN_ON;
        const list = this.inFight;
        list.length = 0;
        const add = (pos, reach) => {
            const off = pos.x - x;
            if (Math.abs(off) < reach) list.push(pos);
            else if (off * on > 0 && Math.abs(off) < reach + Math.abs(on)) list.push({ x: x + Math.sign(off) * reach, y: pos.y, z: pos.z });
        };
        for (const e of this.enemies) {
            if (!e.isAlive() || e.state === 'FLEE') continue;
            const coming = e.brain && e.brain.state === 'ENTER';      // still on his way in, he does not strike from afar yet
            const far = e.isBoss || e.role === 'archer' || e.canThrowAxe || e.canThrowKnife || e.hasFireball;
            const reach = e.state === 'MOUNTED' || (far && !coming) ? STRIKE_REACH : FIGHT_REACH;
            add(e.pos, reach);
        }
        for (const d of this.wildDogs) {
            if (d.alive && d.state !== 'FLEE') add(d.pos, FIGHT_REACH);
        }
        return list;
    }

    updateCamera(dt) {
        const p = this.player;
        if (!p) return;
        // On rock the view rides up with the hero, but it does not follow anyone down a ravine.
        const stand = p.floorY > -5 ? Math.max(0, p.floorY) : this.camLift / 0.75;
        this.camLift = (this.camLift ?? 0) + (stand * 0.75 - (this.camLift ?? 0)) * Math.min(1, dt * 3.2);
        const lift = this.camLift;
        const hold = this.waveActive ? this.waveLockX : Math.max(0, this.stageMaxX - 10);
        const prize = this.caravan && this.caravan.rolling ? this.caravan.doorTarget.pos : null;
        this.view.update(dt, this.camera, this.heroSpot(), this.foesInFight(), hold, this.waveActive, lift, prize, this.fightArena());
        this.camX = this.view.x;

        let sx = 0;
        let sy = 0;
        if (this.shakeTimer > 0) {
            this.shakeTimer -= dt;
            const k = Math.min(1, Math.max(0, this.shakeTimer * 4));
            sx = (Math.random() - 0.5) * 2 * this.shakeMag * k;
            sy = (Math.random() - 0.5) * 2 * this.shakeMag * k;
            if (this.shakeTimer <= 0) this.shakeMag = 0;
        }
        this.view.place(this.camera, sx, sy);
        this.lightFocus.set(p.pos.x, 1.2 + lift, p.pos.z);
        this.heroLight.intensity = 85 * ((this.world.env && this.world.env.heroLight) ?? 1);
        this.heroLight.position.set(p.pos.x + (p.facingRight ? 1.2 : -1.2), 3.4 + lift / 0.75, p.pos.z + 5.2);
    }

    /** Stereo position for a sound at world x, relative to the camera. */
    panAt(x) {
        return clamp((x - this.camX) / 9, -1, 1) * 0.75;
    }

    syncHud() {
        const p = this.player;
        if (!p) return;
        const hud = this.hud;
        hud.setHealth(p.hp, p.maxHp);
        hud.setValor(this.valor, VALOR_MAX, ART_LEVELS, this.artCooldown > 0);
        hud.setArrows(Number.isFinite(p.arrows) ? p.arrows : null, this.hero.arrowsPerStage || 0, p.bowStowed);
        hud.setScore(this.score);
        hud.setCaptives(this.captivesFreed, this.rescueTally());
        hud.setCaravan(this.caravan, p.pos.x);
        hud.setCombo(this.comboCount);
        if (this.bossEnemy) {
            // One bar for the whole boss party, so the Twin Reavers share it.
            let hp = 0;
            let maxHp = 0;
            let enraged = false;
            for (const f of this.bossFoes) {
                hp += Math.max(0, f.hp);
                maxHp += f.maxHp;
                if (f.enraged && f.isAlive()) enraged = true;
            }
            const r = maxHp > 0 ? hp / maxHp : 0;
            hud.setBossHealth(r);
            // Stolen health refills the bar, but a phase once reached stays reached.
            this.bossPhaseShown = Math.max(this.bossPhaseShown, r <= 0.3 ? 3 : r <= 0.62 ? 2 : 1);
            hud.setBossPhase(this.bossPhaseShown, enraged);
        }

        const ents = this.barEntities;
        ents.length = 0;
        for (const e of this.enemies) ents.push(e);
        for (const d of this.wildDogs) ents.push(d);
        for (const b of this.skyBirds) ents.push(b);
        hud.updateBars(ents, this.camera);
    }
}

const game = new Game();
window.__ziklag = game;
