/**
 * Campaign content: the five champions, the Ashen Horde and the chapters
 * of the pursuit from the ashes of Ziklag to the Warlord's last stand.
 */

export const BASE_HP = 100;
export const MELEE_DAMAGE = 8;
// What the champions' own power is called wherever the player sees it: the meter, the flasks
// they pick up, the pop-ups. Change the one word here ('Grace', 'Spirit', 'Power') and every
// label follows. The Horde's bosses still work magic; that is theirs, not ours.
export const HERO_POWER_NAME = 'Grace';
export const VALOR_MAX = 100;          // grace needed to fill one unit
export const ART_LEVELS = 3;           // units that can be stored; each cast spends one
// One unit deals this share of a hero's art damage. Its real worth is the knockdown:
// every enemy in sight goes to the ground, which buys room to plan the next attack.
export const ART_UNIT_POWER = 1 / ART_LEVELS;
export const ART_REACH = 13;           // the whole visible field
export const ART_LOCKOUT = 4;          // seconds before the next unit can be cast
export const RUNNER_MODEL = 'assets/models/Goblin_D_Shareyko.glb';

// The ids are what saves and settings store, so they stay as they were when the modes were
// called Warrior and Champion; only the names shown to the player changed.
//   enemyDamage  multiplies every enemy blow
//   aggression   how soon an enemy asks to attack again, and how well it guards and evades
//   attackSpeed  shortens enemy wind-ups and swings (1 = as animated)
//   riseSpeed    how quickly a floored enemy is back on its feet (1 = as animated)
//   caravanTime  how long a slave wagon takes to get away (1 = as written in the chapter)
//   lockStrength how much its lock takes before it breaks
//   respite      seconds the hero has the wagon to himself once every guard is down, until the next come
//                (the wagon itself asks less on Hard than on Normal: the men around it are what makes it hard)
export const DIFFICULTIES = [
    { id: 'story',    name: 'Story',  blurb: 'Enemies hit softer and attack one at a time.', enemyHp: 0.8,  enemyDamage: 0.7,  aggression: 0.75, attackSpeed: 1.0,  riseSpeed: 1.0, caravanTime: 1.3, lockStrength: 0.8, respite: 5, grip: 4, seizeEvery: 12, tokens: 1, revives: 3 },
    { id: 'warrior',  name: 'Normal', blurb: 'The intended fight. Enemies flank and punish mistakes.', enemyHp: 1.0,  enemyDamage: 1.0,  aggression: 1.0,  attackSpeed: 1.0,  riseSpeed: 1.0, caravanTime: 1.0, lockStrength: 1.0, respite: 3.5, grip: 6, seizeEvery: 8, tokens: 2, revives: 2 },
    { id: 'champion', name: 'Hard',   blurb: 'Enemies hit harder, strike faster and are back on their feet sooner. Block and move or fall.', enemyHp: 1.25, enemyDamage: 1.5,  aggression: 1.4,  attackSpeed: 1.25, riseSpeed: 1.6, caravanTime: 1.15, lockStrength: 0.9, respite: 4.5, grip: 7, seizeEvery: 8, tokens: 3, revives: 1 },
];

// The ids are the champions' first names from before they were renamed (kael is David, tirza Deborah,
// boran Adino, lyra Ruth). The voice banks in assets/voices/manifest.json are keyed by them, and the
// comments in characterForge.js and fighter.js still use them. Only `name` is shown to the player.
export const HEROES = [
    {
        id: 'kael',
        name: 'DAVID IRONVOW',
        title: 'Vanguard of Ziklag',
        blurb: 'First through every gate. A two-handed greatsword and the strength to swing it all day.',
        model: 'assets/models/Kael_Meshy.glb',
        gearPreset: 'hero_warrior',
        selectPose: 'PoseVanguard',
        selectLight: 0.5,    // bare-chested: the full key light of the select screen washes his skin out
        selectBaseYaw: 0.14,
        scale: 1.30,
        hp: 110,
        power: 1.1,
        speed: 4.9,
        runSpeed: 7.4,
        accentColor: '#6fc3ff',
        artElement: 'lightning',
        artName: 'STORMBREAK',
        artBlurb: 'Lightning strikes every foe in reach.',
        artDamage: 70,
        stats: { might: 4, speed: 3, reach: 3, guard: 4 },
    },
    {
        id: 'tirza',
        name: 'DEBORAH DAWNBLADE',
        title: 'Blade of the Night Watch',
        blurb: 'Fastest hands in the company. Light armour, quick combos, never where the enemy swings.',
        model: 'assets/models/Eve_By_J.Gonzales.glb',
        gearPreset: 'hero_blade',
        selectPose: 'PoseBlade',
        selectBaseYaw: -0.26,
        scale: 1.30,
        hp: 92,
        power: 0.95,
        speed: 5.5,
        runSpeed: 8.1,
        accentColor: '#ffb347',
        artElement: 'stones',
        artName: 'ROCKFALL',
        artBlurb: 'Boulders drop from the sky.',
        artDamage: 76,
        stats: { might: 3, speed: 5, reach: 3, guard: 2 },
    },
    {
        id: 'boran',
        name: 'ADINO GATEWARDEN',
        title: 'Keeper of the Broken Gate',
        blurb: 'Plate, a twin-bladed war axe and a long memory. Slow to start, impossible to stop.',
        model: 'assets/models/Paladin_WProp_J_Nordstrom.glb',
        gearPreset: 'hero_axe',
        selectPose: 'PoseAxe',
        selectLight: 0.36,   // keep the polished steel below the hall's bloom threshold
        selectBaseYaw: 0.18,
        scale: 1.22,
        hp: 128,
        power: 1.28,
        speed: 4.5,
        runSpeed: 6.9,
        accentColor: '#ff5a36',
        artElement: 'fire',
        artName: 'RAIN OF FIRE',
        artBlurb: 'Fireballs fall on the enemy line.',
        artDamage: 82,
        stats: { might: 5, speed: 2, reach: 4, guard: 5 },
    },
    {
        id: 'lyra',
        name: 'RUTH FLAMEBOW',
        title: 'Huntress of the High Ridge',
        blurb: 'Longbow at range, short sword up close. A hundred arrows a chapter: spend them where they count.',
        model: 'assets/models/Kachujin_G_Rosales.glb',
        gearPreset: 'hero_archer',
        selectPose: 'PoseArcher',
        selectLight: 0.4,
        selectBaseYaw: 0.72,
        isArcherHero: true,
        arrowsPerStage: 100,  // one a shot (the sweep and the whirlwind are free); with none left she fights on with her sword
        scale: 1.24,
        hp: 86,
        power: 0.95,
        speed: 5.6,
        runSpeed: 8.2,
        accentColor: '#48e89a',
        artElement: 'whirlwind',
        artName: 'TEMPEST',
        artBlurb: 'Twin whirlwinds hurl foes into the air.',
        artDamage: 66,
        stats: { might: 3, speed: 4, reach: 5, guard: 2 },
    },
    {
        id: 'jael',
        name: 'JAEL THORNSHADE',
        title: 'Warden of the Thornwood',
        blurb: 'Quickest on her feet and lightest in a fight. A dark bow, a deep quiver and a short blade for whoever gets close.',
        model: 'assets/models/Jael_Meshy.glb',
        gearPreset: 'hero_shadowbow',
        selectPose: 'PoseArcher',
        selectLight: 1.35,   // dark leathers and a dark cloak: she needs more of the select screen's key light than the others
        selectBaseYaw: 0.72,
        isArcherHero: true,
        arrowsPerStage: 120,  // lighter shots than Ruth's, and more of them; the sweep and the whirlwind are free
        scale: 1.24,
        hp: 78,
        power: 0.86,
        speed: 6.2,
        runSpeed: 9.0,
        accentColor: '#b4dc5a',
        artElement: 'arrows',
        artName: 'NIGHTFALL',
        artBlurb: 'A rain of dark arrows falls on every foe in reach.',
        artDamage: 62,
        stats: { might: 2, speed: 5, reach: 5, guard: 1 },
    },
];

/**
 * The Ashen Horde. `ai` selects a behaviour profile in ai.js; `poise` is how many
 * light hits a fighter absorbs before being knocked down.
 */
export const ENEMY_ARCHETYPES = {
    // --- Rank and file -----------------------------------------------------
    raider: {
        name: 'Horde Raider',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0x8c7a62,
        scale: 1.22, hp: 44, damage: 7, speed: 2.5, runSpeed: 5.2,
        ai: 'grunt', poise: 3, role: 'melee',
    },
    raider_veteran: {
        name: 'Raider Veteran',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0xb0402c, tint: 0xffd2c2,
        scale: 1.25, hp: 62, damage: 8, speed: 2.9, runSpeed: 5.6,
        ai: 'soldier', poise: 3, canGuard: 0.3, role: 'melee',
    },
    raider_elite: {
        name: 'Ashen Guard',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0x2c2832, tint: 0xa09aa8,
        scale: 1.28, hp: 84, damage: 10, speed: 3.1, runSpeed: 5.9,
        ai: 'soldier', poise: 4, canGuard: 0.5, role: 'melee',
    },
    brigand: {
        name: 'Brigand',
        model: 'assets/models/Castle_Guard_01.glb',
        gearPreset: 'enemy_club', tint: 0xe2d8c8,
        scale: 1.22, hp: 50, damage: 8, speed: 2.4, runSpeed: 5.2,
        ai: 'brawler', poise: 3, role: 'melee',
    },
    brigand_veteran: {
        name: 'Brigand Breaker',
        model: 'assets/models/Castle_Guard_02.glb',
        gearPreset: 'enemy_club', tint: 0xd0a078,
        scale: 1.25, hp: 72, damage: 10, speed: 2.8, runSpeed: 5.7,
        ai: 'brawler', poise: 4, heavyKnockdown: true, role: 'melee',
    },

    // `mounted`: comes on a horse and rides the hero down until he is knocked off it (cavalry.js). After
    // that he is a soldier like the rest. `trample` is what the horse does.
    horde_rider: {
        name: 'Horde Rider',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0xb8863c, tint: 0xf0dcc4,
        scale: 1.22, hp: 52, damage: 8, speed: 2.8, runSpeed: 5.5,
        ai: 'soldier', poise: 3, canGuard: 0.2, mounted: true, trample: 14, role: 'melee',
    },

    // --- Skirmishers and ranged ---------------------------------------------
    skirmisher: {
        name: 'Dune Skirmisher',
        model: 'assets/models/Arissa.glb',
        gearPreset: 'enemy_scimitar', tint: 0xd8c4a8,
        scale: 1.20, hp: 40, damage: 7, speed: 3.3, runSpeed: 6.2,
        ai: 'skirmisher', poise: 2, canThrowKnife: true, knifeColor: 0xe8d8b0, role: 'melee',
    },
    stalker: {
        name: 'Night Stalker',
        model: 'assets/models/Nightshade_J_Friedrich.glb',
        gearPreset: 'enemy_scimitar', tint: 0x9aa0c8,
        scale: 1.22, hp: 58, damage: 9, speed: 3.6, runSpeed: 6.6,
        ai: 'skirmisher', poise: 2, canThrowKnife: true, knifeColor: 0x9ad0ff, role: 'melee',
    },
    bowman: {
        name: 'Horde Bowman',
        model: 'assets/models/Akai_E_Espiritu.glb',
        gearPreset: 'enemy_flame_archer', tint: 0xf0d2bc,
        scale: 1.22, hp: 36, damage: 7, speed: 3.0, runSpeed: 5.2,
        ai: 'archer', poise: 2, role: 'archer',
    },
    bowman_elite: {
        name: 'Pitch Archer',
        model: 'assets/models/Akai_E_Espiritu.glb',
        gearPreset: 'enemy_flame_archer', tint: 0xff8a68,
        scale: 1.25, hp: 52, damage: 9, speed: 3.3, runSpeed: 5.6,
        ai: 'archer', poise: 2, eliteArrows: true, role: 'archer',
    },
    reaver: {
        name: 'Axe Reaver',
        model: 'assets/models/Castle_Guard_02.glb',
        gearPreset: 'enemy_axe_raider', tint: 0xe8b88a,
        scale: 1.26, hp: 56, damage: 8, speed: 2.75, runSpeed: 5.4,
        ai: 'thrower', poise: 3, canThrowAxe: true, role: 'melee',
    },
    beastmaster: {
        name: 'Beastmaster',
        model: 'assets/models/Knight_D_Pelegrini.glb',
        gearPreset: 'enemy_houndmaster', gearAccent: 0x6b2818, tint: 0xc49a76,
        scale: 1.30, hp: 66, damage: 8, speed: 2.65, runSpeed: 5.4,
        ai: 'beastmaster', poise: 3, spawnsDogs: 2, dogVariant: 'dire', role: 'melee',
    },

    // --- The gravebound of the Night Pass ------------------------------------
    gravebound: {
        name: 'Gravebound',
        model: 'assets/models/Skeletonzombie_T_Avelange.glb',
        gearPreset: 'enemy_skeleton', tint: 0xf0ece0,
        scale: 1.22, hp: 46, damage: 8, speed: 3.2, runSpeed: 6.0,
        ai: 'grunt', poise: 2, role: 'melee',
    },
    gravebound_reaver: {
        name: 'Gravebound Reaver',
        model: 'assets/models/Skeletonzombie_T_Avelange.glb',
        gearPreset: 'enemy_skeleton_axe', tint: 0xc2e6f2,
        scale: 1.26, hp: 60, damage: 9, speed: 3.0, runSpeed: 5.8,
        ai: 'thrower', poise: 3, canThrowAxe: true, heavyAxe: true, role: 'melee',
    },

    // --- The Thornwood: the Horde's trackers, and the barrow dead under their feet ---
    packmaster: {
        name: 'Packmaster',
        model: 'assets/models/Knight_D_Pelegrini.glb',
        gearPreset: 'enemy_houndmaster', gearAccent: 0x2e4a26, tint: 0x9aa884,
        scale: 1.30, hp: 70, damage: 8, speed: 2.7, runSpeed: 5.4,
        ai: 'beastmaster', poise: 3, spawnsDogs: 3, dogVariant: 'dire', role: 'melee',
    },
    // `rises`: claws its way out of the ground inside the arena instead of walking in.
    // `shatters`: falls apart into loose bones when killed instead of lying down.
    barrow_blade: {
        name: 'Barrow Blade',
        model: 'assets/models/Skeletonzombie_T_Avelange.glb',
        gearPreset: 'enemy_skeleton', tint: 0xd8dcc0,
        scale: 1.22, hp: 42, damage: 8, speed: 3.1, runSpeed: 5.9,
        ai: 'grunt', poise: 2, rises: true, shatters: true, role: 'melee',
    },
    barrow_warden: {
        name: 'Barrow Warden',
        model: 'assets/models/Skeletonzombie_T_Avelange.glb',
        gearPreset: 'enemy_skeleton', tint: 0xa8d8c0,
        scale: 1.32, hp: 70, damage: 10, speed: 3.0, runSpeed: 5.8,
        ai: 'soldier', poise: 4, canGuard: 0.4, rises: true, shatters: true, role: 'melee',
    },

    // --- The Hollow: the lamp-crews who keep the Horde's road through the dead wood ---
    lampwright: {
        name: 'Lampwright',
        model: 'assets/models/Castle_Guard_01.glb',
        gearPreset: 'enemy_club', tint: 0xa8c4bc,
        scale: 1.24, hp: 64, damage: 9, speed: 2.7, runSpeed: 5.6,
        ai: 'brawler', poise: 3, role: 'melee',
    },
    hollow_stalker: {
        name: 'Hollow Stalker',
        model: 'assets/models/Nightshade_J_Friedrich.glb',
        gearPreset: 'enemy_scimitar', tint: 0x86d8c4,
        scale: 1.24, hp: 66, damage: 10, speed: 3.7, runSpeed: 6.7,
        ai: 'skirmisher', poise: 2, canThrowKnife: true, knifeColor: 0x7affd8, role: 'melee',
    },

    // --- The men a boss calls to him in the middle of his fight (see `summons` below and bossMoves.js).
    // Smaller than the rank and file, and quick to fall: they buy their master time, no more.
    torchbearer: {
        name: 'Torchbearer',
        model: 'assets/models/Castle_Guard_01.glb',
        gearPreset: 'enemy_torch', tint: 0xc89878,
        scale: 1.08, hp: 26, damage: 6, speed: 2.9, runSpeed: 5.8,
        ai: 'grunt', poise: 2, role: 'melee',
    },
    reaver_kin: {
        name: 'Reaver Kin',
        model: 'assets/models/Castle_Guard_02.glb',
        gearPreset: 'enemy_axe_raider', tint: 0xb8ccec,
        scale: 1.10, hp: 28, damage: 6, speed: 3.0, runSpeed: 5.9,
        ai: 'grunt', poise: 2, role: 'melee',
    },
    ford_guard: {
        name: 'Ford Guard',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0x2e7cb4, tint: 0xb4c8e0,
        scale: 1.08, hp: 28, damage: 6, speed: 2.9, runSpeed: 5.7,
        ai: 'grunt', poise: 2, canGuard: 0.15, role: 'melee',
    },
    wood_tracker: {
        name: 'Wood Tracker',
        model: 'assets/models/Nightshade_J_Friedrich.glb',
        gearPreset: 'enemy_scimitar', tint: 0xa4d090,
        scale: 1.08, hp: 26, damage: 6, speed: 3.4, runSpeed: 6.3,
        ai: 'grunt', poise: 2, role: 'melee',
    },
    barrow_thrall: {
        name: 'Barrow Thrall',
        model: 'assets/models/Skeletonzombie_T_Avelange.glb',
        gearPreset: 'enemy_skeleton', tint: 0xbcd8c8,
        scale: 1.06, hp: 24, damage: 6, speed: 3.0, runSpeed: 5.6,
        ai: 'grunt', poise: 2, rises: true, shatters: true, role: 'melee',
    },
    lamp_hand: {
        name: 'Lamp Hand',
        model: 'assets/models/Castle_Guard_01.glb',
        gearPreset: 'enemy_torch', tint: 0xa8c4bc,
        scale: 1.08, hp: 30, damage: 7, speed: 2.9, runSpeed: 5.8,
        ai: 'grunt', poise: 2, role: 'melee',
    },
    slave_driver: {
        name: 'Slave Driver',
        model: 'assets/models/Arissa.glb',
        gearPreset: 'enemy_scimitar', tint: 0xf0a890,
        scale: 1.08, hp: 30, damage: 7, speed: 3.2, runSpeed: 6.0,
        ai: 'grunt', poise: 2, role: 'melee',
    },
    throne_guard: {
        name: 'Throne Guard',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0xd8a83c, tint: 0x8c8894,
        scale: 1.10, hp: 32, damage: 7, speed: 2.9, runSpeed: 5.8,
        ai: 'grunt', poise: 2, canGuard: 0.2, role: 'melee',
    },
    ashen_levy: {
        name: 'Ashen Levy',
        model: 'assets/models/Raider_Meshy.glb',
        gearPreset: 'enemy_mace', gearAccent: 0xc03a1c, tint: 0xa09aa8,
        scale: 1.10, hp: 34, damage: 7, speed: 3.0, runSpeed: 5.9,
        ai: 'grunt', poise: 2, canGuard: 0.2, role: 'melee',
    },

    // --- Champions and bosses ------------------------------------------------
    // The chapter bosses are big men, each with a weapon of his own. Most of them, and the Enforcer, are one
    // body dressed and painted in warlords.js (the `warlord_` presets); the rest are models of their own.
    //   moves       blows made for his weapon, beyond the ordinary swings (bossMoves.js)
    //   summons     who comes when he calls: `men`, taken in turn; `cry`, what the banner says; `how`, if not with a horn
    //   meleeReach  how far an ordinary swing lands, where the weapon is longer than most
    enforcer: {
        name: 'Horde Enforcer',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_enforcer',
        scale: 1.44, hp: 130, damage: 12, speed: 2.3, runSpeed: 5.2,
        ai: 'brute', poise: 6, heavyKnockdown: true, canSlam: true, role: 'mini_boss',
    },
    crypt_keeper: {
        name: 'Crypt Keeper',
        model: 'assets/models/Dreyar_By_M.Aure.glb',
        gearPreset: 'enemy_houndmaster', gearAccent: 0x261238, tint: 0x9aa8d8,
        scale: 1.38, hp: 120, damage: 10, speed: 2.6, runSpeed: 5.0,
        ai: 'beastmaster', poise: 5, spawnsDogs: 2, dogVariant: 'hellhound', canThrowAxe: true, role: 'mini_boss',
    },
    malchor: {
        name: 'MALCHOR THE BURNER',
        epithet: 'He put the torch to Ziklag',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_malchor', auraColor: 0xff9050, voice: 'malchor',
        scale: 1.56, hp: 240, damage: 13, speed: 2.5, runSpeed: 5.4,
        ai: 'boss', poise: 8, heavyKnockdown: true, canSlam: true, isBoss: true, role: 'boss',
        moves: ['firebreak'],
        summons: { men: ['torchbearer'], cry: 'Malchor calls his torchbearers' },
        bossMagic: { name: 'EMBER RAIN', colorHex: 0xff5a14, coreHex: 0xfff08a, radius: 2.7, meteorCount: 6, damage: 16, cooldown: 8.0 },
    },
    twin_reaver: {
        name: 'THE TWIN REAVERS',
        epithet: 'Two axes, one mind',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_reaver', auraColor: 0x9ac4ff, voice: 'twin_reaver',
        scale: 1.50, hp: 170, damage: 12, speed: 2.9, runSpeed: 5.8,
        ai: 'boss', poise: 7, heavyKnockdown: true, canSlam: true, canThrowAxe: true, heavyAxe: true, isBoss: true, role: 'boss',
        moves: ['leap'],
        summons: { men: ['reaver_kin'], cry: 'The Reavers call their kin' },
    },
    twin_reaver_2: {
        name: 'THE TWIN REAVERS',
        epithet: 'Two axes, one mind',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_reaver_1', auraColor: 0x9ac4ff, voice: 'twin_reaver',
        scale: 1.50, hp: 170, damage: 12, speed: 2.9, runSpeed: 5.8,
        ai: 'boss', poise: 7, heavyKnockdown: true, canSlam: true, canThrowAxe: true, heavyAxe: true, isBoss: true, role: 'boss',
        moves: ['leap'],
        summons: { men: ['reaver_kin'], cry: 'The Reavers call their kin' },
    },
    zereth: {
        name: 'CAPTAIN ZERETH',
        epithet: 'Holder of the ford',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_captain', auraColor: 0xbcdcff, voice: 'zereth',
        scale: 1.52, hp: 280, damage: 13, speed: 2.7, runSpeed: 5.2,
        ai: 'boss', poise: 8, heavyKnockdown: true, canGuard: 0.6, meleeReach: 2.8, isBoss: true, role: 'boss',
        moves: ['lunge'],
        summons: { men: ['ford_guard'], cry: 'Zereth calls the ford guard' },
        bossMagic: { name: 'ARROW STORM', colorHex: 0x58c8ff, coreHex: 0xe6f8ff, radius: 2.6, meteorCount: 7, damage: 15, cooldown: 7.5 },
    },
    veshra: {
        name: 'VESHRA THE HUNTRESS',
        epithet: 'Nothing leaves her wood',
        model: 'assets/models/Veshra_Meshy.glb',
        gearPreset: 'enemy_scimitar', auraColor: 0x9cff8a, voice: 'veshra',
        scale: 1.50, hp: 290, damage: 13, speed: 3.3, runSpeed: 6.4,
        ai: 'boss', poise: 7, heavyKnockdown: true, canGuard: 0.45, canThrowKnife: true, knifeColor: 0xb4ff8a, spawnsDogs: 2, dogVariant: 'dire', isBoss: true, role: 'boss',
        summons: { men: ['wood_tracker'], cry: 'Veshra calls her trackers', most: 3 },
        bossMagic: { name: 'THORNFALL', colorHex: 0x58e03a, coreHex: 0xeaffc8, radius: 2.7, meteorCount: 7, damage: 15, cooldown: 7.4 },
    },
    gorrun: {
        name: 'GORRUN THE LAMPLIGHTER',
        epithet: 'He keeps the road lit',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_gorrun', auraColor: 0xffc060,
        scale: 1.64, hp: 310, damage: 14, speed: 2.5, runSpeed: 5.3,
        ai: 'boss', poise: 9, heavyKnockdown: true, canSlam: true, isBoss: true, role: 'boss',
        moves: ['lamps'],
        summons: { men: ['lamp_hand'], cry: 'Gorrun calls his lamp hands' },
        bossMagic: { name: 'LAMPFALL', colorHex: 0xffa82c, coreHex: 0xfff2b0, radius: 2.8, meteorCount: 8, damage: 16, cooldown: 7.0 },
    },
    grave_king: {
        name: 'THE GRAVE KING',
        epithet: 'Woken by the storm',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_barrow', auraColor: 0x7affd0, voice: 'grave_king',
        scale: 1.62, hp: 300, damage: 13, speed: 2.9, runSpeed: 5.4,
        ai: 'boss', poise: 8, heavyKnockdown: true, meleeReach: 2.9, isBoss: true, role: 'boss',
        moves: ['soulwave'],
        summons: { men: ['barrow_thrall'], cry: 'The Grave King wakes the dead', how: 'grave' },
        bossMagic: { name: 'SOULFIRE', colorHex: 0x24ffaa, coreHex: 0xd8fff0, radius: 2.95, meteorCount: 7, damage: 16, cooldown: 6.8 },
    },
    overseer: {
        name: 'OVERSEER KASHAR',
        epithet: 'Master of the spoil',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_overseer', auraColor: 0xffb09a, voice: 'overseer',
        scale: 1.54, hp: 320, damage: 14, speed: 2.8, runSpeed: 5.4,
        ai: 'boss', poise: 9, heavyKnockdown: true, canGuard: 0.6, meleeReach: 3.1, isBoss: true, role: 'boss',
        moves: ['lash', 'sweep'],
        summons: { men: ['slave_driver'], cry: 'Kashar calls his drivers', how: 'whip' },
        bossMagic: { name: 'FIRE ARROWS', colorHex: 0xff2c18, coreHex: 0xffe48a, radius: 2.75, meteorCount: 7, damage: 16, cooldown: 7.0 },
    },
    korvath: {
        name: 'KORVATH THRONEBREAKER',
        epithet: 'He sits in the ruin he made',
        model: 'assets/models/Warlord.glb',
        gearPreset: 'warlord_breaker', auraColor: 0xffc878,
        scale: 1.70, hp: 340, damage: 14, speed: 2.5, runSpeed: 5.2,
        ai: 'boss', poise: 9, heavyKnockdown: true, meleeReach: 2.9, isBoss: true, role: 'boss',
        moves: ['hurl', 'whirl'],
        summons: { men: ['throne_guard'], cry: 'Korvath calls his throne guard' },
        bossMagic: { name: 'ROOFFALL', colorHex: 0xffb23c, coreHex: 0xfff2c4, radius: 2.8, meteorCount: 7, damage: 16, cooldown: 7.5 },
    },
    hadrak: {
        name: 'HADRAK THE RAVAGER',
        epithet: 'Warlord of the Ashen Horde',
        model: 'assets/models/Hadrak_Meshy.glb',
        gearPreset: 'boss_ravager', auraColor: 0xff8a58, voice: 'hadrak',
        revives: 2,   // every boss can take one follower's life to rise again; the warlord can do it twice
        scale: 1.90, hp: 420, damage: 15, speed: 2.7, runSpeed: 5.6,
        ai: 'warlord', poise: 10, heavyKnockdown: true, canSlam: true, canGuard: 0.5, hasFireball: true, isBoss: true, role: 'boss',
        moves: ['soulwave', 'leap'],
        summons: { men: ['ashen_levy'], cry: 'Hadrak calls the Horde' },
        bossMagic: { name: 'RAIN OF RUIN', colorHex: 0xff2208, coreHex: 0xfff078, radius: 3.1, meteorCount: 8, damage: 18, cooldown: 6.2 },
    },
};

// On trial: open the game with ?trial=malchor and Malchor comes in the body generated for him, to be compared with
// the one above. Same man, same fight, same life and blows; without it nothing changes.
if (new URLSearchParams(globalThis.location?.search || '').get('trial') === 'malchor') {
    Object.assign(ENEMY_ARCHETYPES.malchor, {
        model: 'assets/models/Malchor_Meshy.glb', gearPreset: 'warlord_burner', scale: 1.8,
    });
}

/**
 * Villager models used for the captives of Ziklag. `redye` is for those who came in modern clothes, and `head`
 * makes a cartoon's head smaller (see villagers.js).
 */
export const CAPTIVE_MODELS = [
    { model: 'assets/models/Peasant_Girl.glb', name: 'Villager', scale: 1.0, tint: 0xf2e4d0 },
    { model: 'assets/models/Peasant_Man.glb', name: 'Farmer', scale: 1.05, tint: 0xe8d8be },
    { model: 'assets/models/Timmy.glb', name: 'Boy', scale: 0.70, tint: 0xf4ead8, redye: true, head: 0.74 },
    { model: 'assets/models/Claire.glb', name: 'Young Woman', scale: 0.96, tint: 0xf5e8dc, redye: true, head: 0.86 },
    { model: 'assets/models/Amy.glb', name: 'Girl', scale: 0.72, tint: 0xf8e2d8, redye: true, head: 0.84 },
    { model: 'assets/models/Remy.glb', name: 'Youth', scale: 0.95, tint: 0xe6dcc8, redye: true },
    { model: 'assets/models/Elizabeth.glb', name: 'Elder', scale: 0.98, tint: 0xf6ebd6, redye: true },
    { model: 'assets/models/Alex.glb', name: 'Townsman', scale: 1.04, tint: 0xe4d8c8, redye: true },
];

// How a chapter is won or lost is the people: they go by in slave wagons, and the hero has until a
// wagon gets away to break its lock (see SlaveCaravan in caravan.js). A wave with a `caravan` block is
// such a fight. Its `enemies` are the guards walking with the wagon, and `lockX` is where it stands when
// the hero comes up to it. `caravan` says the rest:
//   captives  how many people are in it
//   haul      metres of road it covers before it is away
//   seconds   how long that takes on Normal; anything that stops the wheels stops this clock as well
//   lock      blows the lock takes (a heavy blow counts as two, and none counts while a guard stands at the door)
//   pursuit   groups that come, one after another, for as long as the wagon is still on the road
//   every     seconds until the next group comes although one man of the last still stands (12 if not given)
//   driver    who is on the bench (a raider if not given)
// Keep 15 m between a wave's lockX and the next wagon, and the next lockX past the end of a wagon's haul.
export const STAGES = [
    {
        num: 1,
        id: 'ashes',
        title: 'Ashes of Ziklag',
        subtitle: 'Chapter I',
        env: 'ashes',
        bgm: 'wilderness',
        minX: -6,
        maxX: 116,
        chapter: 'We came home to smoke. The Ashen Horde burned Ziklag while we were away and took everyone we love to sell as slaves. Their last wagons are still rolling out through the ruins.',
        intro: [
            'Ziklag is burning. Our families are gone, taken alive to be sold as slaves.',
            'They haul them off in barred wagons. Once a wagon is away, we have lost everyone inside it.',
            'Five of us can still fight. Break the locks before the wagons get away.',
        ],
        waves: [
            { lockX: 6, enemies: ['raider', 'brigand'] },
            // The first wagon teaches the rest: two guards, a weak lock and plenty of road.
            {
                lockX: 24, enemies: ['raider', 'raider'],
                caravan: { captives: 3, haul: 26, seconds: 48, lock: 24, pursuit: [['brigand', 'raider'], ['raider', 'bowman'], ['brigand', 'skirmisher'], ['raider', 'raider']] },
            },
            { lockX: 57, enemies: ['reaver', 'skirmisher', 'bowman'], reinforcements: [['raider', 'raider']] },
            {
                lockX: 73, enemies: ['beastmaster', 'raider'],
                caravan: { captives: 3, haul: 28, seconds: 46, lock: 21, pursuit: [['raider', 'brigand'], ['raider', 'bowman'], ['reaver', 'raider'], ['skirmisher', 'raider']] },
            },
            { lockX: 104, boss: true, banner: 'Malchor the Burner', enemies: ['raider_veteran', 'malchor'] },
        ],
    },
    {
        num: 2,
        id: 'negev',
        title: 'The Negev Road',
        subtitle: 'Chapter II',
        env: 'negev',
        bgm: 'wilderness',
        minX: -6,
        maxX: 116,
        chapter: 'The wheel tracks run south into open desert. No shade, no water, and the Horde has left ambushers among the rocks to bleed anyone who follows the wagons.',
        waves: [
            { lockX: 6, enemies: ['skirmisher', 'skirmisher'] },
            {
                lockX: 23, enemies: ['brigand', 'raider_veteran'],
                caravan: { captives: 3, haul: 28, seconds: 46, lock: 21, pursuit: [['skirmisher', 'raider'], ['raider_veteran', 'bowman'], ['brigand', 'skirmisher'], ['raider', 'bowman']] },
            },
            { lockX: 57, notice: 'Hooves on the road', enemies: ['horde_rider', 'raider', 'bowman'], reinforcements: [['skirmisher', 'reaver']] },
            {
                lockX: 73, enemies: ['beastmaster', 'brigand'],
                caravan: { captives: 4, haul: 28, seconds: 46, lock: 19, pursuit: [['reaver', 'raider'], ['skirmisher', 'raider_veteran'], ['brigand_veteran', 'bowman'], ['raider', 'skirmisher']] },
            },
            { lockX: 104, boss: true, banner: 'The Twin Reavers', enemies: ['twin_reaver', 'twin_reaver_2'] },
        ],
    },
    {
        num: 3,
        id: 'besor',
        title: 'Brook Besor',
        subtitle: 'Chapter III',
        env: 'besor',
        bgm: 'campfire',
        minX: -6,
        maxX: 116,
        chapter: 'At the brook the weary stay behind. A captain of the Horde holds the only ford, and the wagons have to wait their turn to cross. It is the first time they have had to stop.',
        waves: [
            { lockX: 6, enemies: ['raider_veteran', 'bowman'] },
            {
                lockX: 23, enemies: ['raider_veteran', 'brigand', 'skirmisher'],
                caravan: { captives: 4, haul: 28, seconds: 46, lock: 19, pursuit: [['raider', 'reaver'], ['raider_veteran', 'bowman_elite'], ['brigand', 'stalker'], ['raider_veteran', 'raider']] },
            },
            { lockX: 57, enemies: ['enforcer', 'raider'], reinforcements: [['stalker', 'bowman']] },
            {
                lockX: 73, enemies: ['beastmaster', 'raider_veteran'],
                caravan: { captives: 4, haul: 28, seconds: 46, lock: 19, pursuit: [['brigand', 'bowman'], ['reaver', 'raider_veteran'], ['stalker', 'raider'], ['raider_veteran', 'skirmisher']] },
            },
            { lockX: 104, boss: true, banner: 'Captain Zereth', enemies: ['raider_elite', 'raider_elite', 'zereth'] },
        ],
    },
    {
        num: 4,
        id: 'thornwood',
        title: 'The Thornwood',
        subtitle: 'Chapter IV',
        env: 'thornwood',
        bgm: 'forest',
        minX: -6,
        maxX: 116,
        glade: 59,   // centre of the barrow glade, where the dead rise
        chapter: 'Beyond the ford the trail goes under the trees and the day goes with it. The Horde drove its wagons straight through the old wood, over the barrows of people long dead, and left its trackers behind to see that nobody follows.',
        waves: [
            { lockX: 6, enemies: ['stalker', 'skirmisher'] },
            {
                lockX: 23, enemies: ['packmaster', 'brigand'],
                caravan: { captives: 4, haul: 25, seconds: 46, lock: 19, pursuit: [['raider_veteran', 'bowman'], ['brigand', 'skirmisher'], ['barrow_blade', 'barrow_blade'], ['stalker', 'brigand']] },
            },
            // The barrow glade: the dead come up out of the ground around the hero.
            { lockX: 56, notice: 'The barrow wakes', enemies: ['barrow_blade', 'barrow_blade', 'barrow_blade'], reinforcements: [['barrow_warden', 'barrow_blade', 'barrow_blade']] },
            {
                lockX: 73, enemies: ['raider_veteran', 'brigand'],
                caravan: { captives: 4, haul: 28, seconds: 46, lock: 25, pursuit: [['barrow_blade', 'barrow_blade'], ['raider_veteran', 'bowman_elite'], ['barrow_warden', 'barrow_blade'], ['stalker', 'brigand']] },
            },
            { lockX: 104, boss: true, banner: 'Veshra the Huntress', enemies: ['stalker', 'veshra'] },
        ],
    },
    {
        num: 5,
        id: 'nightpass',
        title: 'The Night Pass',
        subtitle: 'Chapter V',
        env: 'nightpass',
        bgm: 'campfire',
        minX: -6,
        maxX: 116,
        chapter: 'The people we freed in the Thornwood saw which way the wagons turned. The pass cuts through an old burial canyon, and the storm tonight is waking things better left asleep.',
        traps: [{ x: 15, z: -1.6, phase: 0 }, { x: 33, z: 1.5, phase: 1.4 }, { x: 60, z: -0.4, phase: 2.6 }, { x: 86, z: 1.8, phase: 0.7 }],
        waves: [
            { lockX: 8, enemies: ['gravebound', 'gravebound'] },
            {
                lockX: 24, enemies: ['gravebound', 'gravebound', 'gravebound'],
                caravan: { captives: 4, haul: 27, seconds: 46, lock: 26, pursuit: [['gravebound', 'gravebound'], ['gravebound', 'bowman_elite'], ['gravebound_reaver', 'gravebound'], ['stalker', 'gravebound']] },
            },
            { lockX: 57, enemies: ['crypt_keeper', 'gravebound'], reinforcements: [['gravebound', 'gravebound', 'bowman_elite']] },
            {
                lockX: 73, enemies: ['gravebound', 'gravebound', 'gravebound_reaver'],
                caravan: { captives: 4, haul: 28, seconds: 46, lock: 17, pursuit: [['gravebound', 'stalker'], ['gravebound', 'gravebound', 'bowman_elite'], ['gravebound_reaver', 'gravebound'], ['gravebound', 'gravebound', 'gravebound']] },
            },
            { lockX: 104, boss: true, banner: 'The Grave King', enemies: ['gravebound', 'gravebound_reaver', 'grave_king'] },
        ],
    },
    {
        num: 6,
        id: 'hollow',
        title: 'The Hollow',
        subtitle: 'Chapter VI',
        env: 'hollow',
        bgm: 'forest',
        minX: -6,
        maxX: 172,
        chapter: 'Below the pass the ground drops into a wood that died standing. Nothing grows there but a pale fungus, and the earth is split with ravines no one has found the bottom of. The Horde hung lamps and laid planks to get its wagons through. We follow the lamps.',
        // The lane itself is broken here (see LaneTerrain in world.js). Fights are held on the
        // level stretches between; each lock point needs about ten metres clear on both sides.
        terrain: {
            rocks: [
                // The Stair: three risers taken in stride, a ledge that needs a jump, then down.
                { x0: 16.6, x1: 26.8, h: 0.35 },
                { x0: 18.3, x1: 26.8, h: 0.7 },
                { x0: 20.0, x1: 26.8, h: 1.05 },
                { x0: 22.4, x1: 25.4, h: 2.0 },
                // The Ramp: up the slope, across the gap from the high side to the low.
                { x0: 94.0, x1: 98.2, h: 1.25, rampL: 2.8 },
                { x0: 101.0, x1: 105.2, h: 0.6 },
                // A fallen slab across the path before the last ravine.
                { x0: 145.5, x1: 147.1, h: 0.95 },
            ],
            pits: [
                [64.0, 66.6], [68.6, 71.4],   // the Twin Cracks, with an island between
                [98.2, 101.0],                 // under the Ramp
                [149.3, 152.0],                // the last ravine, before the Lamplighter's fire
            ],
        },
        waves: [
            { lockX: 6, enemies: ['lampwright', 'stalker'] },
            {
                lockX: 34.5, enemies: ['lampwright', 'hollow_stalker'],
                caravan: { captives: 4, haul: 22, seconds: 46, lock: 17, driver: 'lampwright', pursuit: [['lampwright', 'raider_veteran'], ['lampwright', 'bowman_elite'], ['hollow_stalker', 'lampwright'], ['reaver', 'lampwright']] },
            },
            { lockX: 82.5, notice: 'They were waiting past the cracks', enemies: ['hollow_stalker', 'hollow_stalker', 'raider_elite'], reinforcements: [['enforcer', 'bowman_elite']] },
            {
                lockX: 112.5, enemies: ['lampwright', 'raider_veteran'],
                caravan: { captives: 4, haul: 20, seconds: 48, lock: 20, driver: 'lampwright', pursuit: [['hollow_stalker', 'lampwright'], ['lampwright', 'bowman_elite'], ['raider_elite', 'lampwright'], ['lampwright', 'reaver']] },
            },
            { lockX: 163.5, boss: true, banner: 'Gorrun the Lamplighter', enemies: ['hollow_stalker', 'gorrun'] },
        ],
    },
    {
        num: 7,
        id: 'camp',
        title: "The Raiders' Feast",
        subtitle: 'Chapter VII',
        env: 'camp',
        bgm: 'wilderness',
        skyBirds: 1,
        minX: -6,
        maxX: 118,
        chapter: 'The Hollow lets us out onto the plain at dusk, and there they are, spread across it, eating and drinking and dancing over the spoil of Ziklag. Between the tents they are loading our people for the slave market. We go in now.',
        waves: [
            { lockX: 6, enemies: ['brigand', 'raider', 'bowman'] },
            {
                lockX: 24, enemies: ['raider_veteran', 'brigand', 'skirmisher'],
                caravan: { captives: 5, haul: 28, seconds: 46, lock: 19, pursuit: [['brigand', 'raider_veteran'], ['raider_elite', 'bowman_elite'], ['enforcer'], ['brigand_veteran', 'stalker']] },
            },
            { lockX: 59, enemies: ['beastmaster', 'raider_elite', 'stalker'], reinforcements: [['reaver', 'bowman_elite']] },
            {
                lockX: 75, enemies: ['raider_elite', 'raider_veteran', 'brigand'],
                caravan: { captives: 5, haul: 28, seconds: 48, lock: 17, pursuit: [['brigand_veteran', 'raider'], ['raider_elite', 'bowman_elite'], ['enforcer'], ['brigand', 'stalker']] },
            },
            { lockX: 106, boss: true, banner: 'Overseer Kashar', enemies: ['raider_elite', 'enforcer', 'overseer'] },
        ],
    },
    {
        num: 8,
        id: 'palace',
        title: 'The Hall of Spoils',
        subtitle: 'Chapter VIII',
        env: 'palace',
        bgm: 'campfire',
        minX: -6,
        maxX: 133,
        chapter: 'Korvath has turned the ruined palace into a slave market. His drivers are taking the last families of Ziklag through the halls to the hill fort. Our banner hangs beside his throne.',
        intro: ['Hear those wheels? The first wagon is in the colonnade. The other is beyond the banquet tables.', 'Clear the guards from each door and break the lock. Then we take our banner back.'],
        standard: { x: 128, z: -2.8 },
        terrain: {
            // Leave the rear aisle to the horses, with room to fight at each wagon door.
            vaults: [
                { kind: 'pillar', x: 1, z: 0, width: 0.85, depth: 7.4, h: 0.78 },
                { kind: 'pillar', x: 34, z: 2.2, width: 0.95, depth: 2.8, h: 0.84 },
                { kind: 'pillar', x: 56, z: 0.8, width: 0.95, depth: 3.4, h: 0.84 },
                { kind: 'chests', x: 71, z: 1.3, width: 1.15, depth: 4.4, h: 0.90 },
                { kind: 'chests', x: 98, z: 2.3, width: 1.1, depth: 3.0, h: 0.86 },
                { kind: 'pillar', x: 121, z: 1.9, width: 0.90, depth: 3.4, h: 0.82 },
            ],
        },
        waves: [
            { lockX: 10, notice: 'Hall of Petitions', enemies: ['raider', 'raider'] },
            {
                lockX: 26, enemies: ['slave_driver', 'raider_veteran', 'brigand'],
                caravan: { captives: 5, haul: 20, seconds: 46, lock: 18, driver: 'slave_driver', pursuit: [['raider', 'bowman'], ['throne_guard', 'brigand'], ['raider_elite'], ['throne_guard', 'raider_veteran']] },
            },
            { lockX: 56, notice: 'Broken Colonnade', enemies: ['bowman', 'brigand'] },
            { lockX: 72, notice: 'Banquet Hall', enemies: ['raider_elite', 'raider'], reinforcements: [['raider', 'raider_veteran']] },
            {
                lockX: 88, enemies: ['throne_guard', 'raider_elite', 'slave_driver'],
                caravan: { captives: 5, haul: 20, seconds: 48, lock: 17, driver: 'slave_driver', pursuit: [['raider_veteran', 'brigand'], ['bowman', 'throne_guard'], ['raider_elite', 'slave_driver'], ['throne_guard', 'throne_guard']] },
            },
            { lockX: 120, boss: true, banner: 'Korvath Thronebreaker', enemies: ['throne_guard', 'korvath'] },
        ],
    },
    {
        num: 9,
        id: 'stronghold',
        title: "The Warlord's Stand",
        subtitle: 'Chapter IX',
        env: 'stronghold',
        bgm: 'boss',
        skyBirds: 2,
        minX: -6,
        maxX: 118,
        chapter: 'The camp is broken and the riders have fled. Only the Warlord remains, on the hill fort above the plain. The people he kept for himself are behind his gate, and his last two wagons are running for it.',
        traps: [{ x: 16, z: 0.8, phase: 0.4 }, { x: 40, z: 1.5, phase: 2.0 }, { x: 64, z: 1.2, phase: 1.1 }, { x: 88, z: 1.5, phase: 0.2 }],
        // The great gate in the wall behind the Warlord's last ground. Everyone still held is behind it;
        // when he falls the champions break it down together (finale.js), with these words under the picture.
        gate: { x: 108 },
        finale: {
            gather: 'The Warlord is down. But the last of our people are still behind his gate.',
            approach: 'They came this far together. They will open it together.',
            open: 'Nothing was missing: not the young, not the old, not one son or daughter.',
            home: 'They recovered all.',
            // ...and these two instead if any wagon got away on the road. {lost} is how many were in them.
            openSome: 'Everyone he was still holding walks out.',
            homeSome: '{lost} others were sold before we could reach them.',
        },
        waves: [
            { lockX: 6, enemies: ['raider_elite', 'bowman_elite'] },
            {
                lockX: 23, enemies: ['raider_elite', 'brigand_veteran', 'raider_veteran'],
                caravan: { captives: 5, haul: 28, seconds: 48, lock: 16, pursuit: [['raider_veteran', 'bowman_elite'], ['raider_elite', 'brigand'], ['enforcer'], ['raider_elite', 'stalker']] },
            },
            { lockX: 57, enemies: ['beastmaster', 'raider_elite', 'raider_elite'], reinforcements: [['enforcer', 'bowman_elite']] },
            {
                lockX: 72, enemies: ['raider_elite', 'raider_veteran'],
                caravan: { captives: 5, haul: 22, seconds: 48, lock: 16, pursuit: [['raider_elite', 'bowman_elite'], ['enforcer'], ['stalker', 'raider_elite'], ['raider_elite', 'brigand_veteran']] },
            },
            { lockX: 108, boss: true, banner: 'Hadrak the Ravager', enemies: ['raider_elite', 'raider_elite', 'hadrak'] },
        ],
        // The last card, by how the rescues went: nobody lost, enough freed, too few freed.
        endings: {
            all: {
                title: 'Ziklag is restored',
                text: 'The Warlord is down. His gate is broken, and everyone he held is out. Nothing is missing: not the young, not the old, not one son or daughter. We have recovered all. Tonight we walk our people home.',
            },
            some: {
                title: 'Ziklag will rise again',
                text: 'The Warlord is down. His gate is broken, and everyone he held is out. But {lost} of our people were in the wagons that got away, and they were sold before we could reach them. Tonight we walk the others home.',
            },
            few: {
                title: 'The Warlord is down',
                text: 'His gate is broken, and everyone he held is out. But too many wagons got past us. {lost} of our people were sold, and nobody at the fort can say where. We will rebuild Ziklag with half its houses empty.',
            },
        },
    },
];

// The share of a chapter's people who have to be freed for it to count as enough (see Game.settleRescues).
// Half of them is one wagon of the two: whoever lets the first get away must stop the second.
export const RESCUE_NEED = 0.5;

/** How many people go by in a chapter's slave wagons. */
export function stageCaptives(stage) {
    return stage.waves.reduce((n, w) => n + (w.caravan ? w.caravan.captives : 0), 0);
}

/** How many of them are enough. */
export function stageNeed(stage) {
    return Math.floor(stageCaptives(stage) * RESCUE_NEED);
}

/** What the campaign calls a hero who freed `freed` people and let `lost` be carried off. */
export function rescueTitle(freed, lost) {
    const share = freed + lost > 0 ? freed / (freed + lost) : 0;
    if (freed > 0 && lost === 0) return 'Chainbreaker';
    if (share >= 0.8) return 'Liberator';
    if (share >= RESCUE_NEED) return 'Rescuer';
    return 'Latecomer';
}
