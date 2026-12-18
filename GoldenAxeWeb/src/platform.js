/**
 * Whether the game is in somebody's hands: a phone or a tablet, played with the thumbs. Then there are buttons on the
 * screen (touch.js), and the graphics start from the Mobile setting. ?touch=1 and ?touch=0 say it for a test.
 */
function inHand() {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    const said = new URLSearchParams(window.location?.search || '').get('touch');
    if (said !== null) return said !== '0';
    if (window.Capacitor) return true;          // the Android app: some phones pass their pen off as a mouse
    return window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(hover: none)').matches;
}

export const TOUCH = inHand();
