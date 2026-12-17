/**
 * What is said in the opening, whichever way it is shown: as the 3D film (prologue.js) or as the drawn one (cartoon.js).
 * The recordings are in assets/voices/v2.
 */

/** What the narrator tells; the recordings have the same names. The last two belong to the practice. */
export const TOLD = {
    home: 'Ziklag, on the edge of the Negev. For a year and four months it had been home.',
    away: 'David and his men were away, and their families kept the tents.',
    guard: 'The youngest of them stood guard with a wooden sword.',
    horde: 'Then the Horde came over the hills.',
    burned: 'They burned every tent.',
    carried: 'And they carried everyone away.',
    third: 'On the third day, David and his men came home.',
    ash: 'There was nothing left but ash.',
    wept: 'They lifted up their voice and wept, until they had no more power to weep.',
    picking: 'Some of the Horde are still picking through the ashes.',
    go: 'Now go and bring them back.',
};

/** The four David calls: his calling of the name, the answer and the recording of it, and how long that takes. */
export const CALLS = {
    tirza: { call: 'call_deborah.mp3', answer: 'My blade is yours. Say the word.', file: 'select_1a.mp3', len: 3.7 },
    boran: { call: 'call_adino.mp3', answer: 'Shield up. I am ready.', file: 'select_1a.mp3', len: 2.9 },
    lyra: { call: 'call_ruth.mp3', answer: 'My bow is strung. Lead the way.', file: 'select_1a.mp3', len: 3.5 },
    jael: { call: 'call_jael.mp3', answer: 'I have their trail.', file: 'start_0a.mp3', len: 2.6 },
};
