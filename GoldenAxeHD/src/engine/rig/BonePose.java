package engine.rig;

/**
 * Pose snapshot of all skeletal bones for 60 FPS interpolated 2D character animation.
 * All angles are in degrees (clockwise positive in screen space when facing RIGHT).
 */
public class BonePose {

    public float rootX, rootY, rootRot;
    public float torsoRot;
    public float headRot;
    public float armFrontRot;
    public float armBackRot;
    public float legFrontRot;
    public float legBackRot;
    public float weaponRot;
    public float trailAlpha; // > 0 emits glowing weapon slash ribbon

    public BonePose() {
    }

    public BonePose(float rootX, float rootY, float rootRot,
                    float torsoRot, float headRot,
                    float armFrontRot, float armBackRot,
                    float legFrontRot, float legBackRot,
                    float weaponRot, float trailAlpha) {
        this.rootX = rootX;
        this.rootY = rootY;
        this.rootRot = rootRot;
        this.torsoRot = torsoRot;
        this.headRot = headRot;
        this.armFrontRot = armFrontRot;
        this.armBackRot = armBackRot;
        this.legFrontRot = legFrontRot;
        this.legBackRot = legBackRot;
        this.weaponRot = weaponRot;
        this.trailAlpha = trailAlpha;
    }

    public static void lerp(BonePose a, BonePose b, float t, BonePose out) {
        // Smoothstep easing for fluid, weighty 60 FPS motion
        float s = t * t * (3f - 2f * t);
        out.rootX = a.rootX + (b.rootX - a.rootX) * s;
        out.rootY = a.rootY + (b.rootY - a.rootY) * s;
        out.rootRot = a.rootRot + (b.rootRot - a.rootRot) * s;
        out.torsoRot = a.torsoRot + (b.torsoRot - a.torsoRot) * s;
        out.headRot = a.headRot + (b.headRot - a.headRot) * s;
        out.armFrontRot = a.armFrontRot + (b.armFrontRot - a.armFrontRot) * s;
        out.armBackRot = a.armBackRot + (b.armBackRot - a.armBackRot) * s;
        out.legFrontRot = a.legFrontRot + (b.legFrontRot - a.legFrontRot) * s;
        out.legBackRot = a.legBackRot + (b.legBackRot - a.legBackRot) * s;
        out.weaponRot = a.weaponRot + (b.weaponRot - a.weaponRot) * s;
        out.trailAlpha = a.trailAlpha + (b.trailAlpha - a.trailAlpha) * t;
    }
}
