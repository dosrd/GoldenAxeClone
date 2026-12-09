package engine.rig;

import engine.gl.GLRenderer;
import engine.gl.GLTexture;
import infra.Direction;
import java.util.HashMap;
import java.util.Map;

/**
 * Hierarchical 2D Skeletal Rig for high-resolution painted characters.
 *
 * Drives fluid 60 FPS gestures, breathing idles, expressive head tilts,
 * multi-hit sword combos with glowing HDR weapon slash trails, magic poses,
 * and soft GPU contact shadows directly from Golden Axe's live animation states.
 */
public class CharacterRig {

    private final Map<String, RigPart> parts = new HashMap<>();
    private final Map<String, RigAnimation> animations = new HashMap<>();
    private final BonePose currentPose = new BonePose();
    private final WeaponTrail weaponTrail;

    private float tintR = 1f, tintG = 1f, tintB = 1f;
    private String lastAnimKey = "";
    private float animElapsed = 0f;
    private long lastUpdateNanos = System.nanoTime();

    // Anatomical anchor offsets (in virtual pixels relative to feet at 0,0)
    private final float pelvisY;
    private final float torsoOffsetY;
    private final float headOffsetX;
    private final float headOffsetY;
    private final float shoulderFrontX, shoulderFrontY;
    private final float shoulderBackX, shoulderBackY;
    private final float hipFrontX, hipFrontY;
    private final float hipBackX, hipBackY;
    private final float handOffX, handOffY;
    private final float weaponLen;

    public CharacterRig(String assetPrefix, float scale,
                        float trailR, float trailG, float trailB) {
        this.weaponTrail = new WeaponTrail(trailR, trailG, trailB);

        boolean isHeninger = "heninger".equals(assetPrefix);

        if (isHeninger) {
            this.pelvisY        = -34.5f * scale;
            this.torsoOffsetY   =  -2.0f * scale;
            this.headOffsetX    =   0.8f * scale;
            this.headOffsetY    = -18.5f * scale;
            this.shoulderFrontX =  -7.2f * scale;
            this.shoulderFrontY = -15.8f * scale;
            this.shoulderBackX  =   6.6f * scale;
            this.shoulderBackY  = -15.4f * scale;
            this.hipFrontX      =   2.6f * scale;
            this.hipFrontY      =   1.2f * scale;
            this.hipBackX       =  -3.0f * scale;
            this.hipBackY       =   1.2f * scale;
            this.handOffX       =  -3.2f * scale;
            this.handOffY       =  18.5f * scale;
            this.weaponLen      =  34.0f * scale;
        } else {
            // Heroic balanced 7.5-head Conan/barbarian proportions (legs ~51% of height!)
            this.pelvisY        = -36.5f * scale;
            this.torsoOffsetY   =  -1.5f * scale;
            this.headOffsetX    =  -0.5f * scale;
            this.headOffsetY    = -18.2f * scale;
            this.shoulderFrontX =  -7.4f * scale;
            this.shoulderFrontY = -14.2f * scale;
            this.shoulderBackX  =   5.4f * scale;
            this.shoulderBackY  = -13.6f * scale;
            this.hipFrontX      =   2.8f * scale;
            this.hipFrontY      =   1.0f * scale;
            this.hipBackX       =  -3.2f * scale;
            this.hipBackY       =   1.0f * scale;
            this.handOffX       =  -3.0f * scale;
            this.handOffY       =  19.5f * scale;
            this.weaponLen      =  36.0f * scale;
        }

        String base = "/hd/" + assetPrefix + "/";
        if (isHeninger) {
            addPart("head",      base + "head.png",      18.0f * scale, 1.00f, 0.50f, 0.78f);
            addPart("torso",     base + "torso.png",     23.0f * scale, 1.00f, 0.50f, 0.88f);
            addPart("pelvis",    base + "pelvis.png",    16.0f * scale, 1.04f, 0.50f, 0.30f);
            addPart("arm_front", base + "arm_front.png", 23.5f * scale, 1.02f, 0.62f, 0.22f);
            addPart("arm_back",  base + "arm_back.png",  22.0f * scale, 1.02f, 0.34f, 0.22f);
            addPart("leg_back",  base + "leg_back.png",  35.5f * scale, 1.10f, 0.58f, 0.08f);
            addPart("leg_front", base + "leg_front.png", 35.5f * scale, 1.10f, 0.36f, 0.08f);
            addPart("weapon",    base + "weapon.png",    35.0f * scale, 1.00f, 0.50f, 0.86f);
        } else {
            // Muscular Ax Battler — powerful long legs, broad V-taper torso, sharp proportional head
            addPart("head",      base + "head.png",      13.6f * scale, 1.00f, 0.52f, 0.78f);
            addPart("torso",     base + "torso.png",     22.2f * scale, 0.98f, 0.50f, 0.88f);
            addPart("pelvis",    base + "pelvis.png",    16.5f * scale, 1.06f, 0.50f, 0.28f);
            addPart("arm_front", base + "arm_front.png", 24.5f * scale, 1.00f, 0.62f, 0.16f);
            addPart("arm_back",  base + "arm_back.png",  23.5f * scale, 0.90f, 0.36f, 0.16f);
            addPart("leg_back",  base + "leg_back.png",  38.0f * scale, 1.16f, 0.58f, 0.08f);
            addPart("leg_front", base + "leg_front.png", 38.0f * scale, 1.16f, 0.36f, 0.08f);
            addPart("weapon",    base + "weapon.png",    39.0f * scale, 1.06f, 0.50f, 0.87f);
        }

        buildAllGestures();
    }

    private void addPart(String name, String path, float h, float widthScale, float px, float py) {
        RigPart part = new RigPart(name, path, h, widthScale, px, py);
        if (part.isLoaded()) {
            parts.put(name, part);
        }
    }

    public boolean isReady() {
        return parts.containsKey("head") && parts.containsKey("torso")
                && parts.containsKey("leg_front");
    }

    public void setTint(float r, float g, float b) {
        this.tintR = r;
        this.tintG = g;
        this.tintB = b;
    }

    private void buildAllGestures() {
        // Angle guide (facing RIGHT, clockwise positive):
        // armFrontRot:  0 = hanging down, -35 = reaching forward/right, +35 = pulled back/left, -120 = raised high
        // legFrontRot:  0 = straight down, -24 = stepping forward/right, +24 = stepping back/left
        // weaponRot  :  0 = blade pointing UP, +65 = angled heroically forward-right, +95 = horizontal thrust

        // 1. IDLE — heroic ready stance, sword angled cleanly out in front, chest breathing
        animations.put("idle", new RigAnimation("idle", 1.5f, true)
                .key(0.00f, 0,  0.0f, 0,  3, -2, -28, -22,  -6,   8,  86, 0f)
                .key(0.50f, 0, -1.5f, 0,  0, -5, -34, -28,  -5,   7,  82, 0f)
                .key(1.00f, 0,  0.0f, 0,  3, -2, -28, -22,  -6,   8,  86, 0f));

        // 2. WALKING — fluid 60 FPS stride with natural arm counterbalance & poised blade
        animations.put("walk", new RigAnimation("walk", 0.56f, true)
                .key(0.00f, 0,  0.0f, 0,  6, -4, -18,  18, -22,  22,  92, 0f)
                .key(0.25f, 0, -2.0f, 0,  4, -2, -28,  -4,  -2,   4,  86, 0f)
                .key(0.50f, 0,  0.0f, 0,  6, -4, -42, -26,  20, -20,  78, 0f)
                .key(0.75f, 0, -2.0f, 0,  4, -2, -28,  -4,   4,  -2,  86, 0f)
                .key(1.00f, 0,  0.0f, 0,  6, -4, -18,  18, -22,  22,  92, 0f));

        // 3. RUNNING — aggressive forward lean, fast pumping stride, sword swept dramatically back
        animations.put("run", new RigAnimation("run", 0.34f, true)
                .key(0.00f, 2,  1.2f, 0, 16, -12,  32, -48, -36,  34,  112, 0f)
                .key(0.25f, 2, -2.6f, 0, 14, -10,  16, -12,  -4,   6,  104, 0f)
                .key(0.50f, 2,  1.2f, 0, 16, -12,  42,  28,  34, -36,  118, 0f)
                .key(0.75f, 2, -2.6f, 0, 14, -10,  16, -12,   6,  -4,  104, 0f)
                .key(1.00f, 2,  1.2f, 0, 16, -12,  32, -48, -36,  34,  112, 0f));

        // 4. ATTACK 1 — sweeping high-to-low forehand cleave with bright steel trail
        animations.put("attack_1", new RigAnimation("attack_1", 0.30f, false)
                .key(0.00f, -2, -1f, 0, -10,   4, -138,  26,  12, -14,   22, 0.0f)
                .key(0.35f,  4,  1f, 0,  16,  -8,  -52,  34, -22,  22,  118, 1.0f)
                .key(0.68f,  5,  2f, 0,  20, -10,  -24,  42, -24,  24,  132, 0.85f)
                .key(1.00f,  0,  0f, 0,   3,  -2,  -28, -22,  -6,   8,   86, 0.0f));

        // 5. ATTACK 2 — rising reverse upward slash
        animations.put("attack_2", new RigAnimation("attack_2", 0.32f, false)
                .key(0.00f,  2,  1f, 0,  16,  -6,   14,  38, -18,  20,  138, 0.0f)
                .key(0.38f,  5, -1f, 0, -10,   4, -118,  24,  18, -18,   48, 1.0f)
                .key(0.72f,  3, -2f, 0, -14,   6, -136,  18,  16, -16,   30, 0.75f)
                .key(1.00f,  0,  0f, 0,   3,  -2,  -28, -22,  -6,   8,   86, 0.0f));

        // 6. ATTACK 3 / HEAVY FINISHER — towering overhead execution slam!
        animations.put("attack_3", new RigAnimation("attack_3", 0.38f, false)
                .key(0.00f, -3, -3f, 0, -18, -10, -155, -130,  14, -18,   12, 0.15f)
                .key(0.40f,  6,  2f, 0,  26, -12,  -36,  -24, -28,  28,  132, 1.0f)
                .key(0.74f,  7,  3f, 0,  30, -14,  -16,  -10, -30,  30,  142, 0.90f)
                .key(1.00f,  0,  0f, 0,   3,  -2,  -28,  -22,  -6,   8,   86, 0.0f));

        // 7. CLOSE-QUARTERS POMMEL / BASH (attack_5 / attack_6)
        animations.put("attack_bash", new RigAnimation("attack_bash", 0.28f, false)
                .key(0.00f, -2,  0f, 0,  -8,   2,   12,  20,  10, -12,   72, 0.0f)
                .key(0.42f,  6,  1f, 0,  20, -10,  -68, -42, -22,  22,   96, 0.85f)
                .key(1.00f,  0,  0f, 0,   3,  -2,  -28, -22,  -6,   8,   86, 0.0f));

        // 8. RUNNING CHARGE ATTACK
        animations.put("running_attack", new RigAnimation("running_attack", 0.34f, false)
                .key(0.00f,  4,  0f, 0,  24, -14,   36, -42, -32,  32,  112, 0.4f)
                .key(0.45f,  8,  1f, 0,  30, -16,  -72,  44, -36,  36,  108, 1.0f)
                .key(1.00f,  2,  0f, 0,  12,  -6,  -28, -22,  -8,  10,   86, 0.0f));

        // 9. SPECIAL BACK-ATTACK (dramatic spinning whirlwind slash)
        animations.put("attack_special", new RigAnimation("attack_special", 0.44f, false)
                .key(0.00f,  0, -2f,   0, -16,  -8, -120,  38,  18, -18,   30, 0.4f)
                .key(0.35f,  2, -5f, -12,  22, -12,  -62,  52, -28,  28,  124, 1.0f)
                .key(0.70f, -4, -3f,  10, -24,  12,   78, -58,  26, -26, -110, 1.0f)
                .key(1.00f,  0,  0f,   0,   3,  -2,  -28, -22,  -6,   8,   86, 0.0f));

        // 10. JUMPING & JUMP ATTACK
        animations.put("jump", new RigAnimation("jump", 0.50f, false)
                .key(0.00f,  0, -2f, 0,   8,  -6,  -65, -45, -32,  18,   52, 0f)
                .key(0.50f,  0, -4f, 0,  12,  -8,  -88, -55, -40,  24,   42, 0f)
                .key(1.00f,  0,  0f, 0,   6,  -4,  -38, -28, -16,  14,   76, 0f));

        animations.put("jump_attack", new RigAnimation("jump_attack", 0.34f, false)
                .key(0.00f,  0, -3f, 0, -14,  -8, -145, -55, -36,  24,   18, 0.3f)
                .key(0.45f,  4,  0f, 0,  24, -12,  -34,  38, -26,  30,  136, 1.0f)
                .key(1.00f,  2,  0f, 0,  14,  -6,  -26,  24, -18,  20,  120, 0.5f));

        // 11. USING MAGIC — heroic blade raised skyward, roaring battle-cry!
        animations.put("magic", new RigAnimation("magic", 0.90f, true)
                .key(0.00f,  0, -1f, 0, -14, -22, -162, -128,  10, -12,    4, 0.7f)
                .key(0.50f,  0, -3f, 0, -18, -26, -172, -138,  12, -14,   -4, 1.0f)
                .key(1.00f,  0, -1f, 0, -14, -22, -162, -128,  10, -12,    4, 0.7f));

        // 12. STUNNED / HIT RECOIL
        animations.put("stunned", new RigAnimation("stunned", 0.35f, false)
                .key(0.00f, -4,  0f, -6, -22, -20,   24, -36,  16, -14,   98, 0f)
                .key(0.50f, -6,  1f, -8, -26, -24,   34, -44,  20, -18,  108, 0f)
                .key(1.00f, -1,  0f,  0,  -6,  -6,  -12, -16,   4,  -6,   86, 0f));

        // 13. KNOCK DOWN / DEAD — dramatic fall flat on back
        animations.put("knock_down", new RigAnimation("knock_down", 0.45f, false)
                .key(0.00f, -4, -4f, -35, -18, -16,  -65, -45, -30,  15,   45, 0f)
                .key(0.55f, -6, 10f, -75, -10, -12,  -85, -60, -18,  10,   35, 0f)
                .key(1.00f, -6, 18f, -88,  -4,  -6,  -90, -70,  -8,   6,   25, 0f));

        // 14. STAND UP — pushing back up into combat stance
        animations.put("stand_up", new RigAnimation("stand_up", 0.40f, false)
                .key(0.00f, -4, 14f, -55,  18, -12,  -45, -35, -28,  20,   80, 0f)
                .key(0.55f, -1,  5f, -16,  20, -10,  -36, -24, -18,  16,   84, 0f)
                .key(1.00f,  0,  0f,   0,   3,  -2,  -28, -22,  -6,   8,   86, 0f));
    }

    private String mapGameAnimToRig(String gameAnimName) {
        if (gameAnimName == null) return "idle";
        return switch (gameAnimName) {
            case "idle", "stand_by", "resting", "appearance" -> "idle";
            case "walking_down", "walking_up", "walk_to" -> "walk";
            case "running" -> "run";
            case "running_attack" -> "running_attack";
            case "jumping" -> "jump";
            case "jumping_attack", "jumping_death_stab" -> "jump_attack";
            case "attack_1" -> "attack_1";
            case "attack_2" -> "attack_2";
            case "attack_3", "attack_7" -> "attack_3";
            case "attack_5", "attack_6", "grab_and_throw" -> "attack_bash";
            case "attack_special", "attack_special_return" -> "attack_special";
            case "using_magic" -> "magic";
            case "stunned_1", "stunned_2" -> "stunned";
            case "knock_down", "dying", "dead", "thrown" -> "knock_down";
            case "stand_up" -> "stand_up";
            default -> "idle";
        };
    }

    public void draw(GLRenderer g, String gameAnimName,
                     double wx, double wy, double wz,
                     int cameraX, int cameraY,
                     Direction direction, boolean blink,
                     double scaleX, double scaleY) {
        long now = System.nanoTime();
        float dt = Math.min(0.05f, (now - lastUpdateNanos) / 1_000_000_000f);
        lastUpdateNanos = now;

        String rigKey = mapGameAnimToRig(gameAnimName);
        if (!rigKey.equals(lastAnimKey)) {
            lastAnimKey = rigKey;
            animElapsed = 0f;
            if (!rigKey.startsWith("attack") && !rigKey.equals("running_attack") && !rigKey.equals("jump_attack")) {
                weaponTrail.clear();
            }
        } else {
            animElapsed += dt;
        }

        RigAnimation anim = animations.getOrDefault(rigKey, animations.get("idle"));
        anim.sample(animElapsed, currentPose);

        float dir = (direction == Direction.LEFT) ? -1f : 1f;
        float footX = (float) (wx - cameraX);
        float footY = (float) (wy + wz - cameraY);

        float rootX = footX + currentPose.rootX * dir * (float) scaleX;
        float rootY = footY + pelvisY * (float) scaleY + currentPose.rootY * (float) scaleY;
        float rootRad = (float) Math.toRadians(currentPose.rootRot * dir);

        if (blink) {
            int phase = (int) (now * 0.00000005) % 3;
            if (phase == 1) g.setFlash(1f, 0.2f, 0.1f, 0.85f);
            else if (phase == 2) g.setFlash(1f, 1f, 1f, 0.85f);
            else g.setFlash(1f, 1f, 1f, 0f);
        } else {
            g.setFlash(1f, 1f, 1f, 0f);
        }

        g.setLit(true);
        g.setIsSprite(true);
        g.setNormalStrength(1.55f);
        g.setEmissive(0.10f);

        float sx = (float) scaleX * dir;
        float sy = (float) scaleY;

        float torsoAngle = rootRad + (float) Math.toRadians(currentPose.torsoRot * dir);
        float[] torsoPos = localToWorld(rootX, rootY, rootRad, 0, torsoOffsetY * sy);

        // 1. Back Arm (far shoulder)
        float[] shBack = localToWorld(torsoPos[0], torsoPos[1], torsoAngle,
                shoulderBackX * sx, shoulderBackY * sy);
        float armBackAngle = torsoAngle + (float) Math.toRadians(currentPose.armBackRot * dir);
        drawPart(g, "arm_back", shBack[0], shBack[1], sx, sy, armBackAngle);

        // 2. Back Leg (behind pelvis)
        float[] hipBack = localToWorld(rootX, rootY, rootRad, hipBackX * sx, hipBackY * sy);
        float legBackAngle = rootRad + (float) Math.toRadians(currentPose.legBackRot * dir);
        drawPart(g, "leg_back", hipBack[0], hipBack[1], sx, sy, legBackAngle);

        // 3. Front Leg (slightly behind loincloth belt)
        float[] hipFront = localToWorld(rootX, rootY, rootRad, hipFrontX * sx, hipFrontY * sy);
        float legFrontAngle = rootRad + (float) Math.toRadians(currentPose.legFrontRot * dir);
        drawPart(g, "leg_front", hipFront[0], hipFront[1], sx, sy, legFrontAngle);

        // 4. Pelvis / Loincloth / Armor Skirt (cleanly covers both hip joints!)
        drawPart(g, "pelvis", rootX, rootY, sx, sy, rootRad);

        // 5. Torso
        drawPart(g, "torso", torsoPos[0], torsoPos[1], sx, sy, torsoAngle);

        // 6. Head (seated squarely on neck)
        float[] headPos = localToWorld(torsoPos[0], torsoPos[1], torsoAngle,
                headOffsetX * sx, headOffsetY * sy);
        float headAngle = torsoAngle + (float) Math.toRadians(currentPose.headRot * dir);
        drawPart(g, "head", headPos[0], headPos[1], sx, sy, headAngle);

        // 7. Weapon attached to Front Arm's gripping hand
        float[] shFront = localToWorld(torsoPos[0], torsoPos[1], torsoAngle,
                shoulderFrontX * sx, shoulderFrontY * sy);
        float armFrontAngle = torsoAngle + (float) Math.toRadians(currentPose.armFrontRot * dir);
        float[] handPos = localToWorld(shFront[0], shFront[1], armFrontAngle,
                handOffX * sx, handOffY * sy);
        float weaponAngle = armFrontAngle + (float) Math.toRadians(currentPose.weaponRot * dir);
        drawPart(g, "weapon", handPos[0], handPos[1], sx, sy, weaponAngle);

        // Track & draw glowing HDR weapon slash ribbon during attacks
        float[] tipPos = localToWorld(handPos[0], handPos[1], weaponAngle, 0, -weaponLen * sy);
        weaponTrail.push(handPos[0], handPos[1], tipPos[0], tipPos[1], currentPose.trailAlpha);

        // 8. Front Arm (drawn over weapon hilt so hand grips cleanly)
        drawPart(g, "arm_front", shFront[0], shFront[1], sx, sy, armFrontAngle);

        g.setFlash(1f, 1f, 1f, 0f);
        weaponTrail.draw(g);
    }

    public void drawShadow(GLRenderer g, double wx, double wy, double wz,
                           int cameraX, int cameraY, double jumpHeight) {
        float sx = (float) (wx - cameraX);
        float sy = (float) (wy + wz - cameraY + 1);
        float radiusX = (float) Math.max(8.0, 17.5 - jumpHeight * 0.12);
        float radiusY = (float) Math.max(2.5, 5.2 - jumpHeight * 0.04);
        float alpha = (float) Math.max(0.16, 0.48 - jumpHeight * 0.005);
        g.drawSoftEllipseShadow(sx, sy, radiusX, radiusY, alpha);
    }

    private void drawPart(GLRenderer g, String partName,
                          float x, float y, float scaleX, float scaleY, float angleRad) {
        RigPart p = parts.get(partName);
        if (p == null) return;
        GLTexture tex = p.getTexture(g);
        if (tex == null) return;
        g.drawRigPartQuad(tex, x, y,
                p.width, p.height,
                p.pivotX, p.pivotY,
                scaleX, scaleY, angleRad,
                tintR, tintG, tintB);
    }

    private static float[] localToWorld(float px, float py, float angleRad, float lx, float ly) {
        float c = (float) Math.cos(angleRad);
        float s = (float) Math.sin(angleRad);
        return new float[]{
            px + lx * c - ly * s,
            py + lx * s + ly * c
        };
    }
}
