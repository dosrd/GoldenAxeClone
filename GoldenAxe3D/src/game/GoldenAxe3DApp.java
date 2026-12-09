package game;

import com.jme3.app.SimpleApplication;
import com.jme3.effect.ParticleEmitter;
import com.jme3.effect.ParticleMesh;
import com.jme3.font.BitmapText;
import com.jme3.input.KeyInput;
import com.jme3.input.controls.ActionListener;
import com.jme3.input.controls.KeyTrigger;
import com.jme3.light.PointLight;
import com.jme3.material.Material;
import com.jme3.math.ColorRGBA;
import com.jme3.math.FastMath;
import com.jme3.math.Quaternion;
import com.jme3.math.Vector3f;
import com.jme3.scene.Geometry;
import com.jme3.scene.Node;
import com.jme3.scene.shape.Box;
import com.jme3.scene.shape.Cylinder;
import com.jme3.scene.shape.Quad;
import com.jme3.system.AppSettings;
import com.jme3.ui.Picture;
import game.Fighter3D.CombatState;
import game.Fighter3D.HeroType;
import game.Fighter3D.Role;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import javax.imageio.ImageIO;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * Golden Axe 3D — Real 3D-Character 2.5D Stage 1 Wilderness Demo (jMonkeyEngine 3.7).
 */
public class GoldenAxe3DApp extends SimpleApplication implements ActionListener {

    private enum ScreenMode { HERO_SELECT, STAGE_1, STAGE_CLEAR, GAME_OVER }

    private static String verifyMode = null; // "select" or "combat"
    private static String verifyOutPath = null;
    private int verifyFrames = 0;

    private final SoundEngine sound = new SoundEngine();
    private final Stage1World3D world = new Stage1World3D();
    private final MixamoAnimRetargeter retargeter = new MixamoAnimRetargeter();

    private ScreenMode mode = ScreenMode.HERO_SELECT;
    private int selectedHeroIdx = 0;

    // 3D Hero Select Carousel
    private final Node selectNode = new Node("HeroSelect");
    private final Fighter3D[] selectHeroes = new Fighter3D[3];
    private float selectSpin = 0f;

    // Live Stage 1 Entities
    private final Node gameplayNode = new Node("Gameplay");
    private Fighter3D player;
    private final List<Fighter3D> enemies = new ArrayList<>();
    private final List<Pickup3D> pickups = new ArrayList<>();
    private final List<TimedEffect> effects = new ArrayList<>();

    // Wave & Camera progression
    private int currentWave = 0;
    private boolean waveSpawned = false;
    private float camX = 0f;
    private float shakeIntensity = 0f;
    private float hitStopTimer = 0f;
    private float storyTimer = 4.5f;
    private int comboCount = 0;
    private float comboResetTimer = 0f;
    private int score = 0;
    private float goBlinkTimer = 0f;

    // Input state
    private boolean keyLeft, keyRight, keyUp, keyDown;
    private boolean sprinting = false;
    private long lastLeftTapMs = 0, lastRightTapMs = 0;
    private boolean showHelpOverlay = false;

    // Modern HUD elements
    private final Node hudStageNode = new Node("StageHud");
    private final Node hudSelectNode = new Node("SelectHud");
    private final Node hudHelpNode = new Node("HelpHud");
    private Geometry hpBarFill;
    private final Geometry[] potionOrbs = new Geometry[6];
    private BitmapText heroNameText;
    private BitmapText waveText;
    private BitmapText scoreComboText;
    private BitmapText bannerText;
    private BitmapText goArrowText;
    private BitmapText selectTitleText;
    private BitmapText selectHeroLabel;

    private static class TimedEffect {
        Node node;
        PointLight light;
        float life, maxLife;
        ColorRGBA baseColor;

        TimedEffect(Node node, PointLight light, float maxLife, ColorRGBA baseColor) {
            this.node = node;
            this.light = light;
            this.life = maxLife;
            this.maxLife = maxLife;
            this.baseColor = baseColor;
        }
    }

    public static void main(String[] args) {
        for (int i = 0; i < args.length; i++) {
            if ("--verify-select".equals(args[i])) verifyMode = "select";
            else if ("--verify-combat".equals(args[i])) verifyMode = "combat";
            else if ("--screenshot".equals(args[i]) && i + 1 < args.length) verifyOutPath = args[++i];
        }

        GoldenAxe3DApp app = new GoldenAxe3DApp();
        app.setShowSettings(false);
        AppSettings cfg = new AppSettings(true);
        cfg.setTitle("Golden Axe 3D — Stage 1 Demo (jMonkeyEngine 3.7)  [F1: Controls | F3: Heroes]");
        cfg.setResolution(1280, 720);
        cfg.setVSync(true);
        cfg.setSamples(4); // 4x MSAA crisp 3D silhouettes — zero rough edges!
        cfg.setGammaCorrection(true);
        app.setSettings(cfg);
        app.setDisplayStatView(false);
        app.setDisplayFps(false);
        app.start();
    }

    @Override
    public void simpleInitApp() {
        flyCam.setEnabled(false);
        viewPort.setBackgroundColor(new ColorRGBA(0.32f, 0.38f, 0.46f, 1f));

        sound.init();
        retargeter.preloadMixamoClips(assetManager);
        world.build(assetManager, rootNode, viewPort);

        rootNode.attachChild(selectNode);
        rootNode.attachChild(gameplayNode);

        buildHeroSelect3D();
        buildHud();
        setupInput();

        if ("combat".equals(verifyMode)) {
            startStage1(HeroType.AX);
        } else {
            enterHeroSelect();
        }
    }

    private void buildHeroSelect3D() {
        HeroType[] types = HeroType.values();
        com.jme3.texture.Texture stoneTex = assetManager.loadTexture("Textures/stone_ruin.png");
        Material pedestalMat = new Material(assetManager, "Common/MatDefs/Light/Lighting.j3md");
        pedestalMat.setTexture("DiffuseMap", stoneTex);
        pedestalMat.setBoolean("UseMaterialColors", true);
        pedestalMat.setColor("Diffuse", new ColorRGBA(0.62f, 0.58f, 0.52f, 1f));
        pedestalMat.setColor("Ambient", new ColorRGBA(0.32f, 0.30f, 0.28f, 1f));

        for (int i = 0; i < 3; i++) {
            HeroType ht = types[i];
            float px = (i - 1) * 3.4f;
            float pz = (i == 0) ? 0.8f : -0.4f;

            Geometry ped = new Geometry("Pedestal_" + i, new Cylinder(16, 20, 1.15f, 1.3f, 0.45f, true, false));
            ped.setMaterial(pedestalMat);
            ped.setLocalRotation(new Quaternion().fromAngleAxis(FastMath.HALF_PI, Vector3f.UNIT_X));
            ped.setLocalTranslation(px, 0.22f, pz);
            selectNode.attachChild(ped);

            Fighter3D hero = new Fighter3D(assetManager, retargeter, ht.displayName, Role.PLAYER,
                    ht.modelPath, ht.scale, null);
            hero.setPosition(px, 0.45f, pz);
            hero.root.setLocalRotation(new Quaternion().fromAngleAxis(0f, Vector3f.UNIT_Y));
            selectHeroes[i] = hero;
            selectNode.attachChild(hero.root);
        }
    }

    private void enterHeroSelect() {
        mode = ScreenMode.HERO_SELECT;
        selectNode.setCullHint(Node.CullHint.Inherit);
        gameplayNode.setCullHint(Node.CullHint.Always);
        hudSelectNode.setCullHint(Node.CullHint.Inherit);
        hudStageNode.setCullHint(Node.CullHint.Always);
        world.setSunsetBossMood(false);
        updateHeroSelectHighlight();
        sound.playMusic("/wilderness.mid");
    }

    private void updateHeroSelectHighlight() {
        HeroType chosen = HeroType.values()[selectedHeroIdx];
        selectHeroLabel.setText("<  " + chosen.displayName + "  >    [ENTER / A TO FIGHT]");
        float lw = selectHeroLabel.getLineWidth();
        selectHeroLabel.setLocalTranslation((settings.getWidth() - lw) * 0.5f, 118f, 1f);

        for (int i = 0; i < 3; i++) {
            float px = (i - 1) * 3.4f;
            float pz = (i == selectedHeroIdx) ? 1.5f : -0.6f;
            selectHeroes[i].setPosition(px, 0.45f, pz);
            selectHeroes[i].playAnim(i == selectedHeroIdx ? "Idle" : "Idle", true, 1.0f);
        }
    }

    private void startStage1(HeroType heroType) {
        mode = ScreenMode.STAGE_1;
        selectNode.setCullHint(Node.CullHint.Always);
        gameplayNode.setCullHint(Node.CullHint.Inherit);
        hudSelectNode.setCullHint(Node.CullHint.Always);
        hudStageNode.setCullHint(Node.CullHint.Inherit);

        gameplayNode.detachAllChildren();
        enemies.clear();
        pickups.clear();
        for (TimedEffect e : effects) {
            if (e.light != null) rootNode.removeLight(e.light);
            if (e.node != null) e.node.removeFromParent();
        }
        effects.clear();

        player = new Fighter3D(assetManager, retargeter, heroType.displayName, Role.PLAYER,
                heroType.modelPath, heroType.scale, null);
        player.maxHp = 100;
        player.hp = 100;
        player.potions = 3;
        player.setPosition(0f, 0f, 0.5f);
        player.setFacingInstant(true);
        gameplayNode.attachChild(player.root);

        currentWave = 1;
        waveSpawned = false;
        camX = 2.0f;
        score = 0;
        comboCount = 0;
        storyTimer = "combat".equals(verifyMode) ? 0f : 4.5f;
        world.setSunsetBossMood(false);
        heroNameText.setText(heroType.displayName + "   x" + player.lives);
        bannerText.setText(storyTimer > 0f
                ? "DEATH ADDER INVADED THE CASTLE!  DEFEAT HIS LEGIONS!"
                : "");

        spawnWave(1);
        sound.playMusic("/wilderness.mid");
    }

    private void spawnWave(int wave) {
        waveSpawned = true;
        currentWave = wave;
        waveText.setText("STAGE 1: WILDERNESS  —  WAVE " + wave + " / 3");
        goArrowText.setText("");

        if (wave == 1) {
            spawnKnight("Heninger Paladin", 8.5f, 0.9f, 1.26f, 60, null, false, 1f);
            spawnKnight("Castle Guard", 11.5f, -1.2f, 1.26f, 60, new ColorRGBA(0.88f, 0.90f, 1.0f, 1f), false, -1f);
        } else if (wave == 2) {
            Fighter3D thief = new Fighter3D(assetManager, retargeter, "Magic Thief", Role.ENEMY_THIEF,
                    "Models/Realistic/Goblin_D_Shareyko.glb", 0.95f,
                    new ColorRGBA(0.45f, 0.72f, 1.25f, 1f));
            thief.maxHp = 35;
            thief.hp = 35;
            thief.setPosition(camX + 8.5f, 0f, 0.0f);
            thief.setFacingInstant(false);
            enemies.add(thief);
            gameplayNode.attachChild(thief.root);

            spawnKnight("Purple Paladin", camX + 10.5f, 1.3f, 1.28f, 70, new ColorRGBA(0.82f, 0.58f, 1.15f, 1f), false, 1f);
            spawnKnight("Purple Knight", camX + 12.8f, -1.3f, 1.28f, 70, new ColorRGBA(0.82f, 0.58f, 1.15f, 1f), false, -1f);
        } else if (wave == 3) {
            world.setSunsetBossMood(true);
            sound.playMusic("/battle_field.mid");
            bannerText.setText("BOSS WAVE: THE BAD BROTHERS!");
            storyTimer = 2.6f;
            spawnKnight("Bad Brother I", camX + 9.5f, 1.2f, 1.55f, 125, new ColorRGBA(1.20f, 0.58f, 0.48f, 1f), true, 1f);
            spawnKnight("Bad Brother II", camX + 12.0f, -1.2f, 1.55f, 125, new ColorRGBA(1.20f, 0.76f, 0.42f, 1f), true, -1f);
        }
    }

    private void spawnKnight(String name, float x, float z, float targetH, int hp,
                             ColorRGBA tint, boolean boss, float flankSide) {
        String modelPath = boss
                ? "Models/Realistic/Brute.glb"
                : (name.contains("Guard") ? "Models/Realistic/Castle_Guard_01.glb"
                        : "Models/Realistic/Paladin_WProp_J_Nordstrom.glb");

        Fighter3D e = new Fighter3D(assetManager, retargeter, name,
                boss ? Role.ENEMY_BOSS : Role.ENEMY_KNIGHT,
                modelPath, targetH, tint);
        e.flankSide = flankSide;
        e.maxHp = hp;
        e.hp = hp;
        e.setPosition(x, 0f, z);
        e.setFacingInstant(false);
        enemies.add(e);
        gameplayNode.attachChild(e.root);
    }

    @Override
    public void simpleUpdate(float tpf) {
        float dt = Math.min(tpf, 0.05f);
        world.update(dt);

        if (mode == ScreenMode.HERO_SELECT) {
            updateHeroSelect(dt);
        } else {
            updateStage1(dt);
        }

        // Automated verification capture
        if (verifyMode != null) {
            verifyFrames++;
            if ("combat".equals(verifyMode) && verifyFrames == 18) {
                player.setPosition(5.0f, 0f, 0.4f);
                player.setFacingInstant(true);
                player.triggerAttack();
                if (enemies.size() >= 2) {
                    enemies.get(0).setPosition(7.0f, 0f, 0.5f);
                    enemies.get(0).setFacingInstant(false);
                    // Put 2nd enemy knocked down flat on the road to verify ground alignment!
                    enemies.get(1).setPosition(2.4f, 0f, -0.6f);
                    enemies.get(1).takeHit(40, -1f, true);
                }
                spawnSlashArc(player.pos, true, CombatState.ATTACK_1, new ColorRGBA(1.2f, 2.0f, 2.8f, 0.9f));
                spawnHitBurst(new Vector3f(6.6f, 1.5f, 0.45f), new ColorRGBA(2.4f, 1.4f, 0.4f, 1f), 1.0f);
            }
            if (verifyFrames == 38 && verifyOutPath != null) {
                captureScreenshot(verifyOutPath);
                stop();
            }
        }
    }

    private void updateHeroSelect(float dt) {
        selectSpin += dt * 0.7f;
        for (int i = 0; i < 3; i++) {
            float yaw = (i == selectedHeroIdx) ? FastMath.sin(selectSpin) * 0.45f : 0f;
            selectHeroes[i].root.setLocalRotation(new Quaternion().fromAngleAxis(yaw, Vector3f.UNIT_Y));
        }
        cam.setLocation(new Vector3f(0f, 2.5f, 8.2f));
        cam.lookAt(new Vector3f(0f, 1.65f, 0f), Vector3f.UNIT_Y);
    }

    private void updateStage1(float dt) {
        if (hitStopTimer > 0f) {
            hitStopTimer -= dt;
            return;
        }
        if (storyTimer > 0f) {
            storyTimer -= dt;
            if (storyTimer <= 0f && mode == ScreenMode.STAGE_1) {
                bannerText.setText("");
            }
        }
        if (comboResetTimer > 0f) {
            comboResetTimer -= dt;
            if (comboResetTimer <= 0f) comboCount = 0;
        }

        // Determine wave camera lock bounds
        float waveLockX = switch (currentWave) {
            case 1 -> 6.5f;
            case 2 -> 24.0f;
            default -> 44.0f;
        };
        boolean waveCleared = enemies.isEmpty();

        // Advance camera smoothly as player moves right (locked while enemies alive)
        float targetCamX = Math.max(camX, player.pos.x + 1.5f);
        if (!waveCleared) {
            targetCamX = Math.min(targetCamX, waveLockX);
        } else if (currentWave < 3) {
            goBlinkTimer += dt;
            goArrowText.setText(((int) (goBlinkTimer * 3f) % 2 == 0) ? "GO  >>>" : "");
            if (player.pos.x >= waveLockX + 9.0f) {
                spawnWave(currentWave + 1);
            }
        } else if (mode == ScreenMode.STAGE_1) {
            mode = ScreenMode.STAGE_CLEAR;
            player.state = CombatState.CHEER;
            player.playAnim("Cheer", true, 1.0f);
            bannerText.setText("STAGE 1 CLEARED!   [F2: REPLAY | F3: HEROES]");
            goArrowText.setText("");
        }

        targetCamX = FastMath.clamp(targetCamX, 1.5f, 48.0f);
        camX += (targetCamX - camX) * Math.min(1f, dt * 4.5f);

        // Camera shake
        float shX = 0f, shY = 0f;
        if (shakeIntensity > 0.01f) {
            shX = (FastMath.nextRandomFloat() * 2f - 1f) * shakeIntensity;
            shY = (FastMath.nextRandomFloat() * 2f - 1f) * shakeIntensity;
            shakeIntensity *= (float) Math.pow(0.01, dt);
        } else {
            shakeIntensity = 0f;
        }

        cam.setLocation(new Vector3f(camX + shX, 4.1f + shY, 10.6f));
        cam.lookAt(new Vector3f(camX, 1.55f, 0f), Vector3f.UNIT_Y);

        // Update Player Movement
        float minPlayX = camX - 9.2f;
        float maxPlayX = waveCleared ? Stage1World3D.ROAD_MAX_X : (waveLockX + 9.2f);
        updatePlayerMovement();
        player.updatePhysicsAndState(dt, minPlayX, maxPlayX);

        // Spawn glowing 3D weapon slash crescent when player enters active strike window
        if (player.isInActiveAttackWindow() && !player.slashVisualSpawned) {
            player.slashVisualSpawned = true;
            ColorRGBA arcCol = (player.state == CombatState.ATTACK_3 || player.state == CombatState.SPECIAL_SPIN)
                    ? new ColorRGBA(2.6f, 1.4f, 0.35f, 0.92f)
                    : new ColorRGBA(1.1f, 2.0f, 2.8f, 0.85f);
            spawnSlashArc(player.pos, player.facingRight, player.state, arcCol);
        }

        // Player Attack Hit Detection
        if (player.isInActiveAttackWindow()) {
            boolean isSpin = player.state == CombatState.SPECIAL_SPIN;
            boolean isHeavy = player.state == CombatState.ATTACK_3 || isSpin;
            int dmg = switch (player.state) {
                case ATTACK_1 -> 15;
                case ATTACK_2 -> 18;
                case ATTACK_3 -> 28;
                case SPECIAL_SPIN -> 24;
                default -> 15;
            };
            float reachX = isSpin ? 3.2f : 2.85f;
            boolean hitAny = false;
            for (Fighter3D e : enemies) {
                if (e.state == CombatState.DEAD || e.state == CombatState.KNOCKDOWN) continue;
                float dx = e.pos.x - player.pos.x;
                float dz = Math.abs(e.pos.z - player.pos.z);
                boolean inFront = isSpin || (player.facingRight ? (dx >= -0.3f && dx <= reachX) : (dx <= 0.3f && dx >= -reachX));
                if (inFront && dz <= 1.35f) {
                    float dir = (dx >= 0f) ? 1f : -1f;
                    e.takeHit(dmg, dir, isHeavy);
                    hitAny = true;
                    score += dmg * 10;
                    comboCount++;
                    comboResetTimer = 2.2f;
                    spawnHitBurst(e.pos.add(0f, 1.45f, 0f),
                            isHeavy ? new ColorRGBA(2.8f, 1.2f, 0.22f, 1f) : new ColorRGBA(2.2f, 1.8f, 0.8f, 1f),
                            isHeavy ? 1.25f : 0.75f);
                    if (e.role == Role.ENEMY_THIEF) {
                        Pickup3D.Type pType = (FastMath.nextRandomFloat() < 0.72f) ? Pickup3D.Type.POTION : Pickup3D.Type.FOOD;
                        Pickup3D drop = new Pickup3D(assetManager, pType, e.pos.add(-dir * 1.2f, 0f, 0.3f));
                        pickups.add(drop);
                        gameplayNode.attachChild(drop.node);
                    }
                }
            }
            if (hitAny) {
                player.attackHitApplied = true;
                hitStopTimer = isHeavy ? 0.055f : 0.030f;
                shakeIntensity = Math.max(shakeIntensity, isHeavy ? 0.28f : 0.12f);
                sound.playSfxNote(isHeavy ? 48 : 54, 118);
            }
        }

        // Update Enemies & AI
        Iterator<Fighter3D> it = enemies.iterator();
        while (it.hasNext()) {
            Fighter3D e = it.next();
            updateEnemyAI(e, dt);
            e.updatePhysicsAndState(dt, minPlayX - 2f, maxPlayX + 3f);

            if (e.isInActiveAttackWindow() && !e.slashVisualSpawned) {
                e.slashVisualSpawned = true;
                spawnSlashArc(e.pos, e.facingRight, e.state, new ColorRGBA(2.5f, 0.45f, 0.22f, 0.85f));
            }

            // Enemy hit check against Player
            if (e.isInActiveAttackWindow() && player.state != CombatState.DEAD
                    && player.state != CombatState.MAGIC && player.state != CombatState.KNOCKDOWN) {
                float dx = player.pos.x - e.pos.x;
                float dz = Math.abs(player.pos.z - e.pos.z);
                boolean inFront = e.facingRight ? (dx >= -0.2f && dx <= 2.3f) : (dx <= 0.2f && dx >= -2.3f);
                if (inFront && dz <= 1.15f && player.pos.y < 1.3f) {
                    e.attackHitApplied = true;
                    boolean bossHit = e.role == Role.ENEMY_BOSS;
                    player.takeHit(bossHit ? 16 : 10, (dx >= 0f) ? 1f : -1f, bossHit);
                    shakeIntensity = Math.max(shakeIntensity, 0.22f);
                    spawnHitBurst(player.pos.add(0f, 1.3f, 0f), new ColorRGBA(2.4f, 0.35f, 0.2f, 1f), 0.85f);
                    sound.playSfxNote(43, 110);
                    if (player.hp <= 0) {
                        if (player.lives > 1) {
                            player.lives--;
                            player.hp = player.maxHp;
                            player.state = CombatState.IDLE;
                            player.playAnim("Idle", true, 1.0f);
                            heroNameText.setText(player.name + "   x" + player.lives);
                        } else {
                            mode = ScreenMode.GAME_OVER;
                            bannerText.setText("GAME OVER!   [F2: RETRY | F3: HEROES]");
                        }
                    }
                }
            }

            if (e.removed) {
                e.root.removeFromParent();
                it.remove();
            }
        }

        // Solid 2.5D Body Separation Physics — prevents ALL character-to-character clipping!
        resolveCharacterSeparation(minPlayX, maxPlayX);

        // Update Pickups
        Iterator<Pickup3D> pit = pickups.iterator();
        while (pit.hasNext()) {
            Pickup3D pk = pit.next();
            pk.update(dt);
            if (pk.pos.distance(player.pos) < 1.45f) {
                if (pk.type == Pickup3D.Type.POTION) {
                    player.potions = Math.min(6, player.potions + 1);
                } else {
                    player.hp = Math.min(player.maxHp, player.hp + 30);
                }
                score += 250;
                sound.playSfxNote(72, 100);
                pk.node.removeFromParent();
                pit.remove();
            }
        }

        // Update Timed 3D Particle/Light Effects
        Iterator<TimedEffect> eit = effects.iterator();
        while (eit.hasNext()) {
            TimedEffect ef = eit.next();
            ef.life -= dt;
            if (ef.life <= 0f) {
                if (ef.light != null) rootNode.removeLight(ef.light);
                if (ef.node != null) ef.node.removeFromParent();
                eit.remove();
            } else if (ef.light != null) {
                float f = ef.life / ef.maxLife;
                ef.light.setColor(ef.baseColor.mult(f * f));
            }
        }

        updateStageHud();
    }

    private void resolveCharacterSeparation(float minX, float maxX) {
        List<Fighter3D> all = new ArrayList<>();
        if (player != null && player.isSolidCollider()) all.add(player);
        for (Fighter3D e : enemies) {
            if (e.isSolidCollider()) all.add(e);
        }
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < all.size(); i++) {
                for (int j = i + 1; j < all.size(); j++) {
                    Fighter3D a = all.get(i);
                    Fighter3D b = all.get(j);
                    if (Math.abs(a.pos.y - b.pos.y) > 1.6f) continue; // jumping cleanly over enemy!
                    float dx = b.pos.x - a.pos.x;
                    float dz = (b.pos.z - a.pos.z) * 1.45f; // slightly tighter Z lane thickness
                    float distSq = dx * dx + dz * dz;
                    float minDist = a.bodyRadius + b.bodyRadius;
                    if (distSq < minDist * minDist) {
                        float dist = (float) Math.sqrt(Math.max(0.0001f, distSq));
                        float overlap = (minDist - dist) * 0.5f;
                        float nx = (dist > 0.001f) ? (dx / dist) : 1f;
                        float nz = (dist > 0.001f) ? (dz / dist) / 1.45f : 0f;
                        a.pos.x = FastMath.clamp(a.pos.x - nx * overlap, minX, maxX);
                        a.pos.z = FastMath.clamp(a.pos.z - nz * overlap, Stage1World3D.ROAD_MIN_Z, Stage1World3D.ROAD_MAX_Z);
                        b.pos.x = FastMath.clamp(b.pos.x + nx * overlap, minX, maxX);
                        b.pos.z = FastMath.clamp(b.pos.z + nz * overlap, Stage1World3D.ROAD_MIN_Z, Stage1World3D.ROAD_MAX_Z);
                        a.root.setLocalTranslation(a.pos);
                        b.root.setLocalTranslation(b.pos);
                    }
                }
            }
        }
    }

    private void spawnSlashArc(Vector3f origin, boolean right, CombatState st, ColorRGBA glow) {
        Node arcNode = new Node("SlashArc");
        float dir = right ? 1f : -1f;
        arcNode.setLocalTranslation(origin.x + dir * 1.25f, origin.y + 1.45f, origin.z + 0.15f);

        Material mat = new Material(assetManager, "Common/MatDefs/Misc/Unshaded.j3md");
        mat.setColor("Color", glow);
        mat.setColor("GlowColor", glow.mult(1.6f));
        mat.getAdditionalRenderState().setBlendMode(com.jme3.material.RenderState.BlendMode.Additive);
        mat.getAdditionalRenderState().setFaceCullMode(com.jme3.material.RenderState.FaceCullMode.Off);

        // Curved blade-arc ribbon built from glowing tapered quads
        int segs = (st == CombatState.SPECIAL_SPIN) ? 10 : 6;
        float startAng = (st == CombatState.SPECIAL_SPIN) ? 0f : -1.0f;
        float sweep = (st == CombatState.SPECIAL_SPIN) ? FastMath.TWO_PI : 2.1f;
        float radius = (st == CombatState.SPECIAL_SPIN) ? 2.0f : 1.55f;

        for (int i = 0; i < segs; i++) {
            float a = startAng + (i / (float) segs) * sweep;
            Geometry g = new Geometry("ArcSeg", new Quad(0.65f, 0.24f));
            g.setMaterial(mat);
            g.setLocalTranslation(FastMath.cos(a) * radius * dir, FastMath.sin(a) * 0.42f, FastMath.sin(a) * 0.55f);
            g.setLocalRotation(new Quaternion().fromAngles(0f, -a * dir, a * 0.35f));
            arcNode.attachChild(g);
        }

        if (st == CombatState.ATTACK_2) {
            arcNode.setLocalRotation(new Quaternion().fromAngleAxis(0.55f * dir, Vector3f.UNIT_Z));
        } else if (st == CombatState.ATTACK_3) {
            arcNode.setLocalRotation(new Quaternion().fromAngleAxis(FastMath.HALF_PI, Vector3f.UNIT_X));
        }

        rootNode.attachChild(arcNode);
        effects.add(new TimedEffect(arcNode, null, 0.16f, glow));
    }

    private void updatePlayerMovement() {
        if (player.state == CombatState.DEAD || player.state == CombatState.HIT
                || player.state == CombatState.KNOCKDOWN || player.state == CombatState.GET_UP
                || player.state == CombatState.MAGIC || player.state == CombatState.CHEER) {
            return;
        }
        boolean attacking = player.state == CombatState.ATTACK_1 || player.state == CombatState.ATTACK_2
                || player.state == CombatState.ATTACK_3 || player.state == CombatState.SPECIAL_SPIN;
        if (attacking) {
            return; // allow forward combat lunge velocity to decay cleanly!
        }

        float moveX = (keyRight ? 1f : 0f) - (keyLeft ? 1f : 0f);
        float moveZ = (keyDown ? 1f : 0f) - (keyUp ? 1f : 0f);
        if (moveX == 0f) sprinting = false;

        float speedX = sprinting ? 8.0f : 4.4f;
        float speedZ = 3.4f;

        player.vel.x = moveX * speedX;
        player.vel.z = moveZ * speedZ;
        if (moveX > 0f) player.facingRight = true;
        else if (moveX < 0f) player.facingRight = false;

        if (player.onGround) {
            if (moveX != 0f || moveZ != 0f) {
                player.state = sprinting ? CombatState.RUN : CombatState.WALK;
                player.playAnim(sprinting ? "Run" : "Walk", true, sprinting ? 1.25f : 1.15f);
            } else {
                player.state = CombatState.IDLE;
                player.playAnim("Idle", true, 1.0f);
            }
        }
    }

    private void updateEnemyAI(Fighter3D e, float dt) {
        if (e.state == CombatState.DEAD || e.state == CombatState.HIT
                || e.state == CombatState.KNOCKDOWN || e.state == CombatState.GET_UP
                || e.state == CombatState.WINDUP
                || e.state == CombatState.ATTACK_1 || e.state == CombatState.ATTACK_2
                || e.state == CombatState.ATTACK_3) {
            if (e.state == CombatState.WINDUP || e.state == CombatState.GET_UP) {
                e.vel.x = 0f;
                e.vel.z = 0f;
            }
            return;
        }

        float dx = player.pos.x - e.pos.x;
        float dz = player.pos.z - e.pos.z;

        if (e.role == Role.ENEMY_THIEF) {
            e.aiDecisionTimer -= dt;
            float runDir = (dx > 0f) ? -1f : 1f;
            if (e.pos.x < camX - 7f) runDir = 1f;
            if (e.pos.x > camX + 7f) runDir = -1f;
            e.vel.x = runDir * 3.8f;
            e.vel.z = FastMath.sin(e.aiDecisionTimer * 3f) * 2.2f;
            e.facingRight = e.vel.x > 0f;
            e.playAnim("Run", true, 1.2f);
            return;
        }

        // Smart Flanking Slot AI: stand cleanly at melee reach on assigned left/right side!
        e.facingRight = dx >= 0f;
        float standOff = (e.role == Role.ENEMY_BOSS) ? 2.15f : 1.90f;
        float targetX = player.pos.x + e.flankSide * standOff;
        float targetZ = player.pos.z;

        float toSlotX = targetX - e.pos.x;
        float toSlotZ = targetZ - e.pos.z;
        float distX = Math.abs(dx);
        float distZ = Math.abs(dz);

        if (distX <= standOff + 0.35f && distX >= 1.15f && distZ <= 0.72f && e.attackCooldown <= 0f) {
            e.vel.x = 0f;
            e.vel.z = 0f;
            e.triggerEnemyWindup();
            e.attackCooldown = (e.role == Role.ENEMY_BOSS) ? 1.15f : 1.50f;
        } else {
            float spd = (e.role == Role.ENEMY_BOSS) ? 2.75f : 2.45f;
            e.vel.x = (Math.abs(toSlotX) > 0.25f) ? Math.signum(toSlotX) * spd : 0f;
            e.vel.z = (Math.abs(toSlotZ) > 0.25f) ? Math.signum(toSlotZ) * (spd * 0.78f) : 0f;
            if (e.vel.x != 0f || e.vel.z != 0f) {
                e.playAnim("Walk", true, 1.05f);
            } else {
                e.playAnim("Idle", true, 1.0f);
            }
        }
    }

    private void castHeroMagicExplosion() {
        player.triggerMagic();
        shakeIntensity = 0.55f;
        sound.playSfxNote(36, 127);

        // Huge erupting 3D fire/volcano storm + dynamic golden-orange flash light
        spawnHitBurst(player.pos.add(0f, 1.8f, 0f), new ColorRGBA(3.5f, 1.3f, 0.3f, 1f), 2.8f);
        for (Fighter3D e : enemies) {
            if (e.state == CombatState.DEAD) continue;
            spawnHitBurst(e.pos.add(0f, 1.5f, 0f), new ColorRGBA(3.2f, 1.1f, 0.2f, 1f), 2.0f);
            e.takeHit(42, (e.pos.x >= player.pos.x) ? 1f : -1f, true);
            score += 400;
        }
    }

    private void spawnHitBurst(Vector3f pos, ColorRGBA glowColor, float scale) {
        Node fx = new Node("HitFX");
        fx.setLocalTranslation(pos);

        ParticleEmitter sparks = new ParticleEmitter("Sparks", ParticleMesh.Type.Triangle, (int) (24 * scale));
        Material pMat = new Material(assetManager, "Common/MatDefs/Misc/Particle.j3md");
        pMat.setTexture("Texture", assetManager.loadTexture("Textures/particle_glow.png"));
        sparks.setMaterial(pMat);
        sparks.setImagesX(1);
        sparks.setImagesY(1);
        sparks.setStartColor(glowColor);
        sparks.setEndColor(new ColorRGBA(glowColor.r * 0.4f, glowColor.g * 0.1f, 0f, 0f));
        sparks.setStartSize(0.55f * scale);
        sparks.setEndSize(0.05f);
        sparks.setGravity(0f, 6f, 0f);
        sparks.getParticleInfluencer().setInitialVelocity(new Vector3f(0f, 4.5f * scale, 0f));
        sparks.getParticleInfluencer().setVelocityVariation(0.85f);
        sparks.setLowLife(0.22f);
        sparks.setHighLife(0.52f);
        sparks.setParticlesPerSec(0);
        fx.attachChild(sparks);
        rootNode.attachChild(fx);
        sparks.emitAllParticles();

        PointLight light = new PointLight();
        light.setPosition(pos.add(0f, 0.6f, 1.2f));
        light.setRadius(10f * scale);
        light.setColor(glowColor);
        rootNode.addLight(light);

        effects.add(new TimedEffect(fx, light, 0.55f, glowColor));
    }

    private void buildHud() {
        int w = settings.getWidth();
        int h = settings.getHeight();

        // --- 3D Hero Select HUD ---
        selectTitleText = new BitmapText(guiFont);
        selectTitleText.setSize(guiFont.getCharSet().getRenderedSize() * 2.2f);
        selectTitleText.setColor(new ColorRGBA(1.0f, 0.86f, 0.44f, 1f));
        selectTitleText.setText("GOLDEN AXE 3D  —  CHOOSE YOUR HERO");
        selectTitleText.setLocalTranslation((w - selectTitleText.getLineWidth()) * 0.5f, h - 42f, 1f);
        hudSelectNode.attachChild(selectTitleText);

        selectHeroLabel = new BitmapText(guiFont);
        selectHeroLabel.setSize(guiFont.getCharSet().getRenderedSize() * 1.6f);
        selectHeroLabel.setColor(ColorRGBA.White);
        hudSelectNode.attachChild(selectHeroLabel);
        guiNode.attachChild(hudSelectNode);

        // --- Stage 1 Modern HUD ---
        // Hero Portrait Medallion (bottom-left)
        Geometry frame = makeGuiRect(24, 24, 96, 96, new ColorRGBA(0.84f, 0.69f, 0.36f, 1f));
        hudStageNode.attachChild(frame);
        Picture portrait = new Picture("HeroPortrait");
        portrait.setImage(assetManager, "Textures/ax_portrait.png", true);
        portrait.setWidth(88);
        portrait.setHeight(88);
        portrait.setPosition(28, 28);
        hudStageNode.attachChild(portrait);

        heroNameText = new BitmapText(guiFont);
        heroNameText.setSize(guiFont.getCharSet().getRenderedSize() * 1.25f);
        heroNameText.setColor(new ColorRGBA(1f, 0.92f, 0.68f, 1f));
        heroNameText.setLocalTranslation(136, 114, 1f);
        hudStageNode.attachChild(heroNameText);

        hudStageNode.attachChild(makeGuiRect(134, 66, 264, 24, new ColorRGBA(0.10f, 0.06f, 0.06f, 0.88f)));
        hpBarFill = makeGuiRect(136, 68, 260, 20, new ColorRGBA(0.86f, 0.18f, 0.15f, 1f));
        hudStageNode.attachChild(hpBarFill);

        // 6 Magic Potion Slots
        for (int i = 0; i < 6; i++) {
            hudStageNode.attachChild(makeGuiRect(136 + i * 36, 36, 28, 16, new ColorRGBA(0.08f, 0.12f, 0.22f, 0.88f)));
            potionOrbs[i] = makeGuiRect(138 + i * 36, 38, 24, 12, new ColorRGBA(0.24f, 0.74f, 1.0f, 1f));
            hudStageNode.attachChild(potionOrbs[i]);
        }

        // Top Stage Wave & Score/Combo
        waveText = new BitmapText(guiFont);
        waveText.setSize(guiFont.getCharSet().getRenderedSize() * 1.35f);
        waveText.setColor(new ColorRGBA(1f, 0.90f, 0.62f, 1f));
        waveText.setLocalTranslation(26, h - 22, 1f);
        hudStageNode.attachChild(waveText);

        scoreComboText = new BitmapText(guiFont);
        scoreComboText.setSize(guiFont.getCharSet().getRenderedSize() * 1.25f);
        scoreComboText.setColor(new ColorRGBA(0.85f, 0.95f, 1f, 1f));
        scoreComboText.setLocalTranslation(w - 290, h - 22, 1f);
        hudStageNode.attachChild(scoreComboText);

        bannerText = new BitmapText(guiFont);
        bannerText.setSize(guiFont.getCharSet().getRenderedSize() * 1.65f);
        bannerText.setColor(new ColorRGBA(1f, 0.92f, 0.50f, 1f));
        bannerText.setLocalTranslation(w * 0.22f, h - 84, 1f);
        hudStageNode.attachChild(bannerText);

        goArrowText = new BitmapText(guiFont);
        goArrowText.setSize(guiFont.getCharSet().getRenderedSize() * 2.2f);
        goArrowText.setColor(new ColorRGBA(1f, 0.85f, 0.22f, 1f));
        goArrowText.setLocalTranslation(w - 220, h * 0.62f, 1f);
        hudStageNode.attachChild(goArrowText);

        guiNode.attachChild(hudStageNode);

        // --- F1 Help Overlay ---
        hudHelpNode.attachChild(makeGuiRect(w * 0.5f - 280, h * 0.5f - 95, 560, 190,
                new ColorRGBA(0.05f, 0.06f, 0.11f, 0.88f)));
        BitmapText helpTxt = new BitmapText(guiFont);
        helpTxt.setSize(guiFont.getCharSet().getRenderedSize() * 1.15f);
        helpTxt.setColor(ColorRGBA.White);
        helpTxt.setText(
                "GOLDEN AXE 3D — CONTROLS (F1 TO HIDE)\n\n"
                + "ARROWS        : Move  (Double-Tap Left/Right to Sprint)\n"
                + "A             : 3-Hit Melee Combo / Slash\n"
                + "S or SPACE    : Jump\n"
                + "D             : Cast Magic Explosion (Uses 1 Potion)\n"
                + "F             : 360 Special Spinning Attack\n"
                + "F2 / F3 / ESC : Restart Stage 1 / Hero Select / Quit");
        helpTxt.setLocalTranslation(w * 0.5f - 255, h * 0.5f + 78, 2f);
        hudHelpNode.attachChild(helpTxt);
        hudHelpNode.setCullHint(Node.CullHint.Always);
        guiNode.attachChild(hudHelpNode);
    }

    private void updateStageHud() {
        float ratio = Math.max(0.001f, player.hp / (float) player.maxHp);
        hpBarFill.setLocalScale(ratio, 1f, 1f);
        for (int i = 0; i < 6; i++) {
            potionOrbs[i].setCullHint(i < player.potions ? Node.CullHint.Inherit : Node.CullHint.Always);
        }
        String comboStr = (comboCount >= 2) ? ("   " + comboCount + " HIT COMBO!") : "";
        scoreComboText.setText("SCORE: " + score + comboStr);
    }

    private Geometry makeGuiRect(float x, float y, float w, float h, ColorRGBA color) {
        Geometry g = new Geometry("GuiRect", new Quad(w, h));
        Material m = new Material(assetManager, "Common/MatDefs/Misc/Unshaded.j3md");
        m.setColor("Color", color);
        if (color.a < 0.99f) {
            m.getAdditionalRenderState().setBlendMode(com.jme3.material.RenderState.BlendMode.Alpha);
        }
        g.setMaterial(m);
        g.setLocalTranslation(x, y, 0f);
        return g;
    }

    private void setupInput() {
        inputManager.deleteMapping(INPUT_MAPPING_EXIT);
        addKey("Left", KeyInput.KEY_LEFT);
        addKey("Right", KeyInput.KEY_RIGHT);
        addKey("Up", KeyInput.KEY_UP);
        addKey("Down", KeyInput.KEY_DOWN);
        addKey("Attack", KeyInput.KEY_A);
        addKey("AttackAlt", KeyInput.KEY_O);
        addKey("Jump", KeyInput.KEY_S);
        addKey("JumpSpace", KeyInput.KEY_SPACE);
        addKey("Magic", KeyInput.KEY_D);
        addKey("Special", KeyInput.KEY_F);
        addKey("Confirm", KeyInput.KEY_RETURN);
        addKey("Help", KeyInput.KEY_F1);
        addKey("RestartStage", KeyInput.KEY_F2);
        addKey("SelectHero", KeyInput.KEY_F3);
        addKey("Quit", KeyInput.KEY_ESCAPE);
    }

    private void addKey(String name, int keyCode) {
        inputManager.addMapping(name, new KeyTrigger(keyCode));
        inputManager.addListener(this, name);
    }

    @Override
    public void onAction(String name, boolean isPressed, float tpf) {
        if ("Quit".equals(name) && isPressed) {
            stop();
            return;
        }
        if ("Help".equals(name) && isPressed) {
            showHelpOverlay = !showHelpOverlay;
            hudHelpNode.setCullHint(showHelpOverlay ? Node.CullHint.Inherit : Node.CullHint.Always);
            return;
        }
        if ("RestartStage".equals(name) && isPressed) {
            startStage1(HeroType.values()[selectedHeroIdx]);
            return;
        }
        if ("SelectHero".equals(name) && isPressed) {
            enterHeroSelect();
            return;
        }

        if (mode == ScreenMode.HERO_SELECT) {
            if (!isPressed) return;
            if ("Left".equals(name)) {
                selectedHeroIdx = (selectedHeroIdx + 2) % 3;
                updateHeroSelectHighlight();
                sound.playSfxNote(62, 95);
            } else if ("Right".equals(name)) {
                selectedHeroIdx = (selectedHeroIdx + 1) % 3;
                updateHeroSelectHighlight();
                sound.playSfxNote(64, 95);
            } else if ("Confirm".equals(name) || "Attack".equals(name) || "JumpSpace".equals(name)) {
                sound.playSfxNote(67, 115);
                startStage1(HeroType.values()[selectedHeroIdx]);
            }
            return;
        }

        // Stage 1 Live Combat Controls
        long now = System.currentTimeMillis();
        switch (name) {
            case "Left" -> {
                if (isPressed && !keyLeft && (now - lastLeftTapMs) < 260) sprinting = true;
                if (isPressed) lastLeftTapMs = now;
                keyLeft = isPressed;
            }
            case "Right" -> {
                if (isPressed && !keyRight && (now - lastRightTapMs) < 260) sprinting = true;
                if (isPressed) lastRightTapMs = now;
                keyRight = isPressed;
            }
            case "Up" -> keyUp = isPressed;
            case "Down" -> keyDown = isPressed;
            case "Attack", "AttackAlt" -> {
                if (isPressed && mode == ScreenMode.STAGE_1) {
                    player.triggerAttack();
                    sound.playSfxNote(58, 90);
                }
            }
            case "Jump", "JumpSpace" -> {
                if (isPressed && mode == ScreenMode.STAGE_1) {
                    player.triggerJump();
                }
            }
            case "Magic" -> {
                if (isPressed && mode == ScreenMode.STAGE_1 && player.potions > 0) {
                    castHeroMagicExplosion();
                }
            }
            case "Special" -> {
                if (isPressed && mode == ScreenMode.STAGE_1) {
                    player.triggerSpecialSpin();
                    sound.playSfxNote(52, 105);
                }
            }
            default -> { }
        }
    }

    private void captureScreenshot(String path) {
        try {
            int w = settings.getWidth();
            int h = settings.getHeight();
            ByteBuffer pixels = BufferUtils.createByteBuffer(w * h * 4);
            GL11.glReadPixels(0, 0, w, h, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
            BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
            for (int y = 0; y < h; y++) {
                for (int x = 0; x < w; x++) {
                    int idx = ((h - 1 - y) * w + x) * 4;
                    int r = pixels.get(idx) & 0xFF;
                    int g = pixels.get(idx + 1) & 0xFF;
                    int b = pixels.get(idx + 2) & 0xFF;
                    img.setRGB(x, y, (r << 16) | (g << 8) | b);
                }
            }
            File out = new File(path);
            if (out.getParentFile() != null) out.getParentFile().mkdirs();
            ImageIO.write(img, "png", out);
            System.out.println("Saved 3D screenshot: " + out.getAbsolutePath());
        } catch (Exception ex) {
            System.err.println("Screenshot failed: " + ex.getMessage());
        }
    }

    @Override
    public void destroy() {
        sound.shutdown();
        super.destroy();
        System.exit(0);
    }
}
