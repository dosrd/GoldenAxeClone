// Run with node --test tools/soft-lamp.test.mjs (Node 22.15+).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const three = new URL('../vendor/three/three.module.js', import.meta.url);
registerHooks({
    resolve(id, context, next) {
        return next(id === 'three' ? three.href : id, context);
    },
});
const THREE = await import('three');
const { FIGHTER_LIGHT, LightPool, VirtualLight, lightAsFighter } = await import('../src/render/lights.js');

test('three.js still has the two lines the soft lamp is built on', () => {
    // When this fails after an upgrade, the lamp is a bare bulb again: fit TO_LAMP and FALLOFF in lights.js to the new text.
    const shader = THREE.ShaderChunk.lights_pars_begin;
    assert.match(shader, /pointLight\.decay < 0\.0 \?/);
    assert.match(shader, /getDistanceAttenuation\( trueDistance \+ /);
});

test('A light that is dark at a pixel is passed over there, whatever kind it is', () => {
    const shader = THREE.ShaderChunk.lights_fragment_begin;
    const plays = shader.match(/RE_Direct\( directLight,/g).length;
    assert.ok(plays >= 3, `point, spot and sun: ${plays}`);
    assert.equal(shader.match(/> 0\.0 \) RE_Direct\( directLight,/g).length, plays);
});

test('The light of their own is for fighters only, and for what they wear', () => {
    for (const part of ['lights_pars_begin', 'lights_fragment_end']) {
        const shader = THREE.ShaderChunk[part];
        const own = shader.slice(shader.indexOf('#ifdef ON_A_FIGHTER'));
        assert.ok(own.slice(0, own.indexOf('#endif')).includes('uFighterLight'), part);
        assert.equal(shader.split('uFighterLight').length, 2, `${part}: nowhere else`);
    }
    assert.equal(FIGHTER_LIGHT.value, 0, 'none until a chapter asks for it');
    const man = new THREE.Group();
    const mail = new THREE.MeshStandardMaterial();
    const shadow = new THREE.MeshBasicMaterial();
    man.add(new THREE.Mesh(new THREE.BufferGeometry(), mail), new THREE.Mesh(new THREE.BufferGeometry(), [shadow, new THREE.MeshPhysicalMaterial()]));
    lightAsFighter(man);
    assert.ok('ON_A_FIGHTER' in mail.defines && 'ON_A_FIGHTER' in man.children[1].material[1].defines);
    assert.ok(!shadow.defines);
});

test('Only the lamp marked soft is drawn as one, whichever real light it is given', () => {
    const scene = new THREE.Scene();
    const pool = new LightPool(scene, 2);
    const lamp = new VirtualLight(0xffffff, 85, 15, 1.5);
    lamp.soft = true;
    const fire = new VirtualLight(0xff8800, 30, 8, 1.7);
    scene.add(lamp, fire);
    const focus = new THREE.Vector3();
    pool.update(focus);
    assert.deepEqual(pool.lights.map((l) => l.decay), [-1.5, 1.7]);
    fire.intensity = 900;
    pool.update(focus);
    assert.deepEqual(pool.lights.map((l) => l.decay), [1.7, -1.5]);
});
