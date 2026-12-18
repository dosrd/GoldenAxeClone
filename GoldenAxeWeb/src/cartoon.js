import { HEROES } from './stages.js';
import { CALLS } from './prologueWords.js';

/**
 * The opening as a drawn film: one silent picture file in assets/film, and here what is heard and read along with it.
 *
 * The picture is cut to the lengths given in `drawnShots` (see tools/film-cut), so where a shot grows or shrinks here
 * the film has to be cut again. The clock of the film is the picture's own: where the picture stalls, the words and the
 * sounds wait for it. Without a drawn film, or where its picture will not come, the opening is played in 3D (prologue.js).
 */

/** The name of the drawn film in assets/film. Empty: the opening is played in 3D. */
const FILM = 'opening';
const PATIENCE = 15000;         // ms the picture has to come, before the opening is played in 3D instead

/**
 * Which drawn film is to be shown. ?film=name shows another one in assets/film, and ?film=3d the one in 3D.
 * @param {URLSearchParams} query
 * @returns {string} empty when it is to be the 3D one
 */
export function filmName(query) {
    const name = query.get('film') ?? FILM;
    return name !== '3d' && /^[\w-]+$/.test(name) ? name : '';
}

/** The picture itself: a film that fills the window, behind the bars and the words. */
export class Cartoon {
    /**
     * @param {string} name of the film
     * @param {HTMLElement} root the opening's own element
     * @param {() => void} lost what to do when the picture breaks off half-way
     */
    constructor(name, root, lost) {
        this.lost = lost;
        this.started = false;
        const v = this.video = document.createElement('video');
        v.className = 'prologue-film';
        v.muted = v.playsInline = true;          // a film without a sound of its own may always start
        v.disablePictureInPicture = v.disableRemotePlayback = true;
        v.preload = 'auto';
        v.src = `assets/film/${name}.mp4`;
        // An Android app shows a play sign of its own in place of a film that has not begun, unless it is given a picture.
        if (window.Capacitor) v.poster = `assets/film/${name}.webp`;
        root.prepend(v);
        v.addEventListener('error', () => { if (this.started) this.lost(); });
        // Nothing is drawn while nobody is looking; the film waits as well.
        this.onHide = () => { if (this.started) this.run(!document.hidden); };
        document.addEventListener('visibilitychange', this.onHide);
    }

    /** @returns {Promise<boolean>} whether the first picture is there to be shown */
    ready() {
        const v = this.video;
        return new Promise((done) => {
            if (v.readyState >= 2) return done(true);
            const late = setTimeout(() => done(false), PATIENCE);
            for (const [name, ok] of [['loadeddata', true], ['error', false]]) {
                v.addEventListener(name, () => { clearTimeout(late); done(ok); }, { once: true });
            }
            return undefined;
        });
    }

    start() {
        this.started = true;
        this.run(true);
    }

    run(on) {
        if (on) this.video.play().catch(() => { if (this.started && !document.hidden) this.lost(); });
        else this.video.pause();
    }

    /** Seconds into the film. Once it has run out there is nothing left to wait for. */
    get now() {
        return this.video.ended ? Infinity : this.video.currentTime;
    }

    dispose() {
        const v = this.video;
        this.started = false;
        document.removeEventListener('visibilitychange', this.onHide);
        v.pause();
        v.removeAttribute('src');
        v.load();                                // lets go of the file and the decoder
        v.remove();
    }
}

/**
 * What is heard and read, shot by shot, under the same names and for the same time as in the cut of the picture.
 * @param {object} P the Prologue
 */
export function drawnShots(P) {
    const sound = (pan = 0) => P.game.sound.at(pan);
    const dark = (on) => P.el.root.classList.toggle('dark', on);
    const shots = [
        { name: 'gate', len: Infinity },

        // -- A morning in Ziklag ------------------------------------------------
        {
            name: 'home', len: 7.2, tells: ['home', 0.6],
            run: () => {
                P.atWork();
                if (P.once('by', 5.7)) P.el.by.classList.remove('shown');
            },
        },
        { name: 'well', len: 4.8, tells: ['away', 0.3], run: () => P.atWork() },
        {
            name: 'guard', len: 6.1, tells: ['guard', 0.15],
            run: () => {
                if (P.once('one', 1.38) || P.once('two', 3.02)) sound().playSlash(false);
                if (P.once('horn', 3.4)) {
                    sound(-0.5).playWarHorn();
                    P.lyre.stop(0.5);
                    P.caption('');
                }
            },
        },

        // -- The raid -----------------------------------------------------------
        {
            name: 'horde', len: 4.2, tells: ['horde', 0.35],
            set: () => P.game.sound.startBgm('boss'),
            run: (t) => {
                if (P.once('horn', 2.8)) sound(-0.3).playWarHorn();
                P.hoofbeat(t, 0.6);
            },
        },
        {
            name: 'road', len: 4.0,
            set: () => {
                P.cries(0.8);
                P.game.sound.setAmbience('fire');
            },
            run: (t) => {
                P.hoofbeat(t, 1);
                if (P.once('neigh', 1.2)) sound(-0.4).playHorse();
            },
        },
        {
            name: 'boy', len: 4.3,
            run: () => {
                if (P.once('rear', 0.74)) sound(-0.2).playHorse();
                if (P.once('fire', 0.95)) sound(0.1).playMagic('fire');
                if (P.once('lost', 3.1)) P.game.finale.thud(0.22, 0.1);       // the wooden sword in the dust
            },
        },
        {
            name: 'burned', len: 4.8, tells: ['burned', 0.7],
            run: (t) => {
                P.hoofbeat(t, 0.6);
                if (P.once('neigh', 0)) sound(0.3).playHorse();
                if (P.once('fall', 2.4)) P.tumble(-0.4, 0.7);                 // the rider's horse goes through the jars at the well
            },
        },
        {
            name: 'carried', len: 7.2, tells: ['carried', 0.35],
            run: () => {
                if (P.once('creak', 0.3)) sound(-0.5).playWagonCreak();
                if (P.once('creak2', 2.6)) sound(0).playWagonCreak();
                if (P.once('fall', 4.9)) P.tumble(0.15);
                if (P.once('quiet', 5.2)) P.stopCries(1.6);
            },
        },

        // -- The third day: first the dark, with nothing on it but the words ------
        {
            name: 'third', len: 5.9,
            set: () => {
                dark(true);
                P.stopCries(1.2);
                P.game.sound.stopBgm();
                P.game.sound.setAmbience('wind');
            },
            run: () => {
                if (P.once('told', 0.7)) {
                    P.el.told.textContent = P.narrate('third');
                    P.el.told.classList.add('shown');
                }
                if (P.once('untold', 5.0)) P.el.told.classList.remove('shown');
            },
        },
        {
            name: 'found', len: 10.2,
            set: () => {
                dark(false);
                P.lyre.play('ashes', 0.95);
            },
        },
        { name: 'ash', len: 4.8, tells: ['ash', 0.6], set: () => P.game.sound.startBgm('vigil') },
        { name: 'wept1', len: 4.2, tells: ['wept', 0.35] },
        { name: 'wept2', len: 4.1, stillTold: true },
        {
            name: 'rise', len: 6.3,
            run: () => {
                if (P.once('say', 1.7)) {
                    P.say('They took our people. We take them back.', 'start_0a.mp3');
                    P.game.sound.startBgm('wilderness');
                }
                if (P.once('said', 4.75)) P.caption('');
                if (P.once('call', 5.1)) P.say('Deborah.', CALLS.tirza.call);
            },
        },

        // -- He calls them: the first name is heard while we still see him -------
        ...Object.entries(CALLS).map(([id, { call, answer, file, len }], i) => {
            const late = i ? 0.7 : 0;
            return {
                name: `call-${id}`, len: +(len + late).toFixed(2),
                set: () => P.nameCard(HEROES.find((h) => h.id === id)),
                run: () => {
                    if (i && P.once('call', 0.12)) P.speak(`kael/${call}`);
                    if (P.once('answer', 0.5 + late)) P.say(answer, file, id);
                    if (P.once('draw', 0.66 + late)) sound().playSlash(true);
                },
            };
        }),
        {
            name: 'vow', len: 9.8,
            set: () => P.nameCard(null),
            run: () => {
                if (P.once('music', 0.1)) P.game.sound.startBgm('triumph');
                if (P.once('vow', 0.35)) P.say('Stand with me. We will overtake them, and we will bring back all that was lost.', 'vow.mp3');
                if (P.once('onme', 6.1)) P.say('On me. We end this.', 'start_1b.mp3');
                if (P.once('arms', 6.7)) for (const pan of [-0.4, 0, 0.4]) sound(pan).playSlash(false);
                if (P.once('horn', 8.4)) P.game.sound.playWarHorn();
                if (P.once('dark', 9.2)) dark(true);
            },
        },
        { name: 'lesson', len: Infinity, set: () => P.teach() },
    ];
    let from = 0;
    for (const shot of shots) {
        shot.from = from;                        // seconds into the picture
        if (shot.len < Infinity) from += shot.len;
    }
    return shots;
}
