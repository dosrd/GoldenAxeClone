/** What a player may be called. The game and the high score service (backend/) both go by this. */
export const NAME_MIN = 2;
export const NAME_MAX = 16;

// Letters of any script, figures, and the few marks names have in them.
const ALLOWED = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.'’-]*$/u;

/** @returns {string} the name tidied up, or '' when it cannot be used */
export function cleanName(text) {
    if (typeof text !== 'string') return '';
    const name = text.normalize('NFC').trim().replace(/\s+/g, ' ');
    const length = [...name].length;
    return length >= NAME_MIN && length <= NAME_MAX && ALLOWED.test(name) ? name : '';
}
