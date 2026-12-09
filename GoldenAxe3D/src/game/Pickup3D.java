package game;

import com.jme3.asset.AssetManager;
import com.jme3.material.Material;
import com.jme3.math.ColorRGBA;
import com.jme3.math.Vector3f;
import com.jme3.scene.Geometry;
import com.jme3.scene.Node;
import com.jme3.scene.shape.Box;
import com.jme3.scene.shape.Sphere;

/**
 * Glowing floating 3D Magic Potion / Health Food pickup dropped by Thieves.
 */
public class Pickup3D {

    public enum Type { POTION, FOOD }

    public final Node node = new Node("Pickup");
    public final Type type;
    public final Vector3f pos;
    public boolean collected = false;
    private float age = 0f;

    public Pickup3D(AssetManager am, Type type, Vector3f spawnPos) {
        this.type = type;
        this.pos = spawnPos.clone();

        Material mat = new Material(am, "Common/MatDefs/Light/Lighting.j3md");
        mat.setBoolean("UseMaterialColors", true);
        if (type == Type.POTION) {
            mat.setColor("Diffuse", new ColorRGBA(0.20f, 0.72f, 1.0f, 1f));
            mat.setColor("Ambient", new ColorRGBA(0.15f, 0.45f, 0.85f, 1f));
            mat.setColor("GlowColor", new ColorRGBA(0.35f, 0.90f, 1.8f, 1f));
            Geometry flask = new Geometry("PotionFlask", new Sphere(12, 12, 0.34f));
            flask.setMaterial(mat);
            node.attachChild(flask);
        } else {
            mat.setColor("Diffuse", new ColorRGBA(0.95f, 0.45f, 0.22f, 1f));
            mat.setColor("Ambient", new ColorRGBA(0.65f, 0.30f, 0.15f, 1f));
            mat.setColor("GlowColor", new ColorRGBA(1.2f, 0.65f, 0.2f, 1f));
            Geometry meat = new Geometry("Food", new Box(0.36f, 0.24f, 0.26f));
            meat.setMaterial(mat);
            node.attachChild(meat);
        }
        node.setLocalTranslation(pos.x, 0.55f, pos.z);
    }

    public void update(float tpf) {
        age += tpf;
        node.rotate(0f, tpf * 2.4f, 0f);
        node.setLocalTranslation(pos.x, 0.55f + 0.14f * (float) Math.sin(age * 4.5f), pos.z);
    }
}
