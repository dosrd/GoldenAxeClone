package engine.gl;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Dynamic 2.5D lighting controller supporting directional sun/moon lighting,
 * smooth mood transitions per stage, and up to 32 real-time point lights.
 */
public class LightingSystem {

    public static final int MAX_POINT_LIGHTS = 32;

    public enum StageMood {
        DEFAULT(
            new float[]{0.56f, 0.56f, 0.62f},
            new float[]{0.72f, 0.68f, 0.60f},
            new float[]{-0.35f, -0.55f, 0.76f},
            new float[]{0.72f, 0.80f, 0.90f}, 0.14f
        ),
        FOG(
            new float[]{0.50f, 0.54f, 0.62f},
            new float[]{0.58f, 0.64f, 0.74f},
            new float[]{-0.50f, -0.45f, 0.74f},
            new float[]{0.66f, 0.75f, 0.85f}, 0.48f
        ),
        RED_SUNSET(
            new float[]{0.50f, 0.34f, 0.36f},
            new float[]{0.96f, 0.52f, 0.34f},
            new float[]{0.55f, -0.35f, 0.75f},
            new float[]{0.88f, 0.34f, 0.24f}, 0.36f
        ),
        NIGHT_CAMPFIRE(
            new float[]{0.22f, 0.27f, 0.44f},
            new float[]{0.34f, 0.42f, 0.68f},
            new float[]{0.25f, -0.60f, 0.75f},
            new float[]{0.08f, 0.12f, 0.26f}, 0.42f
        ),
        EAGLE_SKY(
            new float[]{0.54f, 0.60f, 0.70f},
            new float[]{0.82f, 0.78f, 0.68f},
            new float[]{0.20f, -0.65f, 0.73f},
            new float[]{0.76f, 0.86f, 0.96f}, 0.28f
        ),
        CASTLE_DARK(
            new float[]{0.36f, 0.32f, 0.40f},
            new float[]{0.78f, 0.48f, 0.44f},
            new float[]{0.45f, -0.45f, 0.77f},
            new float[]{0.42f, 0.16f, 0.22f}, 0.34f
        ),
        MAGIC_DARK(
            new float[]{0.20f, 0.18f, 0.28f},
            new float[]{0.25f, 0.25f, 0.38f},
            new float[]{0.0f, -0.5f, 0.86f},
            new float[]{0.14f, 0.10f, 0.24f}, 0.25f
        );

        public final float[] ambient;
        public final float[] sunColor;
        public final float[] sunDir;
        public final float[] fogTint;
        public final float fogAmount;

        StageMood(float[] ambient, float[] sunColor, float[] sunDir,
                  float[] fogTint, float fogAmount) {
            this.ambient = ambient;
            this.sunColor = sunColor;
            this.sunDir = sunDir;
            this.fogTint = fogTint;
            this.fogAmount = fogAmount;
        }
    }

    public static class PointLight {
        public float x, y;
        public float radius;
        public float height;
        public float r, g, b;
        public float intensity;
        public float age;
        public float duration; // <= 0 means single-frame immediate light
        public boolean flicker;

        public PointLight(float x, float y, float radius, float height,
                          float r, float g, float b, float intensity,
                          float duration, boolean flicker) {
            this.x = x;
            this.y = y;
            this.radius = radius;
            this.height = height;
            this.r = r;
            this.g = g;
            this.b = b;
            this.intensity = intensity;
            this.duration = duration;
            this.flicker = flicker;
            this.age = 0f;
        }
    }

    private final float[] ambient = {0.56f, 0.56f, 0.62f};
    private final float[] sunColor = {0.72f, 0.68f, 0.60f};
    private final float[] sunDir = {-0.35f, -0.55f, 0.76f};
    private final float[] fogTint = {0.72f, 0.80f, 0.90f};
    private float fogAmount = 0.14f;

    private StageMood targetMood = StageMood.DEFAULT;
    private float time = 0f;

    private final List<PointLight> frameLights = new ArrayList<>();
    private final List<PointLight> timedLights = new ArrayList<>();

    private final float[] posRadiusBuf = new float[MAX_POINT_LIGHTS * 4];
    private final float[] colorIntBuf = new float[MAX_POINT_LIGHTS * 4];

    public void setMood(StageMood mood, boolean immediate) {
        this.targetMood = mood;
        if (immediate) {
            System.arraycopy(mood.ambient, 0, ambient, 0, 3);
            System.arraycopy(mood.sunColor, 0, sunColor, 0, 3);
            System.arraycopy(mood.sunDir, 0, sunDir, 0, 3);
            System.arraycopy(mood.fogTint, 0, fogTint, 0, 3);
            fogAmount = mood.fogAmount;
        }
    }

    public void setSunShear(double shadowShear) {
        // Map Golden Axe shadow shear (-0.75..+0.75) smoothly to directional sun X angle
        sunDir[0] = (float) Math.max(-0.85, Math.min(0.85, shadowShear * 0.85));
    }

    public void addFrameLight(float x, float y, float radius,
                              float r, float g, float b, float intensity, boolean flicker) {
        if (frameLights.size() < MAX_POINT_LIGHTS) {
            frameLights.add(new PointLight(x, y, radius, 26f, r, g, b, intensity, 0f, flicker));
        }
    }

    public void spawnTimedLight(float x, float y, float radius,
                                float r, float g, float b, float intensity, float durationSec) {
        if (timedLights.size() < MAX_POINT_LIGHTS) {
            timedLights.add(new PointLight(x, y, radius, 24f, r, g, b, intensity, durationSec, false));
        }
    }

    public void beginFrame() {
        frameLights.clear();
    }

    public void update(float dt) {
        time += dt;
        float lerp = Math.min(1f, dt * 2.5f);
        for (int i = 0; i < 3; i++) {
            ambient[i] += (targetMood.ambient[i] - ambient[i]) * lerp;
            sunColor[i] += (targetMood.sunColor[i] - sunColor[i]) * lerp;
            fogTint[i] += (targetMood.fogTint[i] - fogTint[i]) * lerp;
        }
        fogAmount += (targetMood.fogAmount - fogAmount) * lerp;

        Iterator<PointLight> it = timedLights.iterator();
        while (it.hasNext()) {
            PointLight l = it.next();
            l.age += dt;
            if (l.age >= l.duration) {
                it.remove();
            }
        }
    }

    public void uploadToShader(ShaderProgram shader, boolean lightingEnabled) {
        if (!lightingEnabled) {
            shader.setVec3("uAmbientColor", 1.0f, 1.0f, 1.0f);
            shader.setVec3("uSunDir", 0f, 0f, 1f);
            shader.setVec3("uSunColor", 0f, 0f, 0f);
            shader.setInt("uLightCount", 0);
            return;
        }

        shader.setVec3("uAmbientColor", ambient[0], ambient[1], ambient[2]);
        shader.setVec3("uSunDir", sunDir[0], sunDir[1], sunDir[2]);
        shader.setVec3("uSunColor", sunColor[0], sunColor[1], sunColor[2]);

        int count = 0;
        for (PointLight l : frameLights) {
            if (count >= MAX_POINT_LIGHTS) break;
            float flick = l.flicker
                    ? (0.88f + 0.12f * (float) Math.sin(time * 17.3 + l.x * 0.2)
                    + 0.06f * (float) Math.sin(time * 31.7))
                    : 1.0f;
            writeLight(count++, l.x, l.y, l.radius * (0.95f + 0.05f * flick), l.height,
                    l.r, l.g, l.b, l.intensity * flick);
        }
        for (PointLight l : timedLights) {
            if (count >= MAX_POINT_LIGHTS) break;
            float fade = Math.max(0f, 1f - (l.age / l.duration));
            writeLight(count++, l.x, l.y, l.radius * (0.7f + 0.3f * fade), l.height,
                    l.r, l.g, l.b, l.intensity * fade * fade);
        }

        shader.setInt("uLightCount", count);
        if (count > 0) {
            shader.setVec4Array("uLightPosRadius", posRadiusBuf, count);
            shader.setVec4Array("uLightColorIntensity", colorIntBuf, count);
        }
    }

    private void writeLight(int idx, float x, float y, float radius, float height,
                            float r, float g, float b, float intensity) {
        int o = idx * 4;
        posRadiusBuf[o] = x;
        posRadiusBuf[o + 1] = y;
        posRadiusBuf[o + 2] = radius;
        posRadiusBuf[o + 3] = height;

        colorIntBuf[o] = r;
        colorIntBuf[o + 1] = g;
        colorIntBuf[o + 2] = b;
        colorIntBuf[o + 3] = intensity;
    }

    public float[] getFogTint() {
        return fogTint;
    }

    public float getFogAmount() {
        return fogAmount;
    }

    public void clearAllLights() {
        frameLights.clear();
        timedLights.clear();
    }
}
