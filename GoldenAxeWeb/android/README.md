# Battle Axe for Android

The Android app is the same game as the one in the browser, in a window of its own, with lighter pictures and models and
with buttons for the thumbs. There is one set of game code: whatever is changed in `../src` is in the app after the next
build.

## Building it

You need Node 22 or newer, Java 21 and the Android SDK. The first time:

    cd android
    npm install
    npm run assets      # makes the phone's lighter copy of ../assets (a long job the first time, then only what changed)

And after every change to the game:

    npm run app                 # the app: native/app/build/outputs/apk/debug/app-debug.apk
    npm run app -- --install    # the same, and puts it on the phone that is connected

Run `npm run assets` again first if a picture, model, sound or film in `../assets` was changed.

To connect a phone: Settings, About phone, tap "Build number" seven times; then Settings, System, Developer options, turn
on "USB debugging"; plug it in and allow this computer on the phone's screen.

## What is in here

| | |
|---|---|
| `tools/build-assets.mjs` | the lighter assets: models with fewer triangles, pictures packed for the phone's graphics chip (ETC2), the film at 720p |
| `tools/build-www.mjs` | puts the game and those assets together in `www` |
| `tools/build-app.mjs` | does that, then builds the app |
| `tools/build-icon.mjs` | cuts the icon and the splash out of the film's painting of Adino |
| `mobile/` | the two loaders that read the packed pictures instead of the desktop's |
| `native/` | the Android project (Capacitor). It can be opened in Android Studio |
| `www/`, `.cache/` | made by the tools, not kept in git |

In the game itself the phone's part is in `src/platform.js` (is this a phone?), `src/touch.js` (the stick and the buttons),
the `mobile` graphics setting in `src/render/pipeline.js` and the `html.touch` part of `style.css`. On a computer you can
look at it with `?touch=1` after the address.

## Looking at it while it runs on a phone

With the phone connected, open `chrome://inspect` in Chrome on the computer and choose the game: that shows its errors
and its speed. It only works with the test app, not with one from the Play Store.

## Before it goes to the Play Store

- **The name of the app inside Android**, `com.battleaxe.ziklag`, can never be changed once it is published. It is in
  `capacitor.config.json`, `native/app/build.gradle`, `native/app/src/main/res/values/strings.xml` and the folder and
  first line of `MainActivity.java`.
- **A signing key.** Make one in Android Studio (Build, Generate Signed App Bundle) and keep it safe, outside this folder.
  `npm run app -- --store` makes the bundle, unsigned until then.
- **`versionCode`** in `native/app/build.gradle` has to go up by one with every version that is sent in.
- **High scores** are off in the app. They need the score service to be running on a public address, and that address in
  `tools/build-www.mjs`.
