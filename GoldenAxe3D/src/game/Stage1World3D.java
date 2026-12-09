package game;

import com.jme3.asset.AssetManager;
import com.jme3.effect.ParticleEmitter;
import com.jme3.effect.ParticleMesh;
import com.jme3.light.AmbientLight;
import com.jme3.light.DirectionalLight;
import com.jme3.light.PointLight;
import com.jme3.material.Material;
import com.jme3.math.ColorRGBA;
import com.jme3.math.FastMath;
import com.jme3.math.Quaternion;
import com.jme3.math.Vector2f;
import com.jme3.math.Vector3f;
import com.jme3.post.FilterPostProcessor;
import com.jme3.post.filters.BloomFilter;
import com.jme3.post.filters.FogFilter;
import com.jme3.renderer.ViewPort;
import com.jme3.renderer.queue.RenderQueue.ShadowMode;
import com.jme3.scene.Geometry;
import com.jme3.scene.Node;
import com.jme3.scene.shape.Box;
import com.jme3.scene.shape.Cylinder;
import com.jme3.scene.shape.Quad;
import com.jme3.scene.shape.Sphere;
import com.jme3.shadow.DirectionalLightShadowRenderer;
import com.jme3.shadow.EdgeFilteringMode;
import com.jme3.texture.Texture;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Real 3D side-scrolling Stage 1 Wilderness environment:
 * - Crisp seamless cobblestone/dirt 3D road
 * - Textured dark mossy stone ruins, cliffs, evergreens & flickering blazing torches
 * - Painted misty-mountain & golden-sunbeam horizon backdrop
 * - Real-time PCF soft shadows, selective HDR object bloom, and atmospheric fog
 */
public class Stage1World3D {

    public static final float ROAD_MIN_X = -6f;
    public static final float ROAD_MAX_X = 66f;
    public static final float ROAD_MIN_Z = -3.4f;
    public static final float ROAD_MAX_Z = 3.4f;

    private final Node worldNode = new Node("Stage1World");
    private DirectionalLight sunLight;
    private AmbientLight ambientLight;
    private FogFilter fogFilter;
    private final List<PointLight> torchLights = new ArrayList<>();
    private float time = 0f;
    private boolean sunsetMode = false;

    public Node build(AssetManager am, Node rootNode, ViewPort viewPort) {
        worldNode.detachAllChildren();

        // 1. Balanced Cinematic 3-Point Lighting (Key Sun + Cool Rim + Ambient Fill for PBR skin & steel!)
        sunLight = new DirectionalLight();
        sunLight.setDirection(new Vector3f(-0.38f, -0.78f, -0.48f).normalizeLocal());
        sunLight.setColor(new ColorRGBA(1.35f, 1.24f, 1.06f, 1f));
        rootNode.addLight(sunLight);

        DirectionalLight rimLight = new DirectionalLight();
        rimLight.setDirection(new Vector3f(0.45f, -0.25f, 0.85f).normalizeLocal());
        rimLight.setColor(new ColorRGBA(0.62f, 0.72f, 0.92f, 1f));
        rootNode.addLight(rimLight);

        ambientLight = new AmbientLight();
        ambientLight.setColor(new ColorRGBA(0.45f, 0.48f, 0.56f, 1f));
        rootNode.addLight(ambientLight);

        // 2. Real-Time PCF Soft Shadows + Selective Object HDR Bloom + Atmospheric Fog
        DirectionalLightShadowRenderer dlsr = new DirectionalLightShadowRenderer(am, 2048, 3);
        dlsr.setLight(sunLight);
        dlsr.setShadowIntensity(0.48f);
        dlsr.setEdgeFilteringMode(EdgeFilteringMode.PCFPOISSON);
        viewPort.addProcessor(dlsr);

        FilterPostProcessor fpp = new FilterPostProcessor(am);
        BloomFilter bloom = new BloomFilter(BloomFilter.GlowMode.Objects);
        bloom.setBloomIntensity(1.65f);
        bloom.setBlurScale(1.6f);
        fpp.addFilter(bloom);

        fogFilter = new FogFilter();
        fogFilter.setFogColor(new ColorRGBA(0.42f, 0.48f, 0.56f, 1f));
        fogFilter.setFogDistance(72f);
        fogFilter.setFogDensity(0.85f);
        fpp.addFilter(fogFilter);
        viewPort.addProcessor(fpp);

        // 3. Crisp Seamless 3D Cobblestone / Dirt Road (undistorted top Quad)
        Texture cobbleTex = am.loadTexture("Textures/cobblestone_tile.png");
        cobbleTex.setWrap(Texture.WrapMode.Repeat);
        cobbleTex.setAnisotropicFilter(8);

        Material roadMat = new Material(am, "Common/MatDefs/Light/Lighting.j3md");
        roadMat.setTexture("DiffuseMap", cobbleTex);
        roadMat.setBoolean("UseMaterialColors", true);
        roadMat.setColor("Diffuse", new ColorRGBA(0.86f, 0.82f, 0.76f, 1f));
        roadMat.setColor("Ambient", new ColorRGBA(0.50f, 0.48f, 0.46f, 1f));
        roadMat.setColor("Specular", new ColorRGBA(0.08f, 0.08f, 0.08f, 1f));
        roadMat.setFloat("Shininess", 4f);

        Quad roadQuad = new Quad(104f, 16.0f);
        roadQuad.scaleTextureCoordinates(new Vector2f(15f, 2.5f));
        Geometry roadGeo = new Geometry("Road", roadQuad);
        roadGeo.setMaterial(roadMat);
        roadGeo.setLocalRotation(new Quaternion().fromAngleAxis(-FastMath.HALF_PI, Vector3f.UNIT_X));
        roadGeo.setLocalTranslation(-18f, 0f, 9.5f);
        roadGeo.setShadowMode(ShadowMode.Receive);
        worldNode.attachChild(roadGeo);

        // 4. Weathered Mossy Granite Materials for Ruins, Cliffs & Pine Trees
        Texture ruinTex = am.loadTexture("Textures/stone_ruin.png");
        ruinTex.setWrap(Texture.WrapMode.Repeat);
        ruinTex.setAnisotropicFilter(4);

        Material stoneMat = makeTexturedMat(am, ruinTex, new ColorRGBA(0.68f, 0.68f, 0.62f, 1f), 6f);
        Material mossRockMat = makeTexturedMat(am, ruinTex, new ColorRGBA(0.45f, 0.54f, 0.40f, 1f), 4f);
        Material barkMat = makeLitColorMat(am, new ColorRGBA(0.24f, 0.18f, 0.13f, 1f), 2f);
        Material pineMat = makeLitColorMat(am, new ColorRGBA(0.14f, 0.24f, 0.15f, 1f), 2f);
        Material ironMat = makeLitColorMat(am, new ColorRGBA(0.20f, 0.20f, 0.24f, 1f), 24f);

        Random rng = new Random(1989);

        // Low mossy rocky cliff embankment along the north edge of the road
        for (float x = -14f; x <= 74f; x += 2.8f) {
            float rh = 0.65f + rng.nextFloat() * 0.95f;
            float rw = 1.4f + rng.nextFloat() * 0.9f;
            float rz = -4.6f - rng.nextFloat() * 1.4f;
            Geometry rock = new Geometry("CliffRock", new Sphere(9, 9, 1.0f));
            rock.setMaterial(rng.nextBoolean() ? mossRockMat : stoneMat);
            rock.setLocalScale(rw, rh, 1.2f + rng.nextFloat() * 0.6f);
            rock.setLocalTranslation(x, rh * 0.38f, rz);
            rock.setShadowMode(ShadowMode.CastAndReceive);
            worldNode.attachChild(rock);
        }

        // Ancient weathered stone ruin arches & broken pillars framing our painted misty forest backdrop
        float[] ruinXs = {5f, 18f, 31f, 45f, 58f};
        for (int i = 0; i < ruinXs.length; i++) {
            buildRuinArch(ruinXs[i], -5.5f, stoneMat, i % 2 == 0);
        }

        // Flickering 3D Torches with glowing embers & warm dynamic PointLights
        float[] torchXs = {2f, 14f, 26f, 38f, 50f, 60f};
        for (float tx : torchXs) {
            buildTorchBrazier(am, rootNode, tx, -4.1f, ironMat);
        }

        // 5. Wide Painted Misty Forest & Sunbeams Horizon Backdrop
        Texture skyTex = am.loadTexture("Textures/stage1_sky.png");
        skyTex.setWrap(Texture.WrapMode.Repeat);
        Material skyMat = new Material(am, "Common/MatDefs/Misc/Unshaded.j3md");
        skyMat.setTexture("ColorMap", skyTex);
        skyMat.setColor("Color", new ColorRGBA(0.92f, 0.94f, 0.98f, 1f));

        Quad skyQuad = new Quad(150f, 46f);
        skyQuad.scaleTextureCoordinates(new Vector2f(2.4f, 1f));
        Geometry skyGeo = new Geometry("HorizonBackdrop", skyQuad);
        skyGeo.setMaterial(skyMat);
        skyGeo.setLocalTranslation(-42f, -4f, -19f);
        skyGeo.setShadowMode(ShadowMode.Off);
        worldNode.attachChild(skyGeo);

        rootNode.attachChild(worldNode);
        return worldNode;
    }

    private void buildRuinArch(float x, float z, Material stoneMat, boolean intactArch) {
        Node ruin = new Node("Ruin_" + x);
        ruin.setLocalTranslation(x, 0f, z);

        float leftH = intactArch ? 3.8f : 2.8f;
        float rightH = intactArch ? 3.8f : 1.7f;

        Geometry pL = new Geometry("PillarL", new Box(0.52f, leftH * 0.5f, 0.52f));
        pL.setMaterial(stoneMat);
        pL.setLocalTranslation(-1.6f, leftH * 0.5f, 0f);
        pL.setShadowMode(ShadowMode.CastAndReceive);
        ruin.attachChild(pL);

        Geometry pR = new Geometry("PillarR", new Box(0.52f, rightH * 0.5f, 0.52f));
        pR.setMaterial(stoneMat);
        pR.setLocalTranslation(1.6f, rightH * 0.5f, 0f);
        pR.setShadowMode(ShadowMode.CastAndReceive);
        ruin.attachChild(pR);

        if (intactArch) {
            Geometry lintel = new Geometry("Lintel", new Box(2.35f, 0.42f, 0.62f));
            lintel.setMaterial(stoneMat);
            lintel.setLocalTranslation(0f, leftH + 0.30f, 0f);
            lintel.setLocalRotation(new Quaternion().fromAngleAxis(0.03f, Vector3f.UNIT_Z));
            lintel.setShadowMode(ShadowMode.CastAndReceive);
            ruin.attachChild(lintel);
        }
        worldNode.attachChild(ruin);
    }

    private void buildPineTree(float x, float z, float h, Material barkMat, Material pineMat) {
        Node tree = new Node("Pine");
        tree.setLocalTranslation(x, 0f, z);

        Geometry trunk = new Geometry("Trunk", new Cylinder(6, 8, 0.20f, 0.34f, h * 0.55f, true, false));
        trunk.setMaterial(barkMat);
        trunk.setLocalRotation(new Quaternion().fromAngleAxis(FastMath.HALF_PI, Vector3f.UNIT_X));
        trunk.setLocalTranslation(0f, h * 0.27f, 0f);
        trunk.setShadowMode(ShadowMode.Cast);
        tree.attachChild(trunk);

        // 3 stacked tapered evergreen tiers
        for (int tier = 0; tier < 3; tier++) {
            float rad = (1.55f - tier * 0.38f) * (h / 5.0f);
            float th = 1.85f * (h / 5.0f);
            Geometry cone = new Geometry("PineTier" + tier, new Cylinder(4, 8, rad, 0.04f, th, true, false));
            cone.setMaterial(pineMat);
            cone.setLocalRotation(new Quaternion().fromAngleAxis(-FastMath.HALF_PI, Vector3f.UNIT_X));
            cone.setLocalTranslation(0f, h * 0.42f + tier * th * 0.58f, 0f);
            cone.setShadowMode(ShadowMode.Cast);
            tree.attachChild(cone);
        }
        worldNode.attachChild(tree);
    }

    private void buildTorchBrazier(AssetManager am, Node rootNode, float x, float z, Material ironMat) {
        Node brazier = new Node("Brazier");
        brazier.setLocalTranslation(x, 0f, z);

        Geometry stand = new Geometry("Stand", new Cylinder(6, 8, 0.12f, 0.22f, 1.55f, true, false));
        stand.setMaterial(ironMat);
        stand.setLocalRotation(new Quaternion().fromAngleAxis(FastMath.HALF_PI, Vector3f.UNIT_X));
        stand.setLocalTranslation(0f, 0.78f, 0f);
        stand.setShadowMode(ShadowMode.Cast);
        brazier.attachChild(stand);

        Geometry bowl = new Geometry("Bowl", new Sphere(8, 8, 0.36f));
        bowl.setMaterial(ironMat);
        bowl.setLocalScale(1.0f, 0.5f, 1.0f);
        bowl.setLocalTranslation(0f, 1.58f, 0f);
        brazier.attachChild(bowl);

        // Glowing hot ember core (triggers Object Bloom cleanly!)
        Material emberMat = new Material(am, "Common/MatDefs/Misc/Unshaded.j3md");
        emberMat.setColor("Color", new ColorRGBA(1.0f, 0.65f, 0.15f, 1f));
        emberMat.setColor("GlowColor", new ColorRGBA(2.4f, 1.2f, 0.25f, 1f));
        Geometry emberCore = new Geometry("EmberCore", new Sphere(8, 8, 0.22f));
        emberCore.setMaterial(emberMat);
        emberCore.setLocalTranslation(0f, 1.72f, 0f);
        brazier.attachChild(emberCore);

        ParticleEmitter fire = new ParticleEmitter("TorchFire", ParticleMesh.Type.Triangle, 28);
        Material pMat = new Material(am, "Common/MatDefs/Misc/Particle.j3md");
        pMat.setTexture("Texture", am.loadTexture("Textures/particle_glow.png"));
        fire.setMaterial(pMat);
        fire.setImagesX(1);
        fire.setImagesY(1);
        fire.setEndColor(new ColorRGBA(1.0f, 0.15f, 0.0f, 0.0f));
        fire.setStartColor(new ColorRGBA(1.6f, 0.95f, 0.22f, 1.0f));
        fire.getParticleInfluencer().setInitialVelocity(new Vector3f(0f, 2.0f, 0f));
        fire.setStartSize(0.55f);
        fire.setEndSize(0.06f);
        fire.setGravity(0f, -0.4f, 0f);
        fire.setLowLife(0.35f);
        fire.setHighLife(0.75f);
        fire.getParticleInfluencer().setVelocityVariation(0.28f);
        fire.setLocalTranslation(0f, 1.82f, 0f);
        brazier.attachChild(fire);

        // Warm balanced torch PointLight (no blow-out!)
        PointLight light = new PointLight();
        light.setPosition(new Vector3f(x, 2.3f, z + 0.9f));
        light.setRadius(9.5f);
        light.setColor(new ColorRGBA(1.15f, 0.56f, 0.20f, 1f));
        rootNode.addLight(light);
        torchLights.add(light);

        worldNode.attachChild(brazier);
    }

    public void setSunsetBossMood(boolean enable) {
        this.sunsetMode = enable;
    }

    public void update(float tpf) {
        time += tpf;
        for (int i = 0; i < torchLights.size(); i++) {
            float flick = 0.86f + 0.14f * FastMath.sin(time * 13.5f + i * 2.1f)
                    + 0.06f * FastMath.sin(time * 27.3f + i);
            torchLights.get(i).setColor(new ColorRGBA(1.15f * flick, 0.56f * flick, 0.20f * flick, 1f));
        }

        ColorRGBA targetSun = sunsetMode
                ? new ColorRGBA(1.35f, 0.56f, 0.36f, 1f)
                : new ColorRGBA(0.95f, 0.88f, 0.76f, 1f);
        ColorRGBA targetFog = sunsetMode
                ? new ColorRGBA(0.54f, 0.24f, 0.22f, 1f)
                : new ColorRGBA(0.42f, 0.48f, 0.56f, 1f);

        sunLight.getColor().interpolateLocal(targetSun, Math.min(1f, tpf * 1.8f));
        fogFilter.getFogColor().interpolateLocal(targetFog, Math.min(1f, tpf * 1.8f));
    }

    private static Material makeTexturedMat(AssetManager am, Texture tex, ColorRGBA tint, float shininess) {
        Material m = new Material(am, "Common/MatDefs/Light/Lighting.j3md");
        m.setTexture("DiffuseMap", tex);
        m.setBoolean("UseMaterialColors", true);
        m.setColor("Diffuse", tint);
        m.setColor("Ambient", tint.mult(0.55f));
        m.setColor("Specular", ColorRGBA.White.mult(0.10f));
        m.setFloat("Shininess", shininess);
        return m;
    }

    private static Material makeLitColorMat(AssetManager am, ColorRGBA color, float shininess) {
        Material m = new Material(am, "Common/MatDefs/Light/Lighting.j3md");
        m.setBoolean("UseMaterialColors", true);
        m.setColor("Diffuse", color);
        m.setColor("Ambient", color.mult(0.55f));
        m.setColor("Specular", ColorRGBA.White.mult(0.12f));
        m.setFloat("Shininess", shininess);
        return m;
    }
}
