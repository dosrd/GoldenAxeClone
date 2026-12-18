/**
 * Hero battle barks: plays recorded clips listed in assets/voices/manifest.json
 * (keyed by hero id, then by combat event) and hands the matching text to the
 * HUD as a subtitle. Each line has more than one recorded take; the same words
 * are never spoken twice in a row, and never over a line that is still playing.
 *
 * Stage bosses speak on a second channel (manifest key `bosses`, then boss voice
 * id, then intro | taunt | enrage | gloat). A boss line silences the hero, and the
 * hero stays quiet until it has finished, so the two never talk over each other.
 * The narrator and the opening film speak there as well: see `tell`.
 */

/** Moments a hero meets only with words of his own: one with nothing recorded for them stays quiet, rather than give a battle cry. */
const OWN_WORDS_ONLY = new Set(['select', 'wagon', 'freed']);

export class HeroVoiceEngine {
    constructor(onSubtitle) {
        this.onSubtitle = onSubtitle;
        this.enabled = true;
        this.manifest = null;
        this.audioCache = new Map();
        this.activeAudio = null;
        this.lastSpokeAt = 0;
        this.recentTexts = [];
        this.bossAudio = null;
        this.lastBossText = '';

        this.loadManifest();
    }

    async loadManifest() {
        try {
            const resp = await fetch('assets/voices/manifest.json');
            if (resp.ok) {
                this.manifest = await resp.json();
                this.preloadSelect();
            }
        } catch (err) {
            console.warn('Could not load voice manifest:', err);
        }
    }

    toggle() {
        this.enabled = !this.enabled;
        if (!this.enabled && this.activeAudio) {
            this.activeAudio.pause();
            this.activeAudio.currentTime = 0;
            this.activeAudio = null;
        }
        if (!this.enabled) this.stopBoss();
        return this.enabled;
    }

    bossSpeaking() {
        const a = this.bossAudio;
        return Boolean(a && !a.paused && !a.ended);
    }

    heroSpeaking() {
        const a = this.activeAudio;
        return Boolean(a && !a.paused && !a.ended);
    }

    /**
     * Somebody who has no part in the fight speaks: the narrator, or the people of the opening film. The hero is
     * silent meanwhile, as he is for a boss. The words are the caller's to show.
     * @param {string} file the recording
     */
    tell(file) {
        if (!this.enabled) return;
        this.stopBoss();
        if (this.heroSpeaking()) {
            this.activeAudio.pause();
            this.activeAudio.currentTime = 0;
        }
        const audio = this.bossAudio = this.getAudio(file);
        try {
            audio.currentTime = 0;
            audio.play().catch(() => {});
        } catch {
            // It can be read, if it cannot be heard.
        }
    }

    stopBoss() {
        const a = this.bossAudio;
        if (!a) return;
        a.onended = null;
        a.pause();
        a.currentTime = 0;
        this.bossAudio = null;
    }

    /** Fetch a boss's lines as the fight begins so the first taunt is not late. */
    preloadBoss(voiceId) {
        const bank = this.manifest && this.manifest.bosses && this.manifest.bosses[voiceId];
        if (!bank) return;
        for (const pool of Object.values(bank)) {
            for (const item of pool) this.getAudio(item.file).load();
        }
    }

    /**
     * A boss speaks.
     * @param {string} voiceId key under `bosses` in the manifest
     * @param {string} event intro | taunt | enrage | gloat
     * @param {string} speaker name shown with the subtitle
     * @param {object} [o]
     * @param {boolean} [o.force] cut off the boss's own line if one is playing
     * @param {Function} [o.onEnd] called once the line has finished
     * @returns {boolean} whether a line was started
     */
    speakBoss(voiceId, event, speaker, { force = false, onEnd = null } = {}) {
        if (!this.enabled || !this.manifest) return false;
        const bank = this.manifest.bosses && this.manifest.bosses[voiceId];
        const pool = bank && bank[event];
        if (!pool || !pool.length) return false;
        if (this.bossSpeaking()) {
            if (!force) return false;
            this.stopBoss();
        }
        if (this.heroSpeaking()) {
            this.activeAudio.pause();
            this.activeAudio.currentTime = 0;
        }

        const fresh = pool.filter((item) => item.text !== this.lastBossText);
        const from = fresh.length ? fresh : pool;
        const pick = from[Math.floor(Math.random() * from.length)];
        this.lastBossText = pick.text;

        const audio = this.getAudio(pick.file);
        audio.volume = 1.0;
        const length = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 1.2 + pick.text.length * 0.065;
        if (this.onSubtitle) this.onSubtitle(pick.text, speaker, length + 0.6);

        const done = () => {
            audio.onended = null;
            if (this.bossAudio === audio) this.bossAudio = null;
            if (onEnd) onEnd();
        };
        this.bossAudio = audio;
        audio.onended = done;
        try {
            audio.currentTime = 0;
            // Refused playback (no user gesture yet) still shows the subtitle.
            audio.play().catch(() => { if (audio.onended === done) done(); });
        } catch {
            done();
        }
        return true;
    }

    /** The lines heroes speak when picked on the title screen are fetched up front, so the first pick is not late. */
    preloadSelect() {
        for (const [id, bank] of Object.entries(this.manifest || {})) {
            if (id === 'bosses' || !bank.select) continue;
            for (const item of bank.select) this.getAudio(item.file).load();
        }
    }

    /**
     * Fetch a hero's lines for an event before they are wanted.
     * @returns {string} the words of the first of them, or '' if the hero has none
     */
    preload(heroId, event) {
        const pool = this.manifest?.[heroId]?.[event];
        if (!pool || !pool.length) return '';
        for (const item of pool) this.getAudio(item.file).load();
        return pool[0].text;
    }

    getAudio(url) {
        let a = this.audioCache.get(url);
        if (!a) {
            a = new Audio(url);
            a.preload = 'auto';
            a.volume = 0.9;
            this.audioCache.set(url, a);
        }
        return a;
    }

    /**
     * Speak a line for a combat event, if the hero has something to say.
     * @param {object} heroDef the hero (its `id` selects the voice bank)
     * @param {string} event select | start | hit | kill | hurt | block | magic | whirlwind | boss | ready
     *   | wagon (a slave wagon's fight begins) | freed (its people come out)
     * @param {object} [o]
     * @param {boolean} [o.interrupt] speak now, over whatever hero line is playing and however recent the last one
     *   was: for the title screen, where each newly picked hero answers at once
     * @param {boolean} [o.insist] a line that has to be heard: it waits for the hero to finish the line he is speaking,
     *   instead of cutting him off or being lost, and then goes however recent that line was
     */
    trigger(heroDef, event, { combo = 0, priority = false, interrupt = false, insist = false } = {}) {
        if (!this.enabled || !heroDef || !this.manifest) return;
        if (this.bossSpeaking()) return;

        const bank = this.manifest[heroDef.id];
        if (!bank) return;
        let pool = bank[event] || (OWN_WORDS_ONLY.has(event) ? [] : bank.hit) || [];
        if (event === 'hit' && combo >= 5 && bank.kill) pool = [...pool, ...bank.kill];
        if (!pool.length) return;

        if (insist && !interrupt) {
            if (this.heroSpeaking()) {
                const asked = performance.now();
                // Late is still worth saying; much later it no longer fits what is happening.
                this.activeAudio.addEventListener('ended', () => {
                    if (performance.now() - asked < 6000) this.trigger(heroDef, event, { combo, priority, interrupt: true });
                }, { once: true });
                return;
            }
            interrupt = true;
        }

        const now = performance.now();
        const minGap = priority ? 2100 : 4100;
        if (!interrupt && now - this.lastSpokeAt < minGap) return;

        // Never talk over a line that is still playing unless this one matters more.
        if (this.heroSpeaking()) {
            if (!priority && !interrupt) return;
            this.activeAudio.pause();
            this.activeAudio.currentTime = 0;
        }

        // Ordinary hits only draw a remark now and then.
        if (!priority && event === 'hit' && combo < 3 && Math.random() > 0.42) return;

        const fresh = pool.filter((item) => !this.recentTexts.includes(item.text));
        // a short pool (the three lines for being picked) runs out of fresh lines: still never the same one twice running
        const last = this.recentTexts[this.recentTexts.length - 1];
        const notLast = pool.filter((item) => item.text !== last);
        const from = fresh.length ? fresh : notLast.length ? notLast : pool;
        const pick = from[Math.floor(Math.random() * from.length)];

        this.recentTexts.push(pick.text);
        if (this.recentTexts.length > 5) this.recentTexts.shift();
        this.lastSpokeAt = now;

        if (this.onSubtitle) this.onSubtitle(pick.text);

        try {
            const audio = this.getAudio(pick.file);
            audio.currentTime = 0;
            this.activeAudio = audio;
            audio.play().catch(() => {});
        } catch {
            // Playback can be refused before the first user gesture; the subtitle still shows.
        }
    }
}
