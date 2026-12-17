# Battle Axe 3D: The Rescue of Ziklag

A 3D beat 'em up that runs in the browser, based on the story of David and Ziklag in 1 Samuel 30.

**[Play it now](https://dosrd.github.io/rescue-of-ziklag/)**

![Deborah fights a slave wagon's guards on the Negev Road](screenshots/battle-axe-negev-road.jpg)

While David and his men were away, raiders burned Ziklag and took everyone in it to sell as slaves. You go after them, through nine chapters, and break open the wagons before they get away.

You need a computer with a keyboard. The game has been tested in Chrome. The first visit downloads up to about 250 MB, so give it a few minutes; after that your browser keeps most of it. Progress is saved in your browser at the start of every chapter.

## How it plays

- **Free the captives.** Every chapter has slave wagons. Clear the guards, then break the lock before the wagon is gone. Free everyone to earn a life; free too few and you lose one.
- **Make your lives last.** Health comes back with each chapter, but lives do not.
- **Catch the thieves.** The little scavengers who dart through a fight carry health and Grace. In every chapter, one of them hides an extra life.
- **Watch the bosses.** They call for help, burn the ground you stand on and can rise again on a follower's life.

There are three difficulties: Story, Normal and Hard.

## Champions

| Champion | Fights with | Grace |
| --- | --- | --- |
| David Ironvow | Two-handed greatsword | Stormbreak |
| Deborah Dawnblade | A fast blade and light armour | Rockfall |
| Adino Gatewarden | Plate armour and a twin-bladed war axe | Rain of Fire |
| Ruth Flamebow | Longbow with 100 arrows a chapter, and a short sword | Tempest |
| Jael Thornshade | Dark bow with 120 arrows a chapter, and a short blade | Nightfall |

Grace is each champion's special power. It throws every enemy in sight to the ground.

![The five champions on the title screen](screenshots/battle-axe-champions.jpg)

## Controls

| Key | What it does |
| --- | --- |
| Arrow keys | Move; double-tap to run |
| `A` or click | Attack; four presses chain into a whirlwind |
| `E` | Kick; breaks a guard |
| `W` | Knee, up close; breaks a guard |
| `R` | Backhand cut, in front and behind |
| `F` or right-click | Sweep all around |
| `S` or `Space` | Jump; attack in the air to dive |
| `C` or `Shift` | Block; raise it just in time to parry |
| `X` | Dash |
| `D` | Grace |
| `Q` | Choose who takes over if your champion falls |
| `B` | Ruth and Jael: put the bow away, or take it up again |
| `Esc` or `P` | Pause, settings and the full list of moves |

## Screenshots

![Adino among the risen dead in the Night Pass](screenshots/battle-axe-night-pass.jpg)

![Ruth at the Raiders' Feast](screenshots/battle-axe-raiders-feast.jpg)

## Run it on your own computer

You need Python 3 and a browser. There is nothing to build or install.

```bash
git clone --depth 1 https://github.com/dosrd/rescue-of-ziklag.git
cd rescue-of-ziklag/GoldenAxeWeb
python3 server.py
```

Then open <http://127.0.0.1:8080>. To use another port: `PORT=8081 python3 server.py`.

The tests need Node 22.13 or newer:

```bash
node --test backend/service.test.mjs tools/*.test.mjs
```

To put the game online, with or without the high score service, see [DEPLOY.md](GoldenAxeWeb/DEPLOY.md).

## What is in this repository

| Folder | What it is |
| --- | --- |
| [GoldenAxeWeb](GoldenAxeWeb) | **Battle Axe 3D**, the game described here |
| [GoldenAxe3D](GoldenAxe3D) | An earlier 3D version in Java |
| [GoldenAxeHD](GoldenAxeHD) | An earlier version in Java and OpenGL, with the classic 2D look |
| [JavaGoldenAxe](JavaGoldenAxe) | The Java remake of Golden Axe that this repository began with |
| [JavaGoldenAxeAnimationEditor2](JavaGoldenAxeAnimationEditor2) | The animation editor made for that remake |

## Credits

Battle Axe 3D is a game by Deji Aladejebi. The full credits roll at the end of the game.

- Game art made with [Meshy](https://www.meshy.ai) and [ElevenLabs](https://elevenlabs.io), with stock characters and motion capture from [Mixamo](https://www.mixamo.com)
- Drawn with [three.js](https://threejs.org) (MIT licence)
- IM Fell English typeface by Igino Marini ([SIL Open Font License](GoldenAxeWeb/assets/fonts/IMFellEnglish-OFL.txt))

This repository is a fork of [Derek Keeler's copy](https://github.com/derek-keeler/GoldenAxeClone) of JavaGoldenAxe, [Leonardo Ono](https://github.com/leonardo-ono)'s Java remake of Sega's *Golden Axe* (1989). Battle Axe 3D is not affiliated with Sega.
