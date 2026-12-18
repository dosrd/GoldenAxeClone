# Battle Axe for Windows

The Windows app is the same game as the one in the browser, in a window of its own (Electron), for Windows 10 and 11.
There is one set of game code: whatever is changed in `../src` is in the app after the next build. Nothing in the game
itself knows about Windows.

## Building it

You need Node 22.12 or newer. It can be built on a Mac or on Windows. The first time:

    cd windows
    npm install

And after every change to the game:

    npm run app        # out/Battle Axe (start "Battle Axe.exe"), and the same as one file: out/BattleAxe-Windows.zip
    npm start          # or try it at once, in a window, on the computer you are at

The first `npm run app` fetches Electron for Windows, about 130 MB. Raise `version` in `app/package.json` for every
version that is handed on.

## What is in here

| | |
|---|---|
| `app/main.cjs` | the window: the whole screen or not (F11, Alt+Enter), one copy at a time, the stronger graphics chip, the log; a link out of the game opens in the player's browser |
| `app/preload.cjs` | what it adds to the game's page: Quit on the title screen and in the pause, and the F11 line in the controls |
| `app/icon.ico`, `icon.png` | the icon, made by `npm run icon` from `../android/store-icon.png` |
| `tools/build-www.mjs` | puts the game together in `www`: everything but `assets/concepts`, with the high scores off |
| `tools/build-app.mjs` | does that, then makes the app and the zip |
| `www/`, `out/` | made by the tools, not kept in git |

## On the player's computer

- Progress and settings are kept in `%APPDATA%\Battle Axe`. Deleting that folder starts the game afresh.
- `log.txt` in the same folder is written anew at every start: the graphics chip the game was given, and whatever went
  wrong. It is the first thing to ask for when the game is slow or does not start.
- `"Battle Axe.exe" --windowed` starts it in a window; `--debug` lets F12 open the browser's tools.

## Before it is given to many people

- **It is not signed**, so Windows warns before the first start ("More info", then "Run anyway"), and a PC with Smart
  App Control on may refuse it. Signing needs a certificate, or the Microsoft Store.
- **High scores** are off in the app, as in the Android one: they need the score service on a public address.
- **Controllers** are not supported yet; the game is played with the keyboard and the mouse.
- **Electron** is fixed at one version in `package.json`, because `main.cjs` uses a part of it that is still marked
  experimental (`protocol.registerSource`). After raising it, run `npm start` and watch the film: it must play, and jump
  when the game skips ahead in it.
