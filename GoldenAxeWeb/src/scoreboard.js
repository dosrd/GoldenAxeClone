import { HighScores, formatTime, isLocal, serviceAddress } from './highScores.js';
import { DIFFICULTIES } from './stages.js';

/**
 * What the player sees of the high scores: the card that asks for a name before the first campaign, the table,
 * the two buttons on the title screen, and the line on the last card. What is behind them is in highScores.js.
 */

const $ = (id) => document.getElementById(id);
const BOARDS = [['freed', 'Slaves freed'], ['time', 'Fastest'], ['attacks', 'Fewest attacks']];

function ordinal(n) {
    const tens = n % 100;
    return n + ((tens < 11 || tens > 13) && ['', 'st', 'nd', 'rd'][n % 10] || 'th');
}

function storage() {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

export class Scoreboard {
    constructor() {
        this.scores = new HighScores({
            address: serviceAddress(window.location, document.querySelector('meta[name="high-scores"]')?.content),
            storage: storage(),
        });
        this.el = {
            player: $('btn-title-player'), playerLabel: $('title-player-label'), playerName: $('title-player-name'), titleBtn: $('btn-title-scores'),
            nameScreen: $('screen-name'), nameForm: $('name-form'), nameInput: $('name-input'), nameNote: $('name-note'),
            nameSave: $('name-save-label'), nameCancel: $('btn-name-cancel'),
            screen: $('screen-scores'), seg: $('scores-seg'), table: $('scores-table'), rows: $('scores-rows'), note: $('scores-note'),
            again: $('btn-scores-again'), close: $('btn-scores-close'),
            endBtn: $('btn-end-scores'), endNote: $('end-record'),
        };
        this.card = null;            // the one that is open
        this.then = null;            // what the player was about to do when asked for a name
        this.by = 'freed';
        this.asked = 0;
        this.sent = null;            // the last finished run, on its way

        this.tabs = BOARDS.map(([by, label]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.textContent = label;
            b.addEventListener('click', () => this.showTable(by));
            this.el.seg.appendChild(b);
            return b;
        });
        this.el.player.addEventListener('click', () => this.openName());
        this.el.titleBtn.addEventListener('click', () => this.openTable());
        this.el.endBtn.addEventListener('click', () => this.openTable());
        this.el.again.addEventListener('click', () => this.showTable(this.by));
        this.el.close.addEventListener('click', () => this.close());
        this.el.nameCancel.addEventListener('click', () => this.close());
        this.el.nameForm.addEventListener('submit', (e) => {
            e.preventDefault();
            this.saveName();
        });
        this.el.nameInput.addEventListener('input', () => this.nameNote());
        // A live game without high scores says nothing of them; played locally, the table explains why it is empty.
        // (The Android app is a page of its own phone, but nobody's workshop.)
        if (!this.scores.on && (window.Capacitor || !isLocal(window.location))) for (const b of [this.el.titleBtn, this.el.endBtn]) b.classList.add('hidden');
        this.refreshPlayer();
    }

    /** The title screen is up: say who is playing, and send what could not be sent before. */
    onTitle() {
        this.refreshPlayer();
        if (this.greeted) return;
        this.greeted = true;
        this.scores.greet();
        this.scores.sendWaiting();
    }

    refreshPlayer() {
        this.el.player.classList.toggle('hidden', !this.scores.on);
        this.el.playerLabel.textContent = this.scores.name ? 'Player' : 'Enter your name';
        this.el.playerName.textContent = this.scores.name;
        this.el.playerName.classList.toggle('hidden', !this.scores.name);
    }

    // ---- Cards -----------------------------------------------------------
    open(card) {
        this.card = card;
        card.classList.remove('hidden');
        for (const behind of [$('screen-title'), $('screen-end')]) behind.inert = true;
    }

    close() {
        if (!this.card) return;
        this.card.classList.add('hidden');
        this.card = null;
        this.then = null;
        for (const behind of [$('screen-title'), $('screen-end')]) behind.inert = false;
        document.activeElement?.blur();      // so that Enter goes back to meaning what the screen behind says it does
    }

    /**
     * @returns {boolean} whether the key is ours, and nobody else's. While a card is open all of them are: the game
     *          must not act on what is being typed. A button of ours that is in focus takes its own Enter and Space.
     */
    onKey(e) {
        if (!this.card) {
            return [this.el.player, this.el.titleBtn, this.el.endBtn].includes(e.target) && (e.code === 'Enter' || e.code === 'Space');
        }
        if (e.code === 'Escape') {
            e.preventDefault();
            this.close();
        } else if (e.code === 'Enter' && e.repeat) {
            e.preventDefault();              // still the press that opened the card
        }
        return true;
    }

    // ---- The player's name -----------------------------------------------
    /**
     * Before a campaign: the high scores need a name. Where there are none, as in play on this computer, nobody is asked.
     * @param {() => void} then what to go on with once there is one
     * @returns {boolean} whether the player is being asked
     */
    askName(then) {
        if (!this.scores.on || this.scores.name) return false;
        this.openName(then);
        return true;
    }

    openName(then = null) {
        this.then = then;
        this.el.nameSave.textContent = then ? 'Begin' : 'Save';
        this.el.nameInput.value = this.scores.name;
        this.nameNote();
        this.open(this.el.nameScreen);
        this.el.nameInput.focus({ preventScroll: true });
        this.el.nameInput.select();
    }

    nameNote(problem = '') {
        this.el.nameNote.textContent = problem || '2 to 16 letters, figures or spaces';
        this.el.nameNote.classList.toggle('problem', Boolean(problem));
        this.el.nameInput.setAttribute('aria-invalid', String(Boolean(problem)));
    }

    saveName() {
        if (!this.scores.setName(this.el.nameInput.value)) {
            this.nameNote(this.el.nameInput.value.trim() ? 'That name cannot be used. 2 to 16 letters, figures or spaces' : 'Enter a name to begin');
            this.el.nameInput.focus();
            return;
        }
        const { then } = this;
        this.refreshPlayer();
        this.close();
        if (then) then();
    }

    // ---- The table -------------------------------------------------------
    openTable() {
        this.open(this.el.screen);
        this.el.close.focus({ preventScroll: true });
        this.showTable(this.by);
    }

    async showTable(by) {
        const asked = ++this.asked;
        const { el } = this;
        this.by = by;
        BOARDS.forEach(([id], i) => this.tabs[i].setAttribute('aria-checked', String(id === by)));
        const say = (text, again = false) => {
            el.note.textContent = text;
            el.note.classList.toggle('hidden', !text);
            el.again.classList.toggle('hidden', !again);
        };
        el.seg.classList.toggle('hidden', !this.scores.on);
        el.table.classList.add('hidden');
        if (!this.scores.on) {
            say('High scores are kept in the live game only. Nothing is saved while you play on this computer.');
            return;
        }
        say('Reading the high scores…');
        try {
            const rows = await this.scores.table(by);
            if (asked !== this.asked) return;
            this.fill(rows, by);
            el.table.classList.toggle('hidden', !rows.length);
            say(rows.length ? '' : 'Nobody has finished the campaign yet. Yours could be the first name here.');
        } catch (err) {
            if (asked !== this.asked) return;
            console.warn('The high scores could not be read:', err.message);
            say('The high scores could not be reached.', true);
        }
    }

    fill(rows, by) {
        this.el.table.dataset.by = by;
        this.el.rows.textContent = '';
        rows.forEach((r, i) => {
            const tr = document.createElement('tr');
            tr.classList.toggle('mine', r.player === this.scores.player.id);
            tr.classList.toggle('apart', i > 0 && r.rank > rows[i - 1].rank + 1);      // the player's own, from further down
            const cells = [
                ['rank', r.rank], ['who', r.name], ['freed', `${r.freed} of ${r.captives}`], ['time', formatTime(r.timeMs)],
                ['attacks', Number(r.attacks).toLocaleString('en-US')], ['difficulty', DIFFICULTIES.find((d) => d.id === r.difficulty)?.name || ''],
            ];
            for (const [cls, text] of cells) {
                const td = document.createElement('td');
                td.className = cls;
                td.textContent = text;
                tr.appendChild(td);
            }
            this.el.rows.appendChild(tr);
        });
    }

    // ---- A finished campaign ---------------------------------------------
    /** The last chapter is won. @param {object|null} run see HighScores.finish; null when it does not count */
    finish(run) {
        this.sent = run && this.scores.finish(run);
    }

    /** The line on the last card: what became of the run. */
    async showResult(won) {
        const { endNote } = this.el;
        const { sent } = this;
        endNote.classList.toggle('hidden', !won || !this.scores.on);
        if (!won || !this.scores.on) return;
        if (!sent) {
            endNote.textContent = 'Only a campaign begun at Chapter I enters the high scores.';
            return;
        }
        endNote.textContent = 'Sending your run to the high scores…';
        const at = await sent;
        if (sent !== this.sent) return;
        endNote.textContent = at
            ? `${this.scores.name}, you stand ${ordinal(at.freed)} for slaves freed, ${ordinal(at.time)} for time and ${ordinal(at.attacks)} for fewest attacks.`
            : 'The high scores could not be reached. Your run is kept in this browser and sent the next time you open the game.';
    }
}
