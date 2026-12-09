package engine.gl;

import java.nio.FloatBuffer;
import java.util.Random;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL15;
import org.lwjgl.opengl.GL20;
import org.lwjgl.opengl.GL30;

/**
 * Hardware-accelerated GPU particle system for impact sparks, magic fire/lightning/volcano
 * embers, campfire flames, footstep dust, and atmospheric weather.
 */
public class ParticleSystem {

    public static final int MAX_PARTICLES = 2048;
    private static final int FLOATS_PER_VERTEX = 9; // x, y, u, v, r, g, b, a, shape
    private static final int VERTS_PER_PARTICLE = 6;

    private static class Particle {
        boolean active;
        float x, y;
        float vx, vy;
        float ax, ay;
        float sizeStart, sizeEnd;
        float r, g, b, a;
        float age, life;
        float shape; // 0 = orb, 1 = spark, 2 = dust/smoke
        boolean additive;
    }

    private final Particle[] pool = new Particle[MAX_PARTICLES];
    private int cursor = 0;
    private final Random rng = new Random();

    private int vao;
    private int vbo;
    private FloatBuffer vertexBuffer;
    private ShaderProgram shader;

    public ParticleSystem() {
        for (int i = 0; i < MAX_PARTICLES; i++) {
            pool[i] = new Particle();
        }
    }

    public void init() {
        shader = new ShaderProgram("/shaders/particle.vert", "/shaders/particle.frag");
        vertexBuffer = BufferUtils.createFloatBuffer(
                MAX_PARTICLES * VERTS_PER_PARTICLE * FLOATS_PER_VERTEX);

        vao = GL30.glGenVertexArrays();
        vbo = GL15.glGenBuffers();

        GL30.glBindVertexArray(vao);
        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, vbo);
        GL15.glBufferData(GL15.GL_ARRAY_BUFFER,
                (long) MAX_PARTICLES * VERTS_PER_PARTICLE * FLOATS_PER_VERTEX * Float.BYTES,
                GL15.GL_DYNAMIC_DRAW);

        int stride = FLOATS_PER_VERTEX * Float.BYTES;
        GL20.glVertexAttribPointer(0, 2, GL11.GL_FLOAT, false, stride, 0);
        GL20.glEnableVertexAttribArray(0);
        GL20.glVertexAttribPointer(1, 2, GL11.GL_FLOAT, false, stride, 2L * Float.BYTES);
        GL20.glEnableVertexAttribArray(1);
        GL20.glVertexAttribPointer(2, 4, GL11.GL_FLOAT, false, stride, 4L * Float.BYTES);
        GL20.glEnableVertexAttribArray(2);
        GL20.glVertexAttribPointer(3, 1, GL11.GL_FLOAT, false, stride, 8L * Float.BYTES);
        GL20.glEnableVertexAttribArray(3);

        GL30.glBindVertexArray(0);
    }

    public void clear() {
        for (Particle p : pool) {
            p.active = false;
        }
    }

    public void spawn(float x, float y, float vx, float vy, float ax, float ay,
                      float sizeStart, float sizeEnd,
                      float r, float g, float b, float a,
                      float life, float shape, boolean additive) {
        Particle p = pool[cursor];
        cursor = (cursor + 1) % MAX_PARTICLES;
        p.active = true;
        p.x = x;
        p.y = y;
        p.vx = vx;
        p.vy = vy;
        p.ax = ax;
        p.ay = ay;
        p.sizeStart = sizeStart;
        p.sizeEnd = sizeEnd;
        p.r = r;
        p.g = g;
        p.b = b;
        p.a = a;
        p.age = 0f;
        p.life = Math.max(0.05f, life);
        p.shape = shape;
        p.additive = additive;
    }

    /** Metallic sword/axe clash sparks on combat hit. */
    public void emitHitSparks(float x, float y, int count, boolean heavy) {
        for (int i = 0; i < count; i++) {
            float ang = rng.nextFloat() * (float) (Math.PI * 2.0);
            float spd = (heavy ? 45f : 28f) + rng.nextFloat() * (heavy ? 75f : 45f);
            float r = heavy ? 2.4f : 2.0f;
            float g = (heavy ? 1.1f : 1.4f) + rng.nextFloat() * 0.5f;
            float b = heavy ? 0.35f : 0.65f;
            spawn(x, y,
                    (float) Math.cos(ang) * spd,
                    (float) Math.sin(ang) * spd - 22f,
                    0f, 140f,
                    heavy ? 3.8f : 2.6f, 0.4f,
                    r, g, b, 1.0f,
                    0.22f + rng.nextFloat() * 0.24f,
                    1f, true);
        }
    }

    /** Magical energy burst (fire, lightning, or earth/volcano). */
    public void emitMagicBurst(float x, float y, String element, int count) {
        for (int i = 0; i < count; i++) {
            float ang = rng.nextFloat() * (float) (Math.PI * 2.0);
            float spd = 18f + rng.nextFloat() * 68f;
            float r = 2.4f, g = 1.0f, b = 0.25f;
            float shape = 0f;
            float ay = -35f;
            if ("lightning".equals(element)) {
                r = 0.6f; g = 1.6f; b = 2.8f;
                shape = 1f;
                ay = 0f;
            } else if ("volcano".equals(element)) {
                r = 2.6f; g = 0.7f; b = 0.15f;
                ay = 85f;
            }
            spawn(x + (rng.nextFloat() - 0.5f) * 18f,
                    y + (rng.nextFloat() - 0.5f) * 14f,
                    (float) Math.cos(ang) * spd,
                    (float) Math.sin(ang) * spd - 15f,
                    0f, ay,
                    3.2f + rng.nextFloat() * 3.5f, 0.5f,
                    r, g, b, 0.95f,
                    0.35f + rng.nextFloat() * 0.45f,
                    shape, true);
        }
    }

    /** Rising warm embers for campfires / torches. */
    public void emitCampfireEmber(float x, float y) {
        spawn(x + (rng.nextFloat() - 0.5f) * 12f,
                y + (rng.nextFloat() - 0.5f) * 4f,
                (rng.nextFloat() - 0.5f) * 14f,
                -18f - rng.nextFloat() * 26f,
                (rng.nextFloat() - 0.5f) * 8f, -4f,
                1.8f + rng.nextFloat() * 2.2f, 0.3f,
                2.4f, 0.9f + rng.nextFloat() * 0.6f, 0.2f, 0.95f,
                0.7f + rng.nextFloat() * 0.9f,
                0f, true);
    }

    /** Soft ground dust puff when running or landing. */
    public void emitDust(float x, float y, int count) {
        for (int i = 0; i < count; i++) {
            spawn(x + (rng.nextFloat() - 0.5f) * 8f,
                    y + (rng.nextFloat() - 0.5f) * 3f,
                    (rng.nextFloat() - 0.5f) * 18f,
                    -6f - rng.nextFloat() * 14f,
                    0f, 12f,
                    3.0f + rng.nextFloat() * 3.0f, 7.5f,
                    0.82f, 0.76f, 0.66f, 0.42f,
                    0.35f + rng.nextFloat() * 0.30f,
                    2f, false);
        }
    }

    /** Ambient stage atmosphere particles (forest motes, mist, feathers, volcanic ash). */
    public void emitAmbient(int stageNum, float canvasW, float canvasH) {
        if (rng.nextFloat() > 0.35f) return;
        float x = rng.nextFloat() * canvasW;
        float y = rng.nextFloat() * canvasH;
        if (stageNum == 2 || stageNum == 4 || stageNum == 6 || stageNum == 8) {
            // Night fireflies / drifting embers
            spawn(x, canvasH * (0.5f + rng.nextFloat() * 0.5f),
                    (rng.nextFloat() - 0.5f) * 10f, -10f - rng.nextFloat() * 14f,
                    0f, 0f, 1.5f, 0.4f,
                    2.0f, 1.1f, 0.35f, 0.8f,
                    1.2f + rng.nextFloat() * 1.4f, 0f, true);
        } else if (stageNum == 7) {
            // High-altitude wind streaks on the Great Eagle
            spawn(canvasW + 5f, rng.nextFloat() * canvasH,
                    -95f - rng.nextFloat() * 60f, 18f + rng.nextFloat() * 12f,
                    0f, 0f, 2.4f, 1.2f,
                    0.95f, 0.98f, 1.05f, 0.45f,
                    1.2f + rng.nextFloat() * 0.8f, 2f, false);
        } else if (stageNum == 9) {
            // Death Adder's Castle crimson ash
            spawn(x, canvasH + 4f,
                    (rng.nextFloat() - 0.5f) * 16f, -16f - rng.nextFloat() * 20f,
                    0f, 0f, 2.0f, 0.5f,
                    2.2f, 0.42f, 0.20f, 0.85f,
                    1.4f + rng.nextFloat() * 1.2f, 0f, true);
        } else {
            // Sunlit forest / village golden pollen motes
            spawn(x, y,
                    -8f + rng.nextFloat() * 16f, -5f - rng.nextFloat() * 8f,
                    0f, 0f, 1.4f, 0.5f,
                    1.3f, 1.25f, 0.85f, 0.42f,
                    1.6f + rng.nextFloat() * 1.4f, 0f, true);
        }
    }

    public void update(float dt) {
        for (Particle p : pool) {
            if (!p.active) continue;
            p.age += dt;
            if (p.age >= p.life) {
                p.active = false;
                continue;
            }
            p.vx += p.ax * dt;
            p.vy += p.ay * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
        }
    }

    public void render(FloatBuffer projection, float shakeX, float shakeY) {
        shader.bind();
        shader.setMat4("uProjection", projection);
        shader.setVec2("uShakeOffset", shakeX, shakeY);

        GL30.glBindVertexArray(vao);
        // Pass 1: alpha-blended dust/mist
        renderBatch(false);
        // Pass 2: HDR additive sparks/embers/magic
        renderBatch(true);

        GL30.glBindVertexArray(0);
        GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
    }

    private void renderBatch(boolean additivePass) {
        vertexBuffer.clear();
        int vertCount = 0;

        for (Particle p : pool) {
            if (!p.active || p.additive != additivePass) continue;
            float t = p.age / p.life;
            float size = p.sizeStart + (p.sizeEnd - p.sizeStart) * t;
            float alpha = p.a * (1f - t);
            float hs = size * 0.5f;

            float x0 = p.x - hs, y0 = p.y - hs;
            float x1 = p.x + hs, y1 = p.y + hs;

            putVert(x0, y0, 0f, 0f, p.r, p.g, p.b, alpha, p.shape);
            putVert(x1, y0, 1f, 0f, p.r, p.g, p.b, alpha, p.shape);
            putVert(x1, y1, 1f, 1f, p.r, p.g, p.b, alpha, p.shape);

            putVert(x0, y0, 0f, 0f, p.r, p.g, p.b, alpha, p.shape);
            putVert(x1, y1, 1f, 1f, p.r, p.g, p.b, alpha, p.shape);
            putVert(x0, y1, 0f, 1f, p.r, p.g, p.b, alpha, p.shape);
            vertCount += 6;
        }

        if (vertCount == 0) return;

        vertexBuffer.flip();
        if (additivePass) {
            GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE);
        } else {
            GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
        }

        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, vbo);
        GL15.glBufferSubData(GL15.GL_ARRAY_BUFFER, 0, vertexBuffer);
        GL11.glDrawArrays(GL11.GL_TRIANGLES, 0, vertCount);
    }

    private void putVert(float x, float y, float u, float v,
                         float r, float g, float b, float a, float shape) {
        vertexBuffer.put(x).put(y).put(u).put(v)
                .put(r).put(g).put(b).put(a).put(shape);
    }

    public void dispose() {
        if (vbo != 0) GL15.glDeleteBuffers(vbo);
        if (vao != 0) GL30.glDeleteVertexArrays(vao);
        if (shader != null) shader.dispose();
    }
}
