import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { withRetry } from './loadRetry.js';

/**
 * Loads real Mixamo Great Sword motion-capture FBX animations once and cleanly
 * retargets their bone tracks onto any Mixamo PBR GLB skeleton in Three.js!
 *
 * Key engineering fixes:
 * - Maps FBX bone names -> exact target GLB bone names (ignoring mixamorig: prefix differences)
 * - Uses exact bind-pose delta rotation (dstRestQ * inv(srcRestQ) * srcAnimQ)
 * - Projects FBX vertical hip drops cleanly through dstRestQ so knocked-down
 *   bodies fall straight DOWN onto y = 0 (flush with the road, zero floating!)
 * - Strips horizontal X/Z root drift so game physics drives movement crisply.
 */
export class MixamoAnimRetargeter {
    constructor() {
        this.fbxLoader = new FBXLoader();
        this.sources = new Map();
        this.retargetCache = new Map();
    }

    static normalizeBoneName(name) {
        if (!name) return '';
        let s = name.toLowerCase();
        const colon = s.lastIndexOf(':');
        if (colon >= 0) s = s.slice(colon + 1);
        return s.replace(/mixamorig/g, '').replace(/[_\.]/g, '').trim();
    }

    async preloadAll(onProgress) {
        const clipDefs = [
            ['Idle',       'assets/anims/Great_Sword_Idle.fbx'],
            ['Walk',       'assets/anims/Great_Sword_Walk.fbx'],
            ['Run',        'assets/anims/Great_Sword_Run.fbx'],
            ['Jump',       'assets/anims/Great_Sword_Jump.fbx'],
            ['JumpAttack', 'assets/anims/Great_Sword_Jump_Attack.fbx'],
            ['Attack1',    'assets/anims/Great_Sword_Slash.fbx'],
            ['Attack2',    'assets/anims/Great_Sword_Slash_2.fbx'],
            ['Attack3',    'assets/anims/Great_Sword_Slash_3.fbx'],
            ['Spin',       'assets/anims/Great_Sword_High_Spin_Attack.fbx'],
            ['Magic',      'assets/anims/Great_Sword_Casting.fbx'],
            ['Hit',        'assets/anims/Great_Sword_Impact.fbx'],
            ['Death',      'assets/anims/Falling_Back_Death.fbx'],
            ['GetUp',      'assets/anims/Getting_Up.fbx'],
            ['Cheer',      'assets/anims/Cheering.fbx'],
            ['BowDraw',    'assets/anims/Standing_Draw_Arrow.fbx'],
            ['BowShoot',   'assets/anims/Standing_Aim_Recoil.fbx'],
            ['BlockIdle',  'assets/anims/Sword_And_Shield_Block_Idle.fbx'],
            ['BlockHit',   'assets/anims/Sword_And_Shield_Block.fbx'],
            ['CivilianRun',     'assets/anims/Jogging.fbx'],
            ['CivilianFastRun', 'assets/anims/Fast_Run.fbx'],
            ['CivilianJog',     'assets/anims/Jog_Forward.fbx'],
            // 4 Distinct Hero Select Stance Poses in the Ancient Hall of Champions!
            ['PoseVanguard',          'assets/anims/Breathing_Idle.fbx'],
            ['PoseBlade',       'assets/anims/Unarmed_Idle.fbx'],
            ['PoseAxe',      'assets/anims/Great_Sword_Idle_3.fbx'],
            ['PoseArcher',        'assets/anims/Idle_Aiming.fbx'],
        ];

        let done = 0;
        await Promise.all(clipDefs.map(async ([name, url]) => {
            try {
                const fbx = await withRetry(() => this.fbxLoader.loadAsync(url));
                if (fbx.animations && fbx.animations.length > 0) {
                    const clip = fbx.animations[0];
                    const srcRestQuats = new Map();
                    const srcRestPos = new Map();
                    let srcHipsY = 100;

                    fbx.traverse((obj) => {
                        if (obj.isBone) {
                            const norm = MixamoAnimRetargeter.normalizeBoneName(obj.name);
                            srcRestQuats.set(norm, obj.quaternion.clone());
                            srcRestPos.set(norm, obj.position.clone());
                            if (norm === 'hips' && Math.abs(obj.position.y) > 0.01) {
                                srcHipsY = Math.abs(obj.position.y);
                            }
                        }
                    });

                    this.sources.set(name, { name, clip, srcRestQuats, srcRestPos, srcHipsY });
                }
            } catch (err) {
                console.warn('Could not load FBX clip', url, err);
            }
            done++;
            if (onProgress) onProgress(done / clipDefs.length, name);
        }));
    }

    /**
     * Builds a Map<clipName, THREE.AnimationClip> retargeted onto `targetRoot`.
     * The result depends only on the skeleton's rest pose, so every clone of the
     * same model shares one set of clips: pass the model URL as `cacheKey` and
     * spawning another enemy of a known type costs nothing here.
     */
    retargetAllFor(targetRoot, cacheKey = null) {
        if (cacheKey && this.retargetCache.has(cacheKey)) return this.retargetCache.get(cacheKey);
        const dstBones = new Map();
        targetRoot.traverse((obj) => {
            if (obj.isBone) {
                dstBones.set(MixamoAnimRetargeter.normalizeBoneName(obj.name), obj);
            }
        });

        const dstHips = dstBones.get('hips');
        let dstHipsHeight = 100;
        if (dstHips) {
            const p = dstHips.position;
            const len = Math.max(Math.abs(p.y), Math.abs(p.z));
            if (len > 0.01) dstHipsHeight = len;
        }

        const outClips = new Map();
        const tmpQ = new THREE.Quaternion();
        const invSrcQ = new THREE.Quaternion();
        const deltaQ = new THREE.Quaternion();
        const finalQ = new THREE.Quaternion();
        const tmpV = new THREE.Vector3();

        for (const [clipName, src] of this.sources.entries()) {
            const hipScale = dstHipsHeight / Math.max(0.01, src.srcHipsY);
            const newTracks = [];

            for (const track of src.clip.tracks) {
                const dot = track.name.lastIndexOf('.');
                if (dot < 0) continue;
                const rawBone = track.name.slice(0, dot);
                const prop = track.name.slice(dot + 1);
                const norm = MixamoAnimRetargeter.normalizeBoneName(rawBone);
                const dstBone = dstBones.get(norm);
                if (!dstBone) continue;

                if (prop === 'quaternion') {
                    const srcRestQ = src.srcRestQuats.get(norm) || new THREE.Quaternion();
                    const dstRestQ = dstBone.quaternion;
                    invSrcQ.copy(srcRestQ).invert();

                    const vals = new Float32Array(track.values.length);
                    for (let i = 0; i < track.values.length; i += 4) {
                        tmpQ.set(track.values[i], track.values[i + 1], track.values[i + 2], track.values[i + 3]);
                        deltaQ.copy(invSrcQ).multiply(tmpQ);
                        finalQ.copy(dstRestQ).multiply(deltaQ).normalize();
                        vals[i] = finalQ.x;
                        vals[i + 1] = finalQ.y;
                        vals[i + 2] = finalQ.z;
                        vals[i + 3] = finalQ.w;
                    }
                    newTracks.push(new THREE.QuaternionKeyframeTrack(`${dstBone.name}.quaternion`, track.times.slice(), vals));
                } else if (prop === 'position' && norm === 'hips') {
                    const srcRestP = src.srcRestPos.get('hips') || new THREE.Vector3(0, src.srcHipsY, 0);
                    const dstRestP = dstBone.position;
                    const dstRestQ = dstBone.quaternion;
                    const minDy = -(dstHipsHeight * 0.84);

                    const vals = new Float32Array(track.values.length);
                    for (let i = 0; i < track.values.length; i += 3) {
                        // Lock horizontal X/Z root motion to 0; preserve exact vertical crouch/fall height!
                        let dy = (track.values[i + 1] - srcRestP.y) * hipScale;
                        if (dy < minDy) dy = minDy;
                        tmpV.set(0, dy, 0).applyQuaternion(dstRestQ).add(dstRestP);
                        vals[i] = tmpV.x;
                        vals[i + 1] = tmpV.y;
                        vals[i + 2] = tmpV.z;
                    }
                    newTracks.push(new THREE.VectorKeyframeTrack(`${dstBone.name}.position`, track.times.slice(), vals));
                }
            }

            if (newTracks.length > 0) {
                outClips.set(clipName, new THREE.AnimationClip(clipName, src.clip.duration, newTracks));
            }
        }
        if (cacheKey) this.retargetCache.set(cacheKey, outClips);
        return outClips;
    }
}
