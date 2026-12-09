package engine.rig;

import java.util.ArrayList;
import java.util.List;

/**
 * Keyframed 60 FPS skeletal animation clip with smooth interpolation.
 */
public class RigAnimation {

    public static class Keyframe {
        public final float time; // normalized 0..1
        public final BonePose pose;

        public Keyframe(float time, BonePose pose) {
            this.time = time;
            this.pose = pose;
        }
    }

    public final String name;
    public final float duration; // seconds per cycle
    public final boolean loop;
    private final List<Keyframe> keyframes = new ArrayList<>();

    public RigAnimation(String name, float duration, boolean loop) {
        this.name = name;
        this.duration = Math.max(0.05f, duration);
        this.loop = loop;
    }

    public RigAnimation key(float normalizedTime,
                            float rootX, float rootY, float rootRot,
                            float torsoRot, float headRot,
                            float armFrontRot, float armBackRot,
                            float legFrontRot, float legBackRot,
                            float weaponRot, float trailAlpha) {
        keyframes.add(new Keyframe(normalizedTime,
                new BonePose(rootX, rootY, rootRot, torsoRot, headRot,
                        armFrontRot, armBackRot, legFrontRot, legBackRot,
                        weaponRot, trailAlpha)));
        return this;
    }

    public void sample(float elapsedSec, BonePose out) {
        if (keyframes.isEmpty()) return;
        float t = elapsedSec / duration;
        if (loop) {
            t = t - (float) Math.floor(t);
        } else {
            t = Math.max(0f, Math.min(1f, t));
        }

        Keyframe prev = keyframes.get(0);
        Keyframe next = keyframes.get(keyframes.size() - 1);
        for (int i = 0; i < keyframes.size() - 1; i++) {
            Keyframe a = keyframes.get(i);
            Keyframe b = keyframes.get(i + 1);
            if (t >= a.time && t <= b.time) {
                prev = a;
                next = b;
                break;
            }
        }
        float span = next.time - prev.time;
        float localT = span > 0.0001f ? (t - prev.time) / span : 0f;
        BonePose.lerp(prev.pose, next.pose, localT, out);
    }
}
