/**
 * The scripture read at each night vigil, keyed by the chapter the warrior is about to enter.
 *
 * Text is the King James Version (public domain). A verse is a list of lines: each line is
 * written onto the scroll in turn, so break them where a reader would take a breath.
 * To change a verse, edit its lines and reference here; nothing else needs to know.
 */
export const VIGIL_SCRIPTURES = {
    // After the ashes of Ziklag: the word David himself was given before this very pursuit.
    negev: {
        lines: ['Pursue: for thou shalt surely', 'overtake them, and without fail', 'recover all.'],
        ref: '1 Samuel 30:8',
    },
    // Brook Besor, where the weary stayed behind.
    besor: {
        lines: ['They that wait upon the LORD', 'shall renew their strength;', 'they shall mount up with wings as eagles;', 'they shall run, and not be weary;', 'and they shall walk, and not faint.'],
        ref: 'Isaiah 40:31',
    },
    // The Thornwood and its trackers.
    thornwood: {
        lines: ['No weapon that is formed', 'against thee shall prosper.'],
        ref: 'Isaiah 54:17',
    },
    // The Night Pass, through the burial canyon.
    nightpass: {
        lines: ['Yea, though I walk through the valley', 'of the shadow of death,', 'I will fear no evil:', 'for thou art with me;', 'thy rod and thy staff they comfort me.'],
        ref: 'Psalm 23:4',
    },
    // The Hollow: no light but lamps, and ravines to leap.
    hollow: {
        lines: ['The LORD my God', 'will enlighten my darkness.', 'For by thee I have run through a troop;', 'and by my God have I leaped over a wall.'],
        ref: 'Psalm 18:28–29',
    },
    // The raiders' camp: four against a host.
    camp: {
        lines: ['In all these things', 'we are more than conquerors', 'through him that loved us.'],
        ref: 'Romans 8:37',
    },
    // The Warlord's hill fort.
    stronghold: {
        lines: ['The weapons of our warfare', 'are not carnal, but mighty through God', 'to the pulling down of strong holds.'],
        ref: '2 Corinthians 10:4',
    },
};

/** Read when a chapter has no verse of its own. */
export const VIGIL_FALLBACK = {
    lines: ['Be strong and of a good courage;', 'be not afraid, neither be thou dismayed:', 'for the LORD thy God is with thee', 'whithersoever thou goest.'],
    ref: 'Joshua 1:9',
};

export function scriptureFor(stageId) {
    return VIGIL_SCRIPTURES[stageId] || VIGIL_FALLBACK;
}
