/**
 * What the game's page gets from the window it is in: a way out (Quit, on the title screen and in the pause), and
 * a line about the whole screen in the list of controls. The game itself knows nothing of it and is not changed.
 */
const { ipcRenderer } = require('electron');

const button = (text, cls, parent) => {
    if (!parent) return null;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    parent.appendChild(b);
    return b;
};

window.addEventListener('DOMContentLoaded', () => {
    for (const b of [button('Quit', 'btn btn-ghost', document.querySelector('.title-actions')), button('Quit game', 'btn', document.getElementById('pause-actions'))]) {
        if (b) b.addEventListener('click', () => ipcRenderer.send('quit'));
    }

    const keys = document.querySelector('.controls .keys');
    if (keys) {
        const row = document.createElement('div');
        row.innerHTML = '<dt><kbd>F11</kbd> / <kbd>Alt</kbd>+<kbd>Enter</kbd></dt><dd></dd>';
        keys.appendChild(row);
        const say = (full) => { row.lastChild.textContent = full ? 'Play in a window' : 'Fill the whole screen'; };
        say(true);
        ipcRenderer.on('fullscreen', (e, full) => say(full));
    }

    // Which graphics chip the game was given: the first thing to know when it is slow on somebody's computer.
    try {
        const gl = document.createElement('canvas').getContext('webgl2');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        ipcRenderer.send('graphics', gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none: WebGL 2 is not to be had');
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (err) {
        ipcRenderer.send('graphics', `could not be asked: ${err.message}`);
    }
});
