/**
 * Battle Axe in a window of its own: the same game as in the browser, with nothing between it and the player but
 * this file. It is made for Windows; `npm start` runs it on the computer it is built on, to try it out.
 *
 * The game's files are served to it under an address of its own (game://battleaxe/), so that it can load its
 * modules and its film as it does from a web server, and so that what it saves is found again the next time.
 * What goes wrong is written to log.txt, beside what the game saves.
 *
 *   --windowed       start in a window, whatever was chosen the last time
 *   --profile=DIR    keep what is saved, and the log, in DIR
 *   --debug          F12 opens the browser's tools
 */
const { app, BrowserWindow, Menu, ipcMain, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SCHEME = 'game', HOME = `${SCHEME}://battleaxe/`;
const asked = process.argv.slice(1);
const said = (name) => asked.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
const GAME = app.isPackaged ? path.join(process.resourcesPath, 'www') : path.join(__dirname, '..', 'www');

if (said('--profile')) app.setPath('userData', path.resolve(said('--profile')));
const KEPT = path.join(app.getPath('userData'), 'window.json'), LOG = path.join(app.getPath('userData'), 'log.txt');

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
// A laptop with two graphics chips is to use the strong one.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.setAppUserModelId('com.battleaxe.ziklag');

function note(...words) {
    try {
        fs.appendFileSync(LOG, `${new Date().toISOString().slice(11, 19)} ${words.join(' ')}\n`);
    } catch { /* a log that cannot be written is no reason to stop */ }
}

function kept() {
    try {
        return JSON.parse(fs.readFileSync(KEPT, 'utf8'));
    } catch {
        return {};
    }
}

/** @type {BrowserWindow | null} */
let win = null;

function open() {
    const full = asked.includes('--windowed') ? false : kept().fullscreen !== false;
    win = new BrowserWindow({
        width: 1280, height: 720, minWidth: 960, minHeight: 540, center: true, show: false,
        ...(full ? { fullscreen: true } : {}),         // said as "false", a Mac takes it for "never"
        backgroundColor: '#0b0a09', title: 'Battle Axe', icon: path.join(__dirname, 'icon.png'),
        webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    const page = win.webContents;
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { win = null; });
    for (const [event, on] of [['enter-full-screen', true], ['leave-full-screen', false]]) {
        win.on(event, () => {
            page.send('fullscreen', on);
            if (!asked.includes('--windowed')) fs.writeFile(KEPT, JSON.stringify({ fullscreen: on }), () => {});
        });
    }

    // F11 or Alt+Enter: the whole screen, or a window. The game has Escape for its pause.
    page.on('before-input-event', (e, key) => {
        if (key.type !== 'keyDown' || key.isAutoRepeat) return;
        if (key.key === 'F11' || (key.key === 'Enter' && key.alt)) {
            e.preventDefault();
            win.setFullScreen(!win.isFullScreen());
        } else if (key.key === 'F12' && asked.includes('--debug')) page.toggleDevTools();
    });
    // It shows the game and nothing else. A link out of the game (its privacy policy) opens in the player's own browser.
    page.on('will-navigate', (e, url) => { if (!url.startsWith(HOME)) e.preventDefault(); });
    page.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://')) shell.openExternal(url);
        return { action: 'deny' };
    });

    page.on('console-message', ({ level, message, sourceId, lineNumber }) => {
        if (level === 'error' || level === 'warning') note(level, message.slice(0, 600), sourceId ? `(${sourceId.replace(HOME, '')}:${lineNumber})` : '');
    });
    page.on('did-fail-load', (e, code, why, url) => note('could not load', url, code, why));
    page.on('render-process-gone', (e, { reason, exitCode }) => note('the game stopped:', reason, exitCode));
    page.on('did-finish-load', () => page.send('fullscreen', win.isFullScreen()));
    win.loadURL(`${HOME}index.html`);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
    app.on('second-instance', () => {
        if (!win) return;
        if (win.isMinimized()) win.restore();
        win.focus();
    });
    app.on('child-process-gone', (e, { type, reason, exitCode }) => note(type, 'process stopped:', reason, exitCode));
    app.on('window-all-closed', () => app.quit());
    ipcMain.on('quit', () => app.quit());
    ipcMain.on('graphics', (e, card) => note('graphics:', String(card).slice(0, 300)));

    app.whenReady().then(() => {
        fs.mkdirSync(path.dirname(LOG), { recursive: true });
        fs.writeFileSync(LOG, '');
        note(`Battle Axe ${app.getVersion()}, Electron ${process.versions.electron}, ${process.platform} ${process.arch} ${process.getSystemVersion()}`);
        if (!fs.existsSync(path.join(GAME, 'index.html'))) note('the game is not where it should be:', GAME);
        Menu.setApplicationMenu(null);
        protocol.registerSource(SCHEME, { routes: [{ match: { host: 'battleaxe' }, source: { type: 'directory', root: GAME } }] });
        open();
    });
}
