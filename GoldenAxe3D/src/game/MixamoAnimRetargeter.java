package game;

import com.jme3.anim.AnimClip;
import com.jme3.anim.AnimComposer;
import com.jme3.anim.AnimTrack;
import com.jme3.anim.Armature;
import com.jme3.anim.Joint;
import com.jme3.anim.SkinningControl;
import com.jme3.anim.TransformTrack;
import com.jme3.animation.AnimControl;
import com.jme3.animation.Animation;
import com.jme3.animation.Bone;
import com.jme3.animation.BoneTrack;
import com.jme3.animation.Skeleton;
import com.jme3.animation.Track;
import com.jme3.asset.AssetManager;
import com.jme3.math.Quaternion;
import com.jme3.math.Vector3f;
import com.jme3.scene.Node;
import com.jme3.scene.Spatial;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Loads real Mixamo motion-capture FBX clips and retargets them onto realistic
 * Mixamo GLB characters' Armature with exact coordinate-space hip projection
 * (dstBindR * deltaFbx) so feet stay planted and falling/lying bodies align
 * flush with y = 0 on the 3D cobblestone road.
 */
@SuppressWarnings("deprecation")
public class MixamoAnimRetargeter {

    private static class JointMotion {
        final String normName;
        final float[] times;
        final Quaternion[] rotations;
        final Vector3f[] translations;

        JointMotion(String normName, float[] times, Quaternion[] rotations, Vector3f[] translations) {
            this.normName = normName;
            this.times = times;
            this.rotations = rotations;
            this.translations = translations;
        }
    }

    private static class SourceClip {
        final String name;
        final float length;
        final List<JointMotion> tracks;
        final float sourceHipsRestY;

        SourceClip(String name, float length, List<JointMotion> tracks, float sourceHipsRestY) {
            this.name = name;
            this.length = length;
            this.tracks = tracks;
            this.sourceHipsRestY = sourceHipsRestY;
        }
    }

    private final Map<String, SourceClip> loadedClips = new HashMap<>();

    public void preloadMixamoClips(AssetManager am) {
        loadFbxClip(am, "Idle",       "Anims/Great_Sword_Idle.fbx");
        loadFbxClip(am, "Walk",       "Anims/Great_Sword_Walk.fbx");
        loadFbxClip(am, "Run",        "Anims/Great_Sword_Run.fbx");
        loadFbxClip(am, "Jump",       "Anims/Great_Sword_Jump.fbx");
        loadFbxClip(am, "JumpAttack", "Anims/Great_Sword_Jump_Attack.fbx");
        loadFbxClip(am, "Attack1",    "Anims/Great_Sword_Slash.fbx");
        loadFbxClip(am, "Attack2",    "Anims/Great_Sword_Slash_2.fbx");
        loadFbxClip(am, "Attack3",    "Anims/Great_Sword_Slash_3.fbx");
        loadFbxClip(am, "Spin",       "Anims/Great_Sword_High_Spin_Attack.fbx");
        loadFbxClip(am, "Magic",      "Anims/Great_Sword_Casting.fbx");
        loadFbxClip(am, "Hit",        "Anims/Great_Sword_Impact.fbx");
        loadFbxClip(am, "Death",      "Anims/Falling_Back_Death.fbx");
        loadFbxClip(am, "GetUp",      "Anims/Getting_Up.fbx");
        loadFbxClip(am, "Cheer",      "Anims/Cheering.fbx");
        System.out.println("MixamoAnimRetargeter loaded " + loadedClips.size() + " real Mixamo mocap clips!");
    }

    public float getClipLength(String logicalName) {
        SourceClip sc = loadedClips.get(logicalName);
        return sc != null ? sc.length : 0.8f;
    }

    private void loadFbxClip(AssetManager am, String logicalName, String path) {
        try {
            Spatial fbx = am.loadModel(path);
            AnimControl ac = findControl(fbx, AnimControl.class);
            if (ac == null || ac.getAnimationNames().isEmpty()) {
                System.err.println("No AnimControl found in " + path);
                return;
            }
            Skeleton skel = ac.getSkeleton();
            String animName = ac.getAnimationNames().iterator().next();
            Animation anim = ac.getAnim(animName);
            if (anim == null || anim.getTracks() == null) return;

            float hipsY = 100.0f;
            List<JointMotion> motions = new ArrayList<>();
            for (Track t : anim.getTracks()) {
                if (!(t instanceof BoneTrack bt)) continue;
                Bone bone = skel.getBone(bt.getTargetBoneIndex());
                if (bone == null) continue;
                String norm = normalizeJointName(bone.getName());
                Vector3f restT = bone.getBindPosition();
                if ("hips".equals(norm) && Math.abs(restT.y) > 0.001f) {
                    hipsY = Math.abs(restT.y);
                }
                motions.add(new JointMotion(norm, bt.getTimes(), bt.getRotations(), bt.getTranslations()));
            }
            if (!motions.isEmpty()) {
                loadedClips.put(logicalName, new SourceClip(logicalName, anim.getLength(), motions, hipsY));
            }
        } catch (Exception ex) {
            System.err.println("Failed to load FBX mocap " + path + ": " + ex.getMessage());
        }
    }

    public AnimComposer attachClipsToCharacter(Spatial glbCharacter) {
        SkinningControl sc = findControl(glbCharacter, SkinningControl.class);
        if (sc == null || sc.getArmature() == null) {
            System.err.println("Character has no SkinningControl/Armature!");
            return null;
        }
        Armature targetArmature = sc.getArmature();

        Spatial rigSpatial = sc.getSpatial();
        AnimComposer composer = rigSpatial.getControl(AnimComposer.class);
        if (composer == null) {
            composer = new AnimComposer();
            rigSpatial.addControl(composer);
        }

        Map<String, Joint> targetJoints = new HashMap<>();
        for (Joint j : targetArmature.getJointList()) {
            targetJoints.put(normalizeJointName(j.getName()), j);
        }

        Joint targetHips = targetJoints.get("hips");
        float targetHipsY = 100.0f;
        if (targetHips != null) {
            Vector3f ht = targetHips.getInitialTransform().getTranslation();
            float len = Math.max(Math.abs(ht.y), Math.abs(ht.z));
            if (len > 0.001f) targetHipsY = len;
        }

        for (SourceClip src : loadedClips.values()) {
            AnimClip retargeted = retargetClip(src, targetJoints, targetHipsY);
            if (retargeted != null) {
                composer.addAnimClip(retargeted);
            }
        }
        return composer;
    }

    private AnimClip retargetClip(SourceClip src, Map<String, Joint> targetJoints, float targetHipsY) {
        List<AnimTrack<?>> outTracks = new ArrayList<>();
        float hipScale = targetHipsY / Math.max(0.001f, src.sourceHipsRestY);

        for (JointMotion jm : src.tracks) {
            Joint dstJoint = targetJoints.get(jm.normName);
            if (dstJoint == null || jm.times == null || jm.times.length == 0) continue;

            Quaternion dstBindR = dstJoint.getInitialTransform().getRotation();
            Vector3f dstBindT = dstJoint.getInitialTransform().getTranslation();

            Quaternion[] dstRots = null;
            if (jm.rotations != null) {
                dstRots = new Quaternion[jm.rotations.length];
                for (int i = 0; i < jm.rotations.length; i++) {
                    dstRots[i] = dstBindR.mult(jm.rotations[i]);
                }
            }

            Vector3f[] dstTrans = null;
            if ("hips".equals(jm.normName) && jm.translations != null) {
                dstTrans = new Vector3f[jm.translations.length];
                for (int i = 0; i < jm.translations.length; i++) {
                    Vector3f d = jm.translations[i];
                    // Lock horizontal X/Z root motion to 0 (game physics drives X/Z cleanly)
                    // Project FBX vertical hip drop (d.y) through dstBindR so Armature's
                    // Z-up/Y-up rotation drops the body STRAIGHT DOWN onto the cobblestone floor!
                    float dy = d.y * hipScale;
                    // Clamp so hips never drop below floor thickness (~18cm above ground when lying flat)
                    float minDy = -(targetHipsY - 16.0f);
                    if (dy < minDy) dy = minDy;
                    Vector3f fbxDelta = new Vector3f(0f, dy, 0f);
                    Vector3f armatureDelta = dstBindR.mult(fbxDelta);
                    dstTrans[i] = dstBindT.add(armatureDelta);
                }
            }

            outTracks.add(new TransformTrack(dstJoint, jm.times.clone(), dstTrans, dstRots, null));
        }

        if (outTracks.isEmpty()) return null;
        AnimClip out = new AnimClip(src.name);
        out.setTracks(outTracks.toArray(new AnimTrack[0]));
        return out;
    }

    public static Joint findJointNormalized(Armature arm, String normalizedTarget) {
        if (arm == null) return null;
        for (Joint j : arm.getJointList()) {
            if (normalizeJointName(j.getName()).equals(normalizedTarget)) {
                return j;
            }
        }
        return null;
    }

    public static String normalizeJointName(String name) {
        if (name == null) return "";
        String s = name.toLowerCase();
        int colon = s.lastIndexOf(':');
        if (colon >= 0) s = s.substring(colon + 1);
        s = s.replace("mixamorig", "").replace("_", "").replace(".", "").trim();
        return s;
    }

    public static <T extends com.jme3.scene.control.Control> T findControl(Spatial s, Class<T> cls) {
        T c = s.getControl(cls);
        if (c != null) return c;
        if (s instanceof Node n) {
            for (Spatial child : n.getChildren()) {
                T found = findControl(child, cls);
                if (found != null) return found;
            }
        }
        return null;
    }
}
