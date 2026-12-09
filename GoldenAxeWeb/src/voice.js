/**
 * Local Pre-Generated Studio Voice Engine (Zero Browser TTS, Zero Realtime LLM!):
 * - Plays pre-generated realistic angry neural .wav clips from assets/voices/{ax,tyris,gilius}/
 * - Smart local battle logic selects context-matched lines without back-to-back repeats
 * - Displays synced fantasy speech bubble over the hero's head
 */
export class HeroVoiceEngine {
    constructor(onBubble) {
        this.onBubble = onBubble;
        this.enabled = true;
        this.manifest = null;
        this.audioCache = new Map();
        this.activeAudio = null;
        this.lastSpokeAt = 0;
        this.recentFiles = [];

        this.loadManifest();
    }

    async loadManifest() {
        try {
            const resp = await fetch('assets/voices/manifest.json');
            if (resp.ok) {
                this.manifest = await resp.json();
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
        return this.enabled;
    }

    getAudio(url) {
        let a = this.audioCache.get(url);
        if (!a) {
            a = new Audio(url);
            a.preload = 'auto';
            a.volume = 0.92;
            this.audioCache.set(url, a);
        }
        return a;
    }

    /**
     * Local battle-logic voice selector: picks the right hero's realistic angry .wav
     * clip for the current combat event without repeating recent clips or overlapping.
     */
    trigger(heroDef, event, { combo = 0, enemiesLeft = 1, priority = false } = {}) {
        if (!this.enabled || !heroDef || !this.manifest) return;

        const now = performance.now();
        const minGap = priority ? 2100 : 4100;
        if (now - this.lastSpokeAt < minGap) return;

        // Avoid cutting off a line that's still playing unless high-priority special event
        if (this.activeAudio && !this.activeAudio.paused && !this.activeAudio.ended) {
            if (!priority) return;
            this.activeAudio.pause();
            this.activeAudio.currentTime = 0;
        }

        // Natural casual combat cadence on ordinary hits
        if (!priority && event === 'hit' && combo < 3 && Math.random() > 0.42) return;

        const heroBank = this.manifest[heroDef.id] || this.manifest.ax;
        if (!heroBank) return;

        // Local tactical event routing (e.g., high combo can also pull celebratory kill brags)
        let pool = heroBank[event] || heroBank.hit || [];
        if (event === 'hit' && combo >= 5 && heroBank.kill) {
            pool = [...pool, ...heroBank.kill];
        }
        if (!pool.length) return;

        const fresh = pool.filter((item) => !this.recentFiles.includes(item.file));
        const pick = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length ? fresh.length : pool.length))];

        this.recentFiles.push(pick.file);
        if (this.recentFiles.length > 6) this.recentFiles.shift();
        this.lastSpokeAt = now;

        if (this.onBubble) this.onBubble(pick.text);

        try {
            const audio = this.getAudio(pick.file);
            audio.currentTime = 0;
            this.activeAudio = audio;
            audio.play().catch(() => {});
        } catch {
            // Ignore autoplay restriction before first user gesture
        }
    }
}
