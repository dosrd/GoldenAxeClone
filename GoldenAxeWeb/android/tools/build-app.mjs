/**
 * The whole way from the game to the app: android/www, the native project's copy of it, and the app itself.
 *
 *   npm run app                a test app that can be put on a phone at once
 *   npm run app -- --install   ...and put on the phone (or emulator) that is connected
 *   npm run app -- --store     the bundle for the Play Store; see README.md about the signing key
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ANDROID = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), NATIVE = path.join(ANDROID, 'native');
const asked = new Set(process.argv.slice(2)), store = asked.has('--store');

// Capacitor 8 is built with Java 21, which need not be the computer's first choice. GraalVM's will not do: its jlink
// cannot read Android's own classes.
let java = process.env.JAVA_HOME;
if (existsSync('/usr/libexec/java_home')) {
    const { stderr } = spawnSync('/usr/libexec/java_home', ['-V'], { encoding: 'utf8' });
    java = stderr.split('\n').filter((l) => /^\s*21\b/.test(l) && !/graal/i.test(l)).map((l) => l.slice(l.indexOf(' /') + 1))[0] || java;
}
const run = (what, args, cwd = ANDROID) => execFileSync(what, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, JAVA_HOME: java } });

run('node', ['tools/build-www.mjs']);
run('node', ['node_modules/@capacitor/cli/bin/capacitor', 'sync', 'android']);
run('./gradlew', [store ? 'bundleRelease' : 'assembleDebug', '--console=plain', '-q'], NATIVE);
const out = path.join(NATIVE, 'app/build/outputs', store ? 'bundle/release/app-release.aab' : 'apk/debug/app-debug.apk');
console.log(`\n${out}\n${Math.round((await stat(out)).size / 1e6)} MB`);
if (asked.has('--install')) {
    const sdk = process.env.ANDROID_HOME || path.join(process.env.HOME, 'Library/Android/sdk');
    run(path.join(sdk, 'platform-tools/adb'), ['install', '-r', out]);
}
