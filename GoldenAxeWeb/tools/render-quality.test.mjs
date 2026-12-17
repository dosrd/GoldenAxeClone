// Run with node --test tools/render-quality.test.mjs (Node 22.15+).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const three = new URL('../vendor/three/three.module.js', import.meta.url);
registerHooks({
    resolve(id, context, next) {
        return next(id === 'three' ? three.href : id, context);
    },
});
const { RenderPipeline } = await import('../src/render/pipeline.js');

// Exercise the real pass and target changes without needing a WebGL context.
globalThis.window = { devicePixelRatio: 2 };
globalThis.document = { hidden: false };
function pipeline(ceiling = 'high', sampleCounts = [2, 4]) {
    const p = Object.create(RenderPipeline.prototype);
    p.renderer = {
        shadowMap: {},
        setPixelRatio(value) { this.ratio = value; },
        setSize() {},
    };
    p.width = 800;
    p.height = 600;
    p.dynamicResolution = true;
    p.sampleCounts = sampleCounts;
    p.autoCeiling = ceiling;
    p.setQuality('auto');
    return p;
}

function frames(p, fps, seconds) {
    for (let i = 0; i < fps * seconds; i++) p.governFrameTime(1 / fps);
}

/** A graphics card that takes `full` ms over High at full size, on a page that gets no frame sooner than `pace` ms after the last. */
function play(p, seconds, full, pace = 1000 / 60) {
    const whole = 1200 * 900;
    for (let t = 0; t < seconds;) {
        const dt = Math.max(pace, (full * p.targets.w * p.targets.h) / whole) / 1000;
        p.governFrameTime(dt);
        t += dt;
    }
}

test('Auto recovers resolution and tiers after sustained load', () => {
    for (const load of [60, 100, 200]) {
        const p = pipeline();
        play(p, 60, load);
        assert.equal(p.qualityName, 'low', `${load} ms`);
        assert.ok(p.renderScale < 1 || load === 60, `${load} ms`);
    }
    const p = pipeline();
    const changes = [];
    p.onQualityChanged = (_, name) => changes.push(name);
    play(p, 30, 100);
    assert.equal(p.qualityName, 'low');
    assert.equal(p.renderScale, 0.75);
    assert.equal(p.targets.w, 600);
    assert.equal(p.targets.scene.samples, 2);
    frames(p, 60, 65);
    assert.deepEqual(changes, ['medium', 'low', 'medium', 'high']);
    assert.equal(p.renderScale, 1);
    assert.equal(p.targets.scene.samples, 4);
    assert.equal(p.targets.w, 1200);
});

test('Where the browser holds the page to 30 frames a second the picture keeps its full size', () => {
    for (const setting of ['high', 'auto']) {
        const p = pipeline();
        p.setQuality(setting);
        let sizes = 0;
        const allocate = p.allocateTargets;
        p.allocateTargets = function (...a) { sizes++; return allocate.apply(this, a); };
        play(p, 300, 15, 1000 / 30);
        assert.equal(p.qualityName, 'high', setting);
        assert.equal(p.renderScale, 1, setting);
        assert.ok(sizes <= 4, `${setting}: it tried ${sizes} sizes`);
        // Plugged in again, and then a fight that is too much for the card at full size.
        play(p, 30, 15);
        play(p, 30, 33.3);
        assert.ok(p.renderScale < 1, setting);
    }
});

test('On such a page it still comes down for a graphics card slower than that', () => {
    const p = pipeline();
    p.setQuality('high');
    play(p, 30, 15, 1000 / 30);
    play(p, 30, 45, 1000 / 30);
    assert.ok(p.renderScale < 1);
});

test('A strong graphics card shows the screen\'s full resolution, whatever the tier draws', () => {
    const p = pipeline();
    for (const [name, drawn] of [['low', 800], ['medium', 1000], ['high', 1200], ['ultra', 1600]]) {
        p.setQuality(name);
        assert.equal(p.targets.w, drawn);
        assert.equal(p.renderer.ratio, 2);
    }
});

test('A weaker graphics card shows only what it draws', () => {
    const p = pipeline('medium');
    assert.equal(p.targets.w, 1000);
    assert.equal(p.renderer.ratio, 1.25);
});

test('At full resolution every pixel drawn is one pixel shown', () => {
    // An odd window on a fractional screen. three.js rounds the canvas down, so the targets must as well.
    window.devicePixelRatio = 1.5;
    try {
        const p = pipeline();
        p.setSize(1101, 701);
        assert.equal(p.targets.w, Math.floor(1101 * p.renderer.ratio));
        assert.equal(p.targets.h, Math.floor(701 * p.renderer.ratio));
    } finally { window.devicePixelRatio = 2; }
});

test('Short stalls, paused redraws and background tabs do not force a downgrade', () => {
    const p = pipeline();
    frames(p, 60, 2);
    frames(p, 30, 0.5);
    p.governFrameTime(4);
    p.governFrameTime(0);
    document.hidden = true;
    try { frames(p, 20, 60); } finally { document.hidden = false; }
    frames(p, 60, 2);
    assert.equal(p.qualityName, 'high');
    assert.equal(p.renderScale, 1);
});

test('Manual presets keep their tier and switching back to Auto respects the GPU ceiling', () => {
    const p = pipeline('medium');
    p.setQuality('ultra');
    play(p, 30, 40);
    assert.equal(p.qualityName, 'ultra');
    assert.equal(p.renderScale, 0.8);
    p.setQuality('auto');
    frames(p, 60, 60);
    assert.equal(p.qualityName, 'medium');
    assert.equal(p.renderScale, 1);
    p.setQuality('medium');
    play(p, 30, 60);
    assert.equal(p.qualityName, 'medium');
    assert.equal(p.renderScale, 0.8);
});

test('Unsupported MSAA falls back to single-sample targets and software stays on Low', () => {
    const p = pipeline('high', []);
    assert.equal(p.targets.scene.samples, 0);
    const software = pipeline('low');
    frames(software, 60, 90);
    assert.equal(software.qualityName, 'low');
    assert.equal(software.targets.scene.samples, 0);
});
