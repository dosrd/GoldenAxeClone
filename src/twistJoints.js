import * as THREE from 'three';

// Twist joints.
//
// A limb bone that turns about its own length (an upper arm does, by more than a right angle, when the hand
// goes overhead) wrings the skin where the limb meets the body, if all of the limb's skin follows that one
// bone. A model can carry extra joints along such a limb, children of its bone, each marked in the file with
// the share of the bone's twist that it undoes (userData.untwist: 1 at the body end, less further along).
// Skin weighted to them takes up the twist a little at a time along the limb.
//
// No clip animates these joints. update() sets them from the pose of the limb bone, so it has to run after
// anything that poses that bone and before the frame is drawn.

// A twist is an angle between a half turn one way and a half turn the other. An arm held near the half turn
// (the left arm reaches 168 degrees in the cast) would flip from one to the other between two frames, and
// the joints part-way along the limb would jump with it. So the angle follows on from the last frame's, and
// may run this far past the half turn before it is counted the short way again.
const OVERTURN = Math.PI * 4 / 3;

const _turn = new THREE.Quaternion();
const _back = new THREE.Quaternion();
const _local = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();

export class TwistJoints {
    constructor(model) {
        this.limbs = [];

        // Rest rotations come from the skin's bind pose, so the model may already be posed when this is made.
        const bind = new Map();     // bone -> its world matrix in the bind pose
        model.traverse((obj) => {
            if (!obj.isSkinnedMesh) return;
            obj.skeleton.bones.forEach((bone, i) => {
                if (!bind.has(bone)) bind.set(bone, obj.skeleton.boneInverses[i].clone().invert());
            });
        });
        const restOf = (bone) => {
            const own = bind.get(bone), above = bind.get(bone.parent);
            if (!own || !above) return bone.quaternion.clone();
            _local.copy(above).invert().multiply(own).decompose(_pos, _turn, _scale);
            return _turn.clone();
        };

        const jointsOf = new Map(); // limb bone -> its twist joints
        model.traverse((obj) => {
            if (!obj.isBone || typeof obj.userData.untwist !== 'number' || !obj.parent?.isBone) return;
            if (!jointsOf.has(obj.parent)) jointsOf.set(obj.parent, []);
            jointsOf.get(obj.parent).push({ bone: obj, share: obj.userData.untwist, rest: restOf(obj) });
        });
        for (const [bone, joints] of jointsOf) {
            // The limb's length runs from its bone to the child that carries the limb on (the forearm, for an upper arm).
            const next = bone.children.find((c) => c.isBone && typeof c.userData.untwist !== 'number');
            if (!next || next.position.lengthSq() < 1e-12) continue;
            this.limbs.push({ bone, joints, rest: restOf(bone), axis: next.position.clone().normalize(), angle: 0 });
        }
    }

    get size() {
        return this.limbs.length;
    }

    update() {
        for (const limb of this.limbs) {
            // How the bone has turned since rest, in its own frame; the part of that about its length is the twist.
            const axis = limb.axis;
            _turn.copy(limb.rest).invert().multiply(limb.bone.quaternion);
            let angle = 2 * Math.atan2(_turn.x * axis.x + _turn.y * axis.y + _turn.z * axis.z, _turn.w);
            if (angle > Math.PI) angle -= 2 * Math.PI;
            else if (angle < -Math.PI) angle += 2 * Math.PI;
            const following = angle + 2 * Math.PI * Math.round((limb.angle - angle) / (2 * Math.PI));
            limb.angle = Math.abs(following) <= OVERTURN ? following : angle;
            for (const joint of limb.joints) {
                joint.bone.quaternion.copy(_back.setFromAxisAngle(axis, -limb.angle * joint.share)).multiply(joint.rest);
            }
        }
    }
}
