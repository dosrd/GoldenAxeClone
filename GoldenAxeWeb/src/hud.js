import * as THREE from 'three';
import { TOUCH } from './platform.js';

/**
 * Everything drawn in the DOM: menus, the in-game HUD, world-anchored health
 * bars and damage numbers.
 *
 * The game calls setters every frame; each setter writes to the DOM only when
 * its value actually changed, so a steady frame costs no layout work.
 */

const $ = (id) => document.getElementById(id);
const tmpV = new THREE.Vector3();

const STAT_LABELS = [['might', 'Might'], ['speed', 'Speed'], ['reach', 'Reach'], ['guard', 'Guard']];
const QUALITY_OPTIONS = [['auto', 'Auto'], ...(TOUCH ? [['mobile', 'Mobile']] : []), ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']];
const PIPS_MOST = 6;             // lives shown one by one; more than this are counted

export class Hud {
    constructor() {
        this.el = {
            loading: $('screen-loading'), loadingFill: $('loading-fill'), loadingLabel: $('loading-label'),
            title: $('screen-title'), heroTags: $('hero-tags'),
            dockTitle: $('dock-title'), dockName: $('dock-name'), dockBlurb: $('dock-blurb'), dockQuote: $('dock-quote'),
            dockStats: $('dock-stat-rows'), dockArt: $('dock-art'), dockArtBlurb: $('dock-art-blurb'),
            diffSeg: $('difficulty-seg'), diffBlurb: $('difficulty-blurb'),
            chapterSelect: $('chapter-select'), begin: $('btn-begin'),
            queueSeg: $('queue-seg'), queueNote: $('queue-note'), queueChip: $('hud-queue'), queueField: $('queue-field'),
            continueWrap: $('continue-wrap'), continueBtn: $('btn-continue'), continueLabel: $('continue-label'), continueDetail: $('continue-detail'), chapterSaved: $('chapter-saved'), titleSettings: $('btn-title-settings'),
            hud: $('hud'), sigil: $('hud-sigil'), sigilLetter: $('hud-sigil-letter'), name: $('hud-name'),
            lives: $('hud-lives'), hp: $('hud-hp'), hpGhost: $('hud-hp-ghost'), hpBar: $('hud-hp').parentElement,
            valor: $('hud-valor'), art: $('hud-art'), artName: $('hud-art-name'), artLevel: $('hud-art-level'),
            arrows: $('hud-arrows'), arrowsN: $('hud-arrows-n'), arrowsLabel: $('hud-arrows-label'),
            boss: $('boss'), bossName: $('boss-name'), bossEpithet: $('boss-epithet'), bossFill: $('boss-fill'), bossGhost: $('boss-ghost'),
            bossStatus: $('boss-status'), bossPhase: $('boss-phase'),
            wagon: $('wagon'), wagonName: $('wagon-name'), wagonDone: $('wagon-done'), wagonMark: $('wagon-mark'), wagonClock: $('wagon-clock'),
            wagonRoad: $('wagon-road'), wagonLock: $('wagon-lock'), wagonStatus: $('wagon-status'),
            wagonOff: $('hud-wagon-off'), wagonOffText: $('hud-wagon-off-text'),
            grip: $('hud-grip'), gripFill: $('hud-grip-fill'),
            tally: $('hud-tally'), tallyCount: $('tally-count'), tallyPips: $('tally-pips'), tallyText: $('tally-text'),
            chapter: $('hud-chapter'), stage: $('hud-stage'), score: $('hud-score'), captives: $('hud-captives'), captivePips: $('hud-captive-pips'), pauseBtn: $('btn-pause'),
            objective: $('hud-objective'), banner: $('hud-banner'), bannerKicker: $('hud-banner-kicker'), bannerText: $('hud-banner-text'),
            combo: $('hud-combo'), comboN: $('hud-combo-n'), advance: $('hud-advance'), subtitle: $('hud-subtitle'), world: $('world-layer'),
            dialog: $('dialog'), dialogSpeaker: $('dialog-speaker'), dialogText: $('dialog-text'), dialogBtn: $('btn-dialog'),
            chapterScreen: $('screen-chapter'), chapterKicker: $('chapter-kicker'), chapterTitle: $('chapter-title'),
            chapterText: $('chapter-text'), chapterNote: $('chapter-note'), chapterFill: $('chapter-fill'), chapterBtn: $('btn-chapter'),
            pause: $('screen-pause'), pauseTitle: $('pause-title'), pauseActions: $('pause-actions'), pauseClose: $('btn-pause-close'),
            resume: $('btn-resume'), restart: $('btn-restart'), quit: $('btn-quit'),
            qualitySeg: $('quality-seg'), qualityNote: $('quality-note'),
            optSound: $('opt-sound'), optVoice: $('opt-voice'), optShake: $('opt-shake'),
            optMusicVol: $('opt-music-volume'), optSfxVol: $('opt-sfx-volume'),
            end: $('screen-end'), endKicker: $('end-kicker'), endTitle: $('end-title'), endText: $('end-text'),
            endRating: $('end-rating'), endStats: $('end-stats'), endPrimary: $('btn-end-primary'), endTitleBtn: $('btn-end-title'),
            fatal: $('fatal'),
        };
        this.cache = {};
        this.bars = new Map();      // entity -> { el, fill, ratio, shown }
        this.barPool = [];
        this.popPool = [];
        this.heroTagEls = [];
        this.timers = {};
        this.viewW = window.innerWidth;
        this.viewH = window.innerHeight;
    }

    resize(w, h) {
        this.viewW = w;
        this.viewH = h;
    }

    /** Write `value` to the DOM through `apply` only if it differs from the last write. */
    set(key, value, apply) {
        if (this.cache[key] === value) return;
        this.cache[key] = value;
        apply(value);
    }

    show(el, on) {
        el.classList.toggle('hidden', !on);
    }

    // ---------- loading ----------
    setLoading(ratio, label) {
        this.el.loadingFill.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(3)})`;
        if (label) this.el.loadingLabel.textContent = label;
    }

    hideLoading() {
        this.show(this.el.loading, false);
    }

    fatal(message) {
        this.el.fatal.textContent = message;
        this.show(this.el.fatal, true);
    }

    // ---------- title ----------
    buildTitle({ heroes, difficulties, stages, onHero, onDifficulty, onBegin, onContinue, onSettings, onQueueHero, powerName }) {
        this.heroes = heroes;
        this.difficulties = difficulties;
        // What the champions' power is called (see HERO_POWER_NAME): the title dock and the controls list.
        if (powerName) {
            $('dock-art-label').textContent = powerName;
            $('key-art-verb').textContent = `Call on ${powerName.toLowerCase()}`;
        }
        this.el.heroTags.textContent = '';
        this.heroTagEls = heroes.map((h, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'hero-tag';
            b.textContent = TOUCH ? h.name.split(' ')[0] : h.name;      // a phone has no room for five full names
            b.addEventListener('click', () => onHero(i));
            this.el.heroTags.appendChild(b);
            return b;
        });

        this.el.diffSeg.textContent = '';
        this.diffBtns = difficulties.map((d) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.textContent = d.name;
            b.addEventListener('click', () => onDifficulty(d.id));
            this.el.diffSeg.appendChild(b);
            return b;
        });

        this.el.chapterSelect.textContent = '';
        stages.forEach((s, i) => {
            const o = document.createElement('option');
            o.value = String(i);
            o.textContent = `${s.subtitle} — ${s.title}`;
            this.el.chapterSelect.appendChild(o);
        });

        // Pause menu: who steps in when the current champion falls.
        this.el.queueSeg.textContent = '';
        this.queueBtns = heroes.map((hero, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.textContent = hero.name.split(' ')[0];
            b.addEventListener('click', () => onQueueHero(i));
            this.el.queueSeg.appendChild(b);
            return b;
        });

        this.el.begin.addEventListener('click', () => onBegin());
        this.el.continueBtn.addEventListener('click', () => onContinue());
        this.el.titleSettings.addEventListener('click', () => onSettings());
    }

    /**
     * Reflect the queued champion in the pause menu and under the health bar.
     * @param {number} current index of the hero now fighting
     * @param {number|null} queued index of the hero waiting to take over
     * @param {number} lives lives left; with none, nobody can step in
     */
    setQueuedHero(current, queued, lives) {
        if (!this.queueBtns) return;
        this.queueBtns.forEach((b, i) => {
            const on = queued === null ? i === current : i === queued;
            b.setAttribute('aria-checked', String(on));
            b.textContent = this.heroes[i].name.split(' ')[0] + (i === current ? ' (now)' : '');
        });
        const first = (i) => this.heroes[i].name.split(' ')[0];
        this.el.queueNote.textContent = queued === null
            ? 'Pick who steps in when your champion falls. Nothing changes until then, and it costs a life like any other fall.'
            : lives > 0
                ? `${first(queued)} takes over when ${first(current)} falls. It costs a life, as any fall does.`
                : `${first(queued)} is ready, but there are no lives left: if ${first(current)} falls, the fight is over.`;
        this.show(this.el.queueChip, queued !== null);
        if (queued !== null) this.el.queueChip.textContent = `Next: ${first(queued)}`;
    }

    /** Show or hide the resume button. @param {{label: string, detail: string}|null} info */
    setContinue(info) {
        this.show(this.el.continueWrap, Boolean(info));
        // Enter goes to whichever is the main action, so only that button shows the key.
        this.el.begin.firstChild.textContent = info ? 'New campaign ' : 'Begin the rescue ';
        if (!info) return;
        this.el.continueLabel.textContent = `${info.label} `;
        this.el.continueDetail.textContent = info.detail;
    }

    setChapterSaved(ok) {
        this.el.chapterSaved.textContent = ok ? 'Progress saved. You can close the game and continue from this chapter.' : 'Progress could not be saved in this browser.';
    }

    get chapterIndex() {
        return parseInt(this.el.chapterSelect.value, 10) || 0;
    }

    showTitle(on) {
        this.show(this.el.title, on);
    }

    /** What the picked hero says on the title screen, shown under their name while they say it. */
    heroQuote(text, dur = 3.2) {
        const el = this.el.dockQuote;
        clearTimeout(this.timers.heroQuote);
        el.textContent = text ? `“${text}”` : '';
        el.classList.toggle('on', Boolean(text));
        if (text) this.timers.heroQuote = setTimeout(() => el.classList.remove('on'), dur * 1000);
    }

    setSelectedHero(idx) {
        const h = this.heroes[idx];
        this.heroQuote('');              // the last hero's words do not stay under the next one's name
        this.heroTagEls.forEach((b, i) => b.classList.toggle('selected', i === idx));
        document.documentElement.style.setProperty('--accent', h.accentColor);
        this.el.dockTitle.textContent = h.title;
        this.el.dockName.textContent = h.name;
        this.el.dockBlurb.textContent = h.blurb;
        this.el.dockArt.textContent = h.artName;
        this.el.dockArtBlurb.textContent = h.artBlurb || '';
        this.el.dockStats.textContent = '';
        for (const [key, label] of STAT_LABELS) {
            const row = document.createElement('div');
            row.className = 'stat-row';
            const l = document.createElement('span');
            l.className = 'label';
            l.textContent = label;
            const pips = document.createElement('span');
            pips.className = 'stat-pips';
            for (let i = 0; i < 5; i++) {
                const p = document.createElement('i');
                if (i < h.stats[key]) p.className = 'on';
                pips.appendChild(p);
            }
            row.append(l, pips);
            this.el.dockStats.appendChild(row);
        }
    }

    setDifficulty(id) {
        this.difficulties.forEach((d, i) => {
            const on = d.id === id;
            this.diffBtns[i].setAttribute('aria-checked', String(on));
            if (on) this.el.diffBlurb.textContent = d.blurb;
        });
    }

    /** Pin each champion's name above their head on the title screen. */
    placeHeroTags(camera, positions) {
        for (let i = 0; i < this.heroTagEls.length; i++) {
            tmpV.copy(positions[i]).project(camera);
            const x = (tmpV.x * 0.5 + 0.5) * this.viewW;
            const y = (-tmpV.y * 0.5 + 0.5) * this.viewH;
            const key = `${Math.round(x)},${Math.round(y)}`;
            const el = this.heroTagEls[i];
            if (el._key !== key) {
                el._key = key;
                el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
            }
        }
    }

    // ---------- HUD ----------
    showHud(on) {
        this.show(this.el.hud, on);
    }

    setHero(h) {
        document.documentElement.style.setProperty('--accent', h.accentColor);
        this.el.name.textContent = h.name;
        this.el.sigilLetter.textContent = h.name[0];
        this.el.artName.textContent = h.artName;
        this.cache = {};
    }

    setHealth(hp, maxHp) {
        const r = Math.max(0, Math.min(1, hp / maxHp));
        this.set('hp', Math.round(r * 500), () => {
            const t = `scaleX(${r.toFixed(3)})`;
            this.el.hp.style.transform = t;
            this.el.hpGhost.style.transform = t;
        });
        this.set('hpLow', r < 0.28 && r > 0, (low) => this.el.hpBar.classList.toggle('low', low));
    }

    /** The champion's power meter (Grace): `levels` segments of `max` each; a cast spends one full segment. */
    setValor(v, max, levels, cooling) {
        const r = Math.max(0, Math.min(1, v / (max * levels)));
        this.set('valor', Math.round(r * 400), () => {
            this.el.valor.style.transform = `scaleX(${r.toFixed(3)})`;
        });
        const level = Math.min(levels, Math.floor(v / max));
        this.set('valorLevel', level, (l) => {
            this.el.art.classList.toggle('ready', l >= 1);
            this.el.artLevel.textContent = ['', 'I', 'II', 'III'][l] || '';
        });
        this.set('valorCooling', Boolean(cooling), (c) => this.el.art.classList.toggle('cooling', c));
    }

    /** The archer's quiver: arrows left this chapter. Null hides it (the other champions carry none). */
    setArrows(n, max, stowed = false) {
        const away = Boolean(stowed) && n > 0;
        this.set('arrows', n === null ? 'none' : `${n}${away ? ' away' : ''}`, () => {
            this.show(this.el.arrows, n !== null);
            if (n === null) return;
            this.el.arrowsN.textContent = String(n);
            this.el.arrowsLabel.textContent = away ? 'arrows \u00b7 bow away' : 'arrows';
            this.el.arrows.classList.toggle('low', n > 0 && n <= Math.min(10, max * 0.2));
            this.el.arrows.classList.toggle('empty', n <= 0);
            this.el.arrows.classList.toggle('away', away);
        });
    }

    /**
     * Lives left, as pips. Those gained on the way are added to the ones the campaign began with, so there is no
     * most; when there are more than fit beside the name they are counted instead.
     * @param {number} begun how many the campaign began with: these are shown hollow once they are spent
     */
    setLives(n, begun) {
        this.set('lives', `${n}/${begun}`, () => {
            const counted = n > PIPS_MOST;
            this.el.lives.textContent = '';
            for (let i = 0; i < (counted ? 1 : Math.max(n, begun)); i++) {
                const p = document.createElement('i');
                if (i < n) p.className = 'on';
                this.el.lives.appendChild(p);
            }
            if (counted) this.el.lives.append(`\u00d7${n}`);
            this.el.lives.title = `Lives left: ${n}`;
        });
    }

    setScore(n) {
        this.set('score', n, (v) => { this.el.score.textContent = v.toLocaleString('en-US'); });
    }

    /** Everyone freed so far, and beside it this chapter's people one by one. */
    setCaptives(total, tally) {
        this.set('captives', total, (v) => { this.el.captives.textContent = String(v); });
        this.set('captivePips', `${tally.freed}/${tally.lost}/${tally.all}`, () => this.fillSouls(this.el.captivePips, tally));
    }

    /** One mark for each person: freed, carried off or still to be met, with a gap where "enough" is. */
    fillSouls(el, { all, need, freed, lost = 0 }) {
        el.textContent = '';
        el.title = all ? `${freed} freed in this chapter, ${need} needed` : '';
        for (let i = 0; i < all; i++) {
            const p = document.createElement('i');
            p.className = i < freed ? 'on' : i >= all - lost ? 'gone' : '';
            if (i === need - 1 && need < all) p.classList.add('enough');
            el.appendChild(p);
        }
    }

    /**
     * The plate of the slave wagon being fought over: the road it has left, its lock, and whether anybody is at
     * the door. Null, or a wagon no longer on the road, hides it.
     */
    setCaravan(car, heroX = 0) {
        const on = Boolean(car && car.rolling);
        this.set('wagon', on, () => this.show(this.el.wagon, on));
        // Out of the picture it is pointed to from the edge it lies beyond.
        const out = on ? car.outOfPicture : 0;
        this.set('wagonIsOff', out !== 0, (v) => this.show(this.el.wagonOff, v));
        if (!on) return;
        const el = this.el;
        this.set('wagonName', car.count, (n) => { el.wagonName.textContent = `Slave wagon \u00b7 ${n} inside`; });
        this.set('wagonAt', Math.round(Math.min(1, car.progress) * 500), (v) => {
            el.wagonMark.style.left = `${v / 5}%`;
            el.wagonDone.style.transform = `scaleX(${v / 500})`;
        });
        this.set('wagonClock', Math.max(0, Math.ceil(car.clock)), (s) => {
            el.wagonClock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
            el.wagon.classList.toggle('late', s <= 15);
        });
        this.set('wagonHeld', car.stall > 0, (v) => el.wagon.classList.toggle('held', v));
        const off = Math.round(car.x - heroX);
        const way = Math.abs(off) > 8 || out ? `${Math.abs(off)} m ${off < 0 ? 'behind' : 'ahead'}` : '';
        this.set('wagonRoad', car.stall > 0 ? car.stallWhy : way, (v) => { el.wagonRoad.textContent = v; });
        if (out) {
            this.set('wagonOff', out, (v) => el.wagonOff.classList.toggle('back', v < 0));
            this.set('wagonOffLate', car.clock <= 15, (v) => el.wagonOff.classList.toggle('late', v));
            this.set('wagonOffText', `Slave wagon ${Math.abs(off)} m`, (v) => { el.wagonOffText.textContent = v; });
        }
        const left = car.lock / car.lockMax;
        this.set('wagonLock', Math.round(left * 300), () => {
            el.wagonLock.style.transform = `scaleX(${left.toFixed(3)})`;
            if (left < 1) {
                el.wagon.classList.remove('struck');
                void el.wagon.offsetWidth;
                el.wagon.classList.add('struck');
            }
        });
        this.set('wagonGuarded', car.guarded, (v) => el.wagon.classList.toggle('guarded', v));
        this.set('wagonStatus', car.guarded ? 'Guarded' : out ? '' : 'Strike now', (v) => { el.wagonStatus.textContent = v; });
    }

    /**
     * A guard has hold of the hero: how near he is to breaking free (0-1), and how much of the time he has for
     * it is left (0-1), over his head. Null takes it away.
     */
    setGrip(got, left = 1, pos = null, camera = null) {
        const on = got !== null;
        this.set('grip', on, () => this.show(this.el.grip, on));
        if (!on) return;
        this.el.gripFill.style.transform = `scaleX(${Math.min(1, got).toFixed(3)})`;
        this.set('gripLate', left < 0.35, (v) => this.el.grip.classList.toggle('late', v));
        const v = this.project(pos, 2.75, camera);
        this.el.grip.style.left = `${((v.x * 0.5 + 0.5) * this.viewW).toFixed(1)}px`;
        this.el.grip.style.top = `${((-v.y * 0.5 + 0.5) * this.viewH).toFixed(1)}px`;
    }

    /** The chapter is won: how many of its people were freed, and what that earns. */
    showTally(tally) {
        const { freed, all, text, grade } = tally;
        this.el.tallyCount.textContent = `${freed} of ${all} freed`;
        this.fillSouls(this.el.tallyPips, { ...tally, lost: all - freed });
        this.el.tallyText.textContent = text;
        this.el.tally.className = `tally ${grade > 0 ? 'all' : grade < 0 ? 'few' : ''}`;
    }

    hideTally() {
        this.show(this.el.tally, false);
    }

    setStage(subtitle, title) {
        this.el.chapter.textContent = subtitle;
        this.el.stage.textContent = title;
    }

    /** @param {string} [color] CSS colour of this boss's bar (their magic's colour) */
    showBoss(name, epithet, color = '') {
        const b = this.el.boss;
        this.el.bossName.textContent = name;
        this.el.bossEpithet.textContent = epithet || '';
        if (color) b.style.setProperty('--boss-base', color);
        else b.style.removeProperty('--boss-base');
        b.classList.remove('hit', 'casting', 'enraged');
        clearTimeout(this.timers.bossCast);
        this.bossCast = '';
        this.bossRatio = 1;
        this.cache.boss = -1;
        this.cache.bossPhase = '';
        this.cache.bossStatus = null;
        this.setBossPhase(1, false);
        this.show(b, true);
    }

    setBossHealth(ratio) {
        const r = Math.max(0, Math.min(1, ratio));
        this.set('boss', Math.round(r * 600), () => {
            const t = `scaleX(${r.toFixed(3)})`;
            this.el.bossFill.style.transform = t;
            this.el.bossGhost.style.transform = t;
            // The frame jolts whenever a blow lands.
            if (r < this.bossRatio - 0.001) {
                const b = this.el.boss;
                b.classList.remove('hit');
                void b.offsetWidth;
                b.classList.add('hit');
            }
            this.bossRatio = r;
        });
    }

    /** Light one pip per phase reached; the plate turns red once the boss is enraged. */
    setBossPhase(phase, enraged = phase >= 3) {
        this.set('bossPhase', `${phase}${enraged ? 'e' : ''}`, () => {
            const pips = this.el.bossPhase.children;
            for (let i = 0; i < pips.length; i++) pips[i].classList.toggle('on', i < phase);
            this.el.boss.classList.toggle('enraged', enraged);
            this.bossEnraged = enraged;
            this.refreshBossStatus();
        });
    }

    /** Name the summons on the plate while it is being cast. */
    setBossCast(text, dur = 2.4) {
        clearTimeout(this.timers.bossCast);
        this.bossCast = text || '';
        this.el.boss.classList.toggle('casting', Boolean(text));
        this.refreshBossStatus();
        if (text) this.timers.bossCast = setTimeout(() => this.setBossCast(''), dur * 1000);
    }

    refreshBossStatus() {
        this.set('bossStatus', this.bossCast || (this.bossEnraged ? 'Enraged' : ''), (v) => { this.el.bossStatus.textContent = v; });
    }

    hideBoss() {
        clearTimeout(this.timers.bossCast);
        this.show(this.el.boss, false);
    }

    banner(text, { kicker = '', dur = 2.2, style = '' } = {}) {
        const b = this.el.banner;
        clearTimeout(this.timers.banner);
        clearTimeout(this.timers.bannerOut);
        b.className = `banner ${style}`;
        this.el.bannerKicker.textContent = kicker;
        this.el.bannerText.textContent = text;
        // Restart the entrance animation.
        void b.offsetWidth;
        this.timers.bannerOut = setTimeout(() => b.classList.add('out'), dur * 1000);
        this.timers.banner = setTimeout(() => b.classList.add('hidden'), dur * 1000 + 400);
    }

    objective(text, dur = 4) {
        clearTimeout(this.timers.objective);
        if (!text) {
            this.show(this.el.objective, false);
            return;
        }
        this.el.objective.textContent = text;
        this.show(this.el.objective, true);
        if (dur > 0) this.timers.objective = setTimeout(() => this.show(this.el.objective, false), dur * 1000);
    }

    setCombo(n) {
        this.set('combo', n, (v) => {
            this.show(this.el.combo, v >= 2);
            if (v >= 2) {
                this.el.comboN.textContent = String(v);
                this.el.combo.classList.remove('bump');
                void this.el.combo.offsetWidth;
                this.el.combo.classList.add('bump');
            }
        });
    }

    setAdvance(on) {
        this.set('advance', on, (v) => this.show(this.el.advance, v));
    }

    /** @param {string} [speaker] set when a boss is talking: the line is named and styled as a threat */
    subtitle(text, dur = 2.6, speaker = '') {
        const el = this.el.subtitle;
        clearTimeout(this.timers.subtitle);
        el.textContent = `“${text}”`;
        el.classList.toggle('boss-line', Boolean(speaker));
        if (speaker) {
            const who = document.createElement('span');
            who.className = 'speaker';
            who.textContent = speaker;
            el.prepend(who);
        }
        this.show(el, true);
        this.timers.subtitle = setTimeout(() => this.show(this.el.subtitle, false), dur * 1000);
    }

    // ---------- world-anchored elements ----------
    project(pos, yOffset, camera) {
        tmpV.set(pos.x, pos.y + yOffset, pos.z).project(camera);
        return tmpV;
    }

    popup(worldPos, text, cls, camera, yOffset = 2.1) {
        const v = this.project(worldPos, yOffset, camera);
        if (v.z > 1 || Math.abs(v.x) > 1.1) return;
        let el = this.popPool.pop();
        if (!el) {
            el = document.createElement('div');
            el.appendChild(document.createElement('span'));
            el.addEventListener('animationend', (ev) => {
                if (ev.target !== el) return;
                el.remove();
                this.popPool.push(el);
            });
        }
        el.className = `pop ${cls}`;
        el.firstChild.textContent = text;
        const x = (v.x * 0.5 + 0.5) * this.viewW + (Math.random() - 0.5) * 26;
        const y = (-v.y * 0.5 + 0.5) * this.viewH;
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        this.el.world.appendChild(el);
    }

    /** Health bars appear over an enemy only once it has been hurt. */
    updateBars(entities, camera) {
        for (const [ent, bar] of this.bars) {
            if (!entities.includes(ent)) {
                bar.el.remove();
                this.barPool.push(bar);
                this.bars.delete(ent);
            }
        }
        for (const ent of entities) {
            const hp = ent.hp;
            const maxHp = ent.maxHp || 1;
            const want = hp > 0 && hp < maxHp && !ent.isBoss;
            let bar = this.bars.get(ent);
            if (!want) {
                if (bar && bar.shown) {
                    bar.shown = false;
                    bar.el.style.display = 'none';
                }
                continue;
            }
            if (!bar) {
                bar = this.barPool.pop();
                if (!bar) {
                    const el = document.createElement('div');
                    const fill = document.createElement('i');
                    el.appendChild(fill);
                    bar = { el, fill };
                }
                bar.el.className = ent.role === 'mini_boss' ? 'wbar elite' : 'wbar';
                bar.ratio = -1;
                bar.key = '';
                bar.shown = false;
                this.bars.set(ent, bar);
                this.el.world.appendChild(bar.el);
            }
            const v = this.project(ent.pos, ent.barHeight || 2.35, camera);
            const visible = v.z < 1 && Math.abs(v.x) < 1.05;
            if (visible !== bar.shown) {
                bar.shown = visible;
                bar.el.style.display = visible ? '' : 'none';
            }
            if (!visible) continue;
            const x = Math.round((v.x * 0.5 + 0.5) * this.viewW);
            const y = Math.round((-v.y * 0.5 + 0.5) * this.viewH);
            const key = `${x},${y}`;
            if (key !== bar.key) {
                bar.key = key;
                bar.el.style.transform = `translate(${x}px, ${y}px)`;
            }
            const r = Math.round((hp / maxHp) * 56);
            if (r !== bar.ratio) {
                bar.ratio = r;
                bar.fill.style.transform = `scaleX(${(r / 56).toFixed(3)})`;
            }
        }
    }

    clearWorld() {
        for (const bar of this.bars.values()) bar.el.remove();
        this.bars.clear();
        this.el.world.textContent = '';
        this.popPool.length = 0;
        this.barPool.length = 0;
    }

    // ---------- dialog ----------
    showDialog(speaker, text) {
        this.el.dialogSpeaker.textContent = speaker;
        this.el.dialogText.textContent = text;
        this.show(this.el.dialog, true);
    }

    hideDialog() {
        this.show(this.el.dialog, false);
    }

    // ---------- chapter card ----------
    showChapter({ kicker, title, text, note = [] }) {
        this.el.chapterKicker.textContent = kicker;
        this.el.chapterTitle.textContent = title;
        this.el.chapterText.textContent = text;
        this.el.chapterNote.textContent = '';
        for (const line of note) {
            const p = document.createElement('span');
            p.textContent = line;
            this.el.chapterNote.appendChild(p);
        }
        this.el.chapterBtn.disabled = true;
        this.el.chapterFill.parentElement.style.visibility = 'visible';
        this.setChapterProgress(0);
        this.show(this.el.chapterScreen, true);
    }

    setChapterProgress(ratio) {
        this.el.chapterFill.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(3)})`;
    }

    chapterReady() {
        this.el.chapterFill.parentElement.style.visibility = 'hidden';
        this.el.chapterBtn.disabled = false;
        this.el.chapterBtn.focus({ preventScroll: true });
    }

    hideChapter() {
        this.show(this.el.chapterScreen, false);
    }

    // ---------- pause / settings ----------
    buildSettings({ onQuality, onSound, onVoice, onShake, onMusicVolume, onSfxVolume }) {
        this.el.qualitySeg.textContent = '';
        this.qualityBtns = QUALITY_OPTIONS.map(([id, label]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.textContent = label;
            b.addEventListener('click', () => onQuality(id));
            this.el.qualitySeg.appendChild(b);
            return b;
        });
        this.el.optSound.addEventListener('change', () => onSound(this.el.optSound.checked));
        this.el.optVoice.addEventListener('change', () => onVoice(this.el.optVoice.checked));
        this.el.optShake.addEventListener('change', () => onShake(this.el.optShake.checked));
        this.el.optMusicVol.addEventListener('input', () => onMusicVolume(this.el.optMusicVol.value / 100));
        this.el.optSfxVol.addEventListener('input', () => onSfxVolume(this.el.optSfxVol.value / 100, false));
        this.el.optSfxVol.addEventListener('change', () => onSfxVolume(this.el.optSfxVol.value / 100, true));
    }

    setSettings({ quality, activeQuality, renderStats, sound, voice, shake, musicVolume, sfxVolume }) {
        QUALITY_OPTIONS.forEach(([id], i) => this.qualityBtns[i].setAttribute('aria-checked', String(id === quality)));
        const { pixels, shown, native, samples } = renderStats;
        const smoothing = samples ? `${samples}× MSAA + FXAA` : 'FXAA';
        const preset = quality === 'auto' ? `Auto · ${activeQuality}` : activeQuality;
        const size = pixels !== shown ? `${pixels}, sharpened up to ${shown}` : native ? `${pixels}, full resolution` : pixels;
        this.el.qualityNote.textContent = `${preset} · ${size} · ${smoothing}`;
        this.el.optSound.checked = sound;
        this.el.optVoice.checked = voice;
        this.el.optShake.checked = shake;
        this.el.optMusicVol.value = String(Math.round(musicVolume * 100));
        this.el.optSfxVol.value = String(Math.round(sfxVolume * 100));
    }

    /** @param {'pause'|'settings'} mode settings-only hides the in-game actions */
    showPause(mode) {
        const settingsOnly = mode === 'settings';
        this.el.pauseTitle.textContent = settingsOnly ? 'Settings' : 'Paused';
        this.show(this.el.pauseActions, !settingsOnly);
        this.show(this.el.queueField, !settingsOnly);
        this.show(this.el.pauseClose, settingsOnly);
        this.show(this.el.pause, true);
        (settingsOnly ? this.el.pauseClose : this.el.resume).focus({ preventScroll: true });
    }

    hidePause() {
        this.show(this.el.pause, false);
    }

    // ---------- end ----------
    showEnd({ kicker, title, text, rating, stats, primaryLabel }) {
        this.el.endKicker.textContent = kicker;
        this.el.endTitle.textContent = title;
        this.el.endText.textContent = text;
        this.el.endRating.textContent = rating;
        this.el.endStats.textContent = '';
        for (const [label, value] of stats) {
            const row = document.createElement('div');
            const dt = document.createElement('dt');
            dt.textContent = label;
            const dd = document.createElement('dd');
            dd.textContent = value;
            row.append(dt, dd);
            this.el.endStats.appendChild(row);
        }
        this.el.endPrimary.textContent = primaryLabel;
        this.show(this.el.end, true);
        this.el.endPrimary.focus({ preventScroll: true });
    }

    hideEnd() {
        this.show(this.el.end, false);
    }
}
