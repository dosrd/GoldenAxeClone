package game;

import com.jme3.anim.AnimComposer;
import com.jme3.anim.tween.action.Action;
import com.jme3.asset.AssetManager;
import com.jme3.material.Material;
import com.jme3.math.ColorRGBA;
import com.jme3.math.FastMath;
import com.jme3.math.Quaternion;
import com.jme3.math.Vector3f;
import com.jme3.renderer.queue.RenderQueue.ShadowMode;
import com.jme3.scene.Geometry;
import com.jme3.scene.Node;
import com.jme3.scene.Spatial;
import com.jme3.scene.control.BillboardControl;
import com.jme3.scene.shape.Quad;
import java.util.ArrayList;
import java.util.List;

/**
 * Realistic human-proportioned 3D skeletal fighter with:
 * - Non-looping one-shot animation clamping (no glitchy death/attack loops)
 * - Ground-aligned knockdowns & Getting_Up recovery
 * - 3/4 camera-facing combat stance (face, muscles & blade always readable!)
 * - Enemy attack windup telegraph + emissive hit-flash + floating 3D HP bars
 */
public class Fighter3D {

    public enum HeroType {
        AX("AX BATTLER", "Models/Realistic/Brute.glb", 1.32f),
        TYRIS("TYRIS FLARE", "Models/Realistic/Maria_WProp_J_J_Ong.glb", 1.32f),
        GILIUS("GILIUS THUNDERHEAD", "Models/Realistic/Paladin_WProp_J_Nordstrom.glb", 1.24f);

        public final String displayName;
        public final String modelPath;
        public final float scale;

        HeroType(String displayName, String modelPath, float scale) {
            this.displayName = displayName;
            this.modelPath = modelPath;
            this.scale = scale;
        }
    }

    public enum Role { PLAYER, ENEMY_KNIGHT, ENEMY_BOSS, ENEMY_THIEF }

    public enum CombatState {
        IDLE, WALK, RUN, JUMP,
        WINDUP,
        ATTACK_1, ATTACK_2, ATTACK_3, SPECIAL_SPIN, MAGIC,
        HIT, KNOCKDOWN, GET_UP, DEAD, CHEER
    }

    // 3/4 camera-facing yaw (~68 deg instead of pure 90 deg) so faces & swings read cleanly!
    private static final float YAW_RIGHT = 1.18f;
    private static final float YAW_LEFT  = -1.18f;

    public final Node root = new Node("FighterRoot");
    public final Role role;
    public final String name;
    public final float bodyRadius;

    private final Spatial model;
    private final AnimComposer animComposer;
    private final MixamoAnimRetargeter retargeter;
    private final List<Material> clonedMaterials = new ArrayList<>();
    private final List<ColorRGBA> baseColors = new ArrayList<>();

    // Floating 3D enemy health bar
    private Node hpBarNode;
    private Geometry hpBarFill;

    private String currentAnim = "";
    private Action currentAction = null;
    private boolean animLooping = true;
    private float currentClipDuration = 1.0f;

    public Vector3f pos = new Vector3f();
    public Vector3f vel = new Vector3f();
    public boolean facingRight = true;
    private float currentYaw = YAW_RIGHT;

    public int hp = 100;
    public int maxHp = 100;
    public int lives = 3;
    public int potions = 3;

    public CombatState state = CombatState.IDLE;
    public float stateTimer = 0f;
    public float attackCooldown = 0f;
    public float hitFlashTimer = 0f;
    public boolean attackHitApplied = false;
    public boolean slashVisualSpawned = false;
    public boolean comboQueued = false;
    public boolean onGround = true;
    public float aiDecisionTimer = 0.5f;
    public float flankSide = 1f; // +1 right of player, -1 left of player
    public boolean removed = false;

    public Fighter3D(AssetManager am, MixamoAnimRetargeter retargeter,
                     String name, Role role, String modelPath,
                     float scale, ColorRGBA tint) {
        this.name = name;
        this.role = role;
        this.retargeter = retargeter;
        this.bodyRadius = (role == Role.ENEMY_BOSS) ? 0.92f
                : (role == Role.ENEMY_THIEF ? 0.55f : 0.72f);

        this.model = am.loadModel(modelPath);
        this.model.setShadowMode(ShadowMode.CastAndReceive);
        this.model.setLocalScale(scale);
        this.model.setLocalTranslation(0f, 0f, 0f);

        prepareMaterials(this.model, tint);
        this.animComposer = retargeter.attachClipsToCharacter(this.model);
        root.attachChild(this.model);

        if (role != Role.PLAYER) {
            buildFloatingHpBar(am, role == Role.ENEMY_BOSS ? 3.25f : 2.60f);
        }

        playAnim("Idle", true, 1.0f);
    }

    private void buildFloatingHpBar(AssetManager am, float heightY) {
        hpBarNode = new Node("EnemyHpBar");
        hpBarNode.setLocalTranslation(0f, heightY, 0f);
        hpBarNode.addControl(new BillboardControl());

        float bw = (role == Role.ENEMY_BOSS) ? 1.65f : 1.15f;
        float bh = 0.14f;

        Material bgMat = new Material(am, "Common/MatDefs/Misc/Unshaded.j3md");
        bgMat.setColor("Color", new ColorRGBA(0.08f, 0.05f, 0.05f, 0.85f));
        Geometry bg = new Geometry("HpBg", new Quad(bw + 0.06f, bh + 0.06f));
        bg.setMaterial(bgMat);
        bg.setLocalTranslation(-(bw + 0.06f) * 0.5f, -0.03f, -0.01f);
        hpBarNode.attachChild(bg);

        Material fillMat = new Material(am, "Common/MatDefs/Misc/Unshaded.j3md");
        fillMat.setColor("Color", role == Role.ENEMY_BOSS
                ? new ColorRGBA(1.0f, 0.35f, 0.12f, 1f)
                : new ColorRGBA(0.92f, 0.18f, 0.18f, 1f));
        hpBarFill = new Geometry("HpFill", new Quad(bw, bh));
        hpBarFill.setMaterial(fillMat);
        hpBarFill.setLocalTranslation(-bw * 0.5f, 0f, 0f);
        hpBarNode.attachChild(hpBarFill);

        root.attachChild(hpBarNode);
    }

    private void prepareMaterials(Spatial s, ColorRGBA tint) {
        s.depthFirstTraversal(sp -> {
            if (sp instanceof Geometry geo) {
                Material cloned = geo.getMaterial().clone();
                ColorRGBA base = ColorRGBA.White.clone();
                if (cloned.getParam("BaseColor") != null) {
                    ColorRGBA cur = (ColorRGBA) cloned.getParamValue("BaseColor");
                    base = cur != null ? cur.clone() : ColorRGBA.White.clone();
                    if (tint != null) base = base.mult(tint);
                    cloned.setColor("BaseColor", base.clone());
                } else if (cloned.getParam("Diffuse") != null) {
                    base = tint != null ? tint.clone() : ColorRGBA.White.clone();
                    cloned.setColor("Diffuse", base.clone());
                }
                geo.setMaterial(cloned);
                clonedMaterials.add(cloned);
                baseColors.add(base);
            }
        });
    }

    private void setMaterialFlash(ColorRGBA flashCol, float strength) {
        for (int i = 0; i < clonedMaterials.size(); i++) {
            Material m = clonedMaterials.get(i);
            ColorRGBA base = baseColors.get(i);
            ColorRGBA out = base.clone().interpolateLocal(flashCol, strength);
            if (m.getParam("BaseColor") != null) {
                m.setColor("BaseColor", out);
            } else if (m.getParam("Diffuse") != null) {
                m.setColor("Diffuse", out);
            }
        }
    }

    public void playAnim(String clipName, boolean loop, float speed) {
        if (animComposer == null) return;
        if (clipName.equals(currentAnim) && loop == animLooping) return;
        if (!animComposer.getAnimClipsNames().contains(clipName)) {
            clipName = "Idle";
            if (!animComposer.getAnimClipsNames().contains(clipName)) return;
        }
        animComposer.reset();
        currentAction = animComposer.setCurrentAction(clipName);
        if (currentAction != null) {
            currentAction.setSpeed(speed);
        }
        animLooping = loop;
        currentClipDuration = retargeter.getClipLength(clipName);
        currentAnim = clipName;
    }

    public void setPosition(float x, float y, float z) {
        pos.set(x, y, z);
        root.setLocalTranslation(pos);
    }

    public void setFacingInstant(boolean right) {
        this.facingRight = right;
        this.currentYaw = right ? YAW_RIGHT : YAW_LEFT;
        root.setLocalRotation(new Quaternion().fromAngleAxis(currentYaw, Vector3f.UNIT_Y));
    }

    public void triggerEnemyWindup() {
        if (state == CombatState.DEAD || state == CombatState.HIT
                || state == CombatState.KNOCKDOWN || state == CombatState.GET_UP) {
            return;
        }
        state = CombatState.WINDUP;
        stateTimer = 0.28f;
        vel.x = 0f;
        vel.z = 0f;
        currentAnim = "";
        playAnim("Attack1", false, 0.45f); // dramatic slow raise telegraph!
    }

    public void triggerAttack() {
        if (state == CombatState.DEAD || state == CombatState.HIT
                || state == CombatState.KNOCKDOWN || state == CombatState.GET_UP
                || state == CombatState.MAGIC) {
            return;
        }
        if (!onGround) {
            startAttackState(CombatState.ATTACK_1);
            currentAnim = "";
            playAnim("JumpAttack", false, 1.55f);
            return;
        }
        if (state == CombatState.ATTACK_1 || state == CombatState.ATTACK_2) {
            comboQueued = true;
            return;
        }
        if (state == CombatState.ATTACK_3 || state == CombatState.SPECIAL_SPIN) {
            return;
        }
        startAttackState(CombatState.ATTACK_1);
    }

    public void triggerSpecialSpin() {
        if (state == CombatState.DEAD || state == CombatState.HIT
                || state == CombatState.KNOCKDOWN || state == CombatState.GET_UP
                || state == CombatState.MAGIC) {
            return;
        }
        startAttackState(CombatState.SPECIAL_SPIN);
    }

    public void triggerMagic() {
        if (potions <= 0 || state == CombatState.DEAD || state == CombatState.MAGIC) return;
        potions--;
        state = CombatState.MAGIC;
        stateTimer = 1.15f;
        vel.x = 0f;
        vel.z = 0f;
        currentAnim = "";
        playAnim("Magic", false, 1.15f);
    }

    public void triggerJump() {
        if (!onGround || state == CombatState.DEAD || state == CombatState.HIT
                || state == CombatState.KNOCKDOWN || state == CombatState.GET_UP
                || state == CombatState.MAGIC) {
            return;
        }
        onGround = false;
        vel.y = 10.8f;
        state = CombatState.JUMP;
        currentAnim = "";
        playAnim("Jump", false, 1.3f);
    }

    private void startAttackState(CombatState next) {
        state = next;
        attackHitApplied = false;
        slashVisualSpawned = false;
        comboQueued = false;
        currentAnim = "";
        float dir = facingRight ? 1f : -1f;
        switch (next) {
            case ATTACK_1 -> {
                stateTimer = 0.44f;
                vel.x = dir * 3.4f; // crisp forward combat step!
                playAnim("Attack1", false, 1.85f);
            }
            case ATTACK_2 -> {
                stateTimer = 0.46f;
                vel.x = dir * 3.8f;
                playAnim("Attack2", false, 1.85f);
            }
            case ATTACK_3 -> {
                stateTimer = 0.56f;
                vel.x = dir * 4.5f;
                playAnim("Attack3", false, 1.70f);
            }
            case SPECIAL_SPIN -> {
                stateTimer = 0.66f;
                vel.x = dir * 2.2f;
                playAnim("Spin", false, 1.65f);
            }
            default -> { }
        }
    }

    public void takeHit(int damage, float knockDirX, boolean heavyKnockdown) {
        if (state == CombatState.DEAD || state == CombatState.KNOCKDOWN) return;
        hp = Math.max(0, hp - damage);
        hitFlashTimer = 0.16f;
        // Grounded knockback slide (NO bogus upward pop — Death mocap falls cleanly to ground!)
        vel.x = knockDirX * (heavyKnockdown ? 6.5f : 3.4f);
        vel.z = 0f;
        pos.y = 0f;
        vel.y = 0f;
        onGround = true;
        currentAnim = "";

        if (hp <= 0) {
            state = CombatState.DEAD;
            stateTimer = 2.6f;
            playAnim("Death", false, 1.35f);
            if (hpBarNode != null) hpBarNode.setCullHint(Spatial.CullHint.Always);
        } else if (heavyKnockdown) {
            state = CombatState.KNOCKDOWN;
            stateTimer = 1.65f;
            playAnim("Death", false, 1.45f);
        } else {
            state = CombatState.HIT;
            stateTimer = 0.34f;
            playAnim("Hit", false, 1.55f);
        }
    }

    public boolean isInActiveAttackWindow() {
        if (attackHitApplied) return false;
        return switch (state) {
            case ATTACK_1 -> stateTimer < 0.28f && stateTimer > 0.08f;
            case ATTACK_2 -> stateTimer < 0.30f && stateTimer > 0.08f;
            case ATTACK_3 -> stateTimer < 0.36f && stateTimer > 0.10f;
            case SPECIAL_SPIN -> stateTimer < 0.48f && stateTimer > 0.12f;
            default -> false;
        };
    }

    public boolean isSolidCollider() {
        return state != CombatState.DEAD && state != CombatState.KNOCKDOWN && state != CombatState.GET_UP;
    }

    public void updatePhysicsAndState(float tpf, float minX, float maxX) {
        if (attackCooldown > 0f) attackCooldown -= tpf;

        // Visual feedback: bright hit-flash or red enemy windup warning glint
        if (hitFlashTimer > 0f) {
            hitFlashTimer -= tpf;
            setMaterialFlash(new ColorRGBA(1.0f, 0.35f, 0.25f, 1f), Math.min(1f, hitFlashTimer * 5f));
        } else if (state == CombatState.WINDUP) {
            setMaterialFlash(new ColorRGBA(1.0f, 0.18f, 0.12f, 1f), 0.45f);
        } else {
            setMaterialFlash(ColorRGBA.White, 0f);
        }

        // Clamp non-looping one-shot animations on their final pose (prevents death/attack glitch-loop!)
        if (!animLooping && animComposer != null && currentAction != null) {
            double t = animComposer.getTime(AnimComposer.DEFAULT_LAYER);
            if (t >= Math.max(0.05, currentClipDuration - 0.05)) {
                currentAction.setSpeed(0f);
            }
        }

        // Update floating enemy HP bar
        if (hpBarFill != null && hp > 0) {
            float r = Math.max(0.001f, hp / (float) maxHp);
            hpBarFill.setLocalScale(r, 1f, 1f);
        }

        // Smooth 3/4 camera-facing yaw
        float targetYaw = facingRight ? YAW_RIGHT : YAW_LEFT;
        float diff = targetYaw - currentYaw;
        currentYaw += diff * Math.min(1f, tpf * 16f);
        root.setLocalRotation(new Quaternion().fromAngleAxis(currentYaw, Vector3f.UNIT_Y));

        // Gravity & Jump physics
        if (!onGround) {
            vel.y -= 28.0f * tpf;
            pos.y += vel.y * tpf;
            if (pos.y <= 0f) {
                pos.y = 0f;
                vel.y = 0f;
                onGround = true;
                if (state == CombatState.JUMP) {
                    state = CombatState.IDLE;
                    playAnim("Idle", true, 1.0f);
                }
            }
        }

        pos.x += vel.x * tpf;
        pos.z += vel.z * tpf;

        // Ground friction on knockback & forward combat lunges
        boolean sliding = state == CombatState.HIT || state == CombatState.KNOCKDOWN
                || state == CombatState.DEAD || state == CombatState.ATTACK_1
                || state == CombatState.ATTACK_2 || state == CombatState.ATTACK_3
                || state == CombatState.SPECIAL_SPIN;
        if (sliding) {
            vel.x *= (float) Math.pow(0.015, tpf);
        }

        pos.x = FastMath.clamp(pos.x, minX, maxX);
        pos.z = FastMath.clamp(pos.z, Stage1World3D.ROAD_MIN_Z, Stage1World3D.ROAD_MAX_Z);
        root.setLocalTranslation(pos);

        // State transitions & smooth combo / knockdown / get-up lifecycle
        if (stateTimer > 0f) {
            stateTimer -= tpf;
            if (stateTimer <= 0f) {
                if (state == CombatState.WINDUP) {
                    startAttackState(CombatState.ATTACK_1);
                } else if (state == CombatState.ATTACK_1 && comboQueued) {
                    startAttackState(CombatState.ATTACK_2);
                } else if (state == CombatState.ATTACK_2 && comboQueued) {
                    startAttackState(CombatState.ATTACK_3);
                } else if (state == CombatState.KNOCKDOWN) {
                    // Stand back up smoothly with real Mixamo Getting_Up mocap!
                    state = CombatState.GET_UP;
                    stateTimer = 0.95f;
                    vel.x = 0f;
                    currentAnim = "";
                    playAnim("GetUp", false, 1.9f);
                } else if (state == CombatState.DEAD) {
                    if (role != Role.PLAYER) {
                        removed = true;
                    }
                } else if (state != CombatState.CHEER) {
                    state = CombatState.IDLE;
                    playAnim("Idle", true, 1.0f);
                }
            }
        }
    }
}
