package engine.gl;

import static infra.Settings.CANVAS_HEIGHT;
import static infra.Settings.CANVAS_WIDTH;
import java.awt.Color;
import java.awt.Font;
import java.awt.Rectangle;
import java.awt.image.BufferedImage;
import java.nio.FloatBuffer;
import java.util.Random;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL13;
import org.lwjgl.opengl.GL15;
import org.lwjgl.opengl.GL20;
import org.lwjgl.opengl.GL30;

/**
 * Modern OpenGL 3.3 Core HDR 2.5D Renderer.
 *
 * Features:
 * - Multi-pass HDR framebuffer (GL_RGBA16F) at full native HD resolution
 * - Dual-pass separable Gaussian Bloom for glowing magic, fire, sparks & campfires
 * - Procedural Sobel normal-mapping + dynamic directional & 32 point lights
 * - GPU terrain-heightmap projected soft shadows (replaces CPU Shadow.java)
 * - Hardware additive blending & GPU hit-flash shader (replaces pre-baked silhouettes)
 * - ACES Filmic Tone Mapping, atmospheric horizon fog, radial magic shockwaves & shake
 * - Live-switchable visual fidelity modes (F5: HD-2D Modern / Crisp HD-2D / Classic Retro)
 */
public class GLRenderer {

    private static GLRenderer instance;

    public static GLRenderer get() {
        return instance;
    }

    // Visual quality toggles (live interactive hotkeys)
    public int qualityMode = 0; // 0 = HD-2D Modern, 1 = Crisp HD-2D, 2 = Classic Retro
    public boolean bloomEnabled = true;
    public boolean lightingEnabled = true;
    public boolean particlesEnabled = true;
    public boolean showOverlayHelp = false;

    private final GLTextureManager textures = new GLTextureManager();
    private final LightingSystem lighting = new LightingSystem();
    private final ParticleSystem particles = new ParticleSystem();
    private final GLFontAtlas fontAtlas = new GLFontAtlas();

    private ShaderProgram spriteShader;
    private ShaderProgram shadowShader;
    private ShaderProgram bloomExtractShader;
    private ShaderProgram bloomBlurShader;
    private ShaderProgram postShader;

    private Framebuffer hdrFbo;
    private Framebuffer bloomFboA;
    private Framebuffer bloomFboB;

    private int spriteVao, spriteVbo;
    private int shadowVao, shadowVbo;
    private int quadVao, quadVbo;

    private final FloatBuffer spriteVertBuf = BufferUtils.createFloatBuffer(6 * 12);
    private final FloatBuffer shadowVertBuf = BufferUtils.createFloatBuffer(6 * 6);
    private final FloatBuffer orthoMatrix = BufferUtils.createFloatBuffer(16);

    private int windowWidth = 1280;
    private int windowHeight = 720;
    private int renderWidth = 1280;
    private int renderHeight = 720;

    // Render state
    private float currentAlpha = 1.0f;
    private boolean currentAdditive = false;
    private boolean currentLit = true;
    private float currentEmissive = 0.0f;
    private float currentNormalStrength = 1.35f;
    private boolean currentIsSprite = true;
    private boolean currentNativeHD = false;
    private float flashR = 1f, flashG = 1f, flashB = 1f, flashA = 0f;

    // Camera effects
    private float shakeIntensity = 0f;
    private float shakeOffsetX = 0f;
    private float shakeOffsetY = 0f;
    private float shockCenterX = 0.5f;
    private float shockCenterY = 0.5f;
    private float shockTime = -1f;
    private float totalTime = 0f;
    private final Random rng = new Random();

    public GLRenderer() {
        instance = this;
    }

    public void init(int winW, int winH, Font gameFont) {
        this.windowWidth = Math.max(1, winW);
        this.windowHeight = Math.max(1, winH);
        this.renderWidth = this.windowWidth;
        this.renderHeight = this.windowHeight;

        GL11.glDisable(GL11.GL_DEPTH_TEST);
        GL11.glEnable(GL11.GL_BLEND);
        GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);

        textures.init();
        fontAtlas.init(gameFont, textures);
        particles.init();

        spriteShader = new ShaderProgram("/shaders/sprite_hd.vert", "/shaders/sprite_hd.frag");
        shadowShader = new ShaderProgram("/shaders/shadow_hd.vert", "/shaders/shadow_hd.frag");
        bloomExtractShader = new ShaderProgram("/shaders/post_quad.vert", "/shaders/bloom_extract.frag");
        bloomBlurShader = new ShaderProgram("/shaders/post_quad.vert", "/shaders/bloom_blur.frag");
        postShader = new ShaderProgram("/shaders/post_quad.vert", "/shaders/post_composite.frag");

        initBuffers();
        buildOrthoMatrix(CANVAS_WIDTH, CANVAS_HEIGHT);
        createFramebuffers(renderWidth, renderHeight);
    }

    private void initBuffers() {
        // Sprite dynamic VAO: pos(2), uv(2), color(4), uvBounds(4) = 12 floats
        spriteVao = GL30.glGenVertexArrays();
        spriteVbo = GL15.glGenBuffers();
        GL30.glBindVertexArray(spriteVao);
        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, spriteVbo);
        GL15.glBufferData(GL15.GL_ARRAY_BUFFER, 6L * 12 * Float.BYTES, GL15.GL_DYNAMIC_DRAW);
        int sStride = 12 * Float.BYTES;
        GL20.glVertexAttribPointer(0, 2, GL11.GL_FLOAT, false, sStride, 0);
        GL20.glEnableVertexAttribArray(0);
        GL20.glVertexAttribPointer(1, 2, GL11.GL_FLOAT, false, sStride, 2L * Float.BYTES);
        GL20.glEnableVertexAttribArray(1);
        GL20.glVertexAttribPointer(2, 4, GL11.GL_FLOAT, false, sStride, 4L * Float.BYTES);
        GL20.glEnableVertexAttribArray(2);
        GL20.glVertexAttribPointer(3, 4, GL11.GL_FLOAT, false, sStride, 8L * Float.BYTES);
        GL20.glEnableVertexAttribArray(3);

        // Shadow dynamic VAO: pos(2), uv(2), worldXZ(2) = 6 floats
        shadowVao = GL30.glGenVertexArrays();
        shadowVbo = GL15.glGenBuffers();
        GL30.glBindVertexArray(shadowVao);
        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, shadowVbo);
        GL15.glBufferData(GL15.GL_ARRAY_BUFFER, 6L * 6 * Float.BYTES, GL15.GL_DYNAMIC_DRAW);
        int shStride = 6 * Float.BYTES;
        GL20.glVertexAttribPointer(0, 2, GL11.GL_FLOAT, false, shStride, 0);
        GL20.glEnableVertexAttribArray(0);
        GL20.glVertexAttribPointer(1, 2, GL11.GL_FLOAT, false, shStride, 2L * Float.BYTES);
        GL20.glEnableVertexAttribArray(1);
        GL20.glVertexAttribPointer(2, 2, GL11.GL_FLOAT, false, shStride, 4L * Float.BYTES);
        GL20.glEnableVertexAttribArray(2);

        // Fullscreen post-processing quad VAO: pos(2), uv(2)
        float[] quadVerts = {
            -1f, -1f, 0f, 0f,
             1f, -1f, 1f, 0f,
             1f,  1f, 1f, 1f,
            -1f, -1f, 0f, 0f,
             1f,  1f, 1f, 1f,
            -1f,  1f, 0f, 1f
        };
        quadVao = GL30.glGenVertexArrays();
        quadVbo = GL15.glGenBuffers();
        GL30.glBindVertexArray(quadVao);
        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, quadVbo);
        GL15.glBufferData(GL15.GL_ARRAY_BUFFER, quadVerts, GL15.GL_STATIC_DRAW);
        GL20.glVertexAttribPointer(0, 2, GL11.GL_FLOAT, false, 4 * Float.BYTES, 0);
        GL20.glEnableVertexAttribArray(0);
        GL20.glVertexAttribPointer(1, 2, GL11.GL_FLOAT, false, 4 * Float.BYTES, 2L * Float.BYTES);
        GL20.glEnableVertexAttribArray(1);

        GL30.glBindVertexArray(0);
    }

    private void buildOrthoMatrix(float w, float h) {
        orthoMatrix.clear();
        // Column-major 4x4 orthographic matrix mapping (0..w, 0..h) top-left -> NDC
        float[] m = {
            2f / w,  0f,      0f,  0f,
            0f,     -2f / h,  0f,  0f,
            0f,      0f,     -1f,  0f,
           -1f,      1f,      0f,  1f
        };
        orthoMatrix.put(m).flip();
    }

    private void createFramebuffers(int w, int h) {
        hdrFbo = new Framebuffer(w, h, true);
        int bw = Math.max(1, w / 2);
        int bh = Math.max(1, h / 2);
        bloomFboA = new Framebuffer(bw, bh, true);
        bloomFboB = new Framebuffer(bw, bh, true);
    }

    public void onWindowResize(int winW, int winH) {
        if (winW <= 0 || winH <= 0) return;
        this.windowWidth = winW;
        this.windowHeight = winH;
        this.renderWidth = winW;
        this.renderHeight = winH;
        if (hdrFbo != null) {
            hdrFbo.resize(renderWidth, renderHeight);
            bloomFboA.resize(Math.max(1, renderWidth / 2), Math.max(1, renderHeight / 2));
            bloomFboB.resize(Math.max(1, renderWidth / 2), Math.max(1, renderHeight / 2));
        }
    }

    public void updateEffects(float dt) {
        totalTime += dt;
        lighting.update(dt);
        if (particlesEnabled) {
            particles.update(dt);
        }
        if (shakeIntensity > 0.01f) {
            shakeOffsetX = (rng.nextFloat() * 2f - 1f) * shakeIntensity;
            shakeOffsetY = (rng.nextFloat() * 2f - 1f) * shakeIntensity;
            shakeIntensity *= (float) Math.pow(0.015, dt);
        } else {
            shakeIntensity = 0f;
            shakeOffsetX = 0f;
            shakeOffsetY = 0f;
        }
        if (shockTime >= 0f) {
            shockTime += dt * 1.45f;
            if (shockTime >= 1.0f) {
                shockTime = -1f;
            }
        }
    }

    public void triggerShake(float amount) {
        shakeIntensity = Math.min(6.0f, Math.max(shakeIntensity, amount));
    }

    public void triggerShockwave(float virtualX, float virtualY) {
        shockCenterX = Math.max(0.05f, Math.min(0.95f, virtualX / CANVAS_WIDTH));
        shockCenterY = Math.max(0.05f, Math.min(0.95f, 1.0f - (virtualY / CANVAS_HEIGHT)));
        shockTime = 0.001f;
    }

    public void beginFrame() {
        lighting.beginFrame();
        resetRenderState();
        hdrFbo.bind();
        GL11.glDisable(GL11.GL_SCISSOR_TEST);
        GL11.glClearColor(0f, 0f, 0f, 1f);
        GL11.glClear(GL11.GL_COLOR_BUFFER_BIT);
    }

    public void renderParticlesPass() {
        if (particlesEnabled && qualityMode != 2) {
            particles.render(orthoMatrix, shakeOffsetX, shakeOffsetY);
        }
    }

    public void endFrame(boolean keepAspectRatio) {
        GL11.glDisable(GL11.GL_SCISSOR_TEST);
        GL11.glDisable(GL11.GL_BLEND);

        // Pass 2: HDR Bloom Extract + Ping-Pong Gaussian Blur
        if (bloomEnabled && qualityMode != 2) {
            bloomFboA.bind();
            bloomExtractShader.bind();
            bloomExtractShader.setInt("uSceneTex", 0);
            bloomExtractShader.setFloat("uThreshold", 0.98f);
            GL13.glActiveTexture(GL13.GL_TEXTURE0);
            GL11.glBindTexture(GL11.GL_TEXTURE_2D, hdrFbo.getColorTexId());
            drawFullscreenQuad();

            bloomBlurShader.bind();
            bloomBlurShader.setInt("uImage", 0);
            // 2 iterations of H+V Gaussian blur for creamy cinematic glow
            for (int pass = 0; pass < 2; pass++) {
                bloomFboB.bind();
                bloomBlurShader.setVec2("uDirection", 1.0f / bloomFboA.getWidth(), 0f);
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, bloomFboA.getColorTexId());
                drawFullscreenQuad();

                bloomFboA.bind();
                bloomBlurShader.setVec2("uDirection", 0f, 1.0f / bloomFboB.getHeight());
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, bloomFboB.getColorTexId());
                drawFullscreenQuad();
            }
        }

        // Pass 3: Final Post-Processing Composite to Window Backbuffer
        Framebuffer.unbind(windowWidth, windowHeight);
        GL11.glClearColor(0f, 0f, 0f, 1f);
        GL11.glClear(GL11.GL_COLOR_BUFFER_BIT);

        int vpX = 0, vpY = 0, vpW = windowWidth, vpH = windowHeight;
        if (keepAspectRatio) {
            double targetAspect = (double) CANVAS_WIDTH / CANVAS_HEIGHT;
            double winAspect = (double) windowWidth / windowHeight;
            if (winAspect > targetAspect) {
                vpH = windowHeight;
                vpW = (int) Math.round(vpH * targetAspect);
                vpX = (windowWidth - vpW) / 2;
            } else {
                vpW = windowWidth;
                vpH = (int) Math.round(vpW / targetAspect);
                vpY = (windowHeight - vpH) / 2;
            }
        }
        GL11.glViewport(vpX, vpY, vpW, vpH);

        postShader.bind();
        postShader.setInt("uSceneTex", 0);
        postShader.setInt("uBloomTex", 1);
        postShader.setInt("uQualityMode", qualityMode);
        postShader.setFloat("uBloomEnabled", bloomEnabled ? 1f : 0f);
        postShader.setFloat("uBloomStrength", 0.42f);
        float[] fog = lighting.getFogTint();
        postShader.setVec3("uFogTint", fog[0], fog[1], fog[2]);
        postShader.setFloat("uFogAmount", lightingEnabled ? lighting.getFogAmount() : 0f);
        postShader.setFloat("uVignetteStrength", 0.20f);
        postShader.setFloat("uTime", totalTime);
        postShader.setVec2("uShockCenter", shockCenterX, shockCenterY);
        postShader.setFloat("uShockTime", shockTime);

        GL13.glActiveTexture(GL13.GL_TEXTURE0);
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, hdrFbo.getColorTexId());
        GL13.glActiveTexture(GL13.GL_TEXTURE1);
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, bloomFboA.getColorTexId());
        drawFullscreenQuad();

        // Optional crisp Help / Graphics Status HUD (toggled with F1)
        GL11.glEnable(GL11.GL_BLEND);
        GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
        if (showOverlayHelp) {
            drawHelpOverlay();
        }
    }

    private void drawHelpOverlay() {
        setLit(false);
        setAdditive(false);
        setFlash(1f, 1f, 1f, 0f);
        setAlpha(0.78f);
        drawFilledRect(4, 4, 268, 74, new Color(10, 12, 22));
        setAlpha(1.0f);
        String modeStr = switch (qualityMode) {
            case 0 -> "HD-2D MODERN";
            case 1 -> "CRISP HD-2D";
            default -> "CLASSIC RETRO";
        };
        drawText("GOLDEN AXE HD (OPENGL 3.3)", 10, 16, new Color(255, 215, 95), 0.9f);
        drawText("F5 MODE: " + modeStr + " | F6 BLOOM: " + (bloomEnabled ? "ON" : "OFF"),
                10, 29, Color.WHITE, 0.72f);
        drawText("F7 LIGHT: " + (lightingEnabled ? "ON" : "OFF")
                + " | F8 PARTICLES: " + (particlesEnabled ? "ON" : "OFF"),
                10, 40, Color.WHITE, 0.72f);
        drawText("P1: ARROWS | A:ATK  S/SPC:JMP  D:MAG  F:SPECIAL",
                10, 54, new Color(185, 235, 255), 0.65f);
        drawText("2P: P1(ARROWS+O/P/I)  P2(WASD+G/H/F) | F11/F12",
                10, 66, new Color(185, 235, 255), 0.65f);
    }

    private void drawFullscreenQuad() {
        GL30.glBindVertexArray(quadVao);
        GL11.glDrawArrays(GL11.GL_TRIANGLES, 0, 6);
        GL30.glBindVertexArray(0);
    }

    // --- State setters ---

    public void resetRenderState() {
        currentAlpha = 1.0f;
        currentAdditive = false;
        currentLit = true;
        currentEmissive = 0.0f;
        currentNormalStrength = 1.35f;
        currentIsSprite = true;
        currentNativeHD = false;
        flashA = 0f;
    }

    public void setNativeHD(boolean nativeHD) {
        this.currentNativeHD = nativeHD;
    }

    public void setAlpha(float alpha) {
        this.currentAlpha = Math.max(0f, Math.min(1f, alpha));
    }

    public float getAlpha() {
        return currentAlpha;
    }

    public void setAdditive(boolean additive) {
        this.currentAdditive = additive;
    }

    public void setLit(boolean lit) {
        this.currentLit = lit;
    }

    public void setEmissive(float emissive) {
        this.currentEmissive = emissive;
    }

    public void setNormalStrength(float strength) {
        this.currentNormalStrength = strength;
    }

    public void setIsSprite(boolean isSprite) {
        this.currentIsSprite = isSprite;
    }

    public void setFlash(float r, float g, float b, float amount) {
        this.flashR = r;
        this.flashG = g;
        this.flashB = b;
        this.flashA = Math.max(0f, Math.min(1f, amount));
    }

    public void setClip(Rectangle rect) {
        if (rect == null) {
            GL11.glDisable(GL11.GL_SCISSOR_TEST);
            return;
        }
        int sx = (int) Math.floor(rect.x * (double) renderWidth / CANVAS_WIDTH);
        int sw = (int) Math.ceil(rect.width * (double) renderWidth / CANVAS_WIDTH);
        int sh = (int) Math.ceil(rect.height * (double) renderHeight / CANVAS_HEIGHT);
        int sy = renderHeight - (int) Math.ceil((rect.y + rect.height) * (double) renderHeight / CANVAS_HEIGHT);
        GL11.glEnable(GL11.GL_SCISSOR_TEST);
        GL11.glScissor(Math.max(0, sx), Math.max(0, sy), Math.max(0, sw), Math.max(0, sh));
    }

    public void clearClip() {
        GL11.glDisable(GL11.GL_SCISSOR_TEST);
    }

    // --- Drawing Primitives ---

    public void drawImage(BufferedImage img, float x, float y) {
        if (img == null) return;
        GLTexture tex = textures.getOrUpload(img);
        drawTexture(tex, x, y, tex.regionWidth, tex.regionHeight);
    }

    public void drawDynamicImage(BufferedImage img, boolean dirty,
                                 float dx, float dy, float dw, float dh) {
        if (img == null) return;
        GLTexture tex = textures.getOrUpdateDynamic(img, dirty);
        drawTexture(tex, dx, dy, dw, dh);
    }

    public void drawImageSub(BufferedImage img,
                             float dx1, float dy1, float dx2, float dy2,
                             int sx1, int sy1, int sx2, int sy2) {
        if (img == null) return;
        GLTexture tex = textures.getOrUpload(img);
        float u0 = sx1 / (float) tex.width;
        float v0 = sy1 / (float) tex.height;
        float u1 = sx2 / (float) tex.width;
        float v1 = sy2 / (float) tex.height;
        drawTexturedQuadRaw(tex, dx1, dy1, dx2 - dx1, dy2 - dy1, u0, v0, u1, v1,
                1f, 1f, 1f, currentAlpha);
    }

    public void drawTexture(GLTexture tex, float x, float y, float w, float h) {
        drawTexturedQuadRaw(tex, x, y, w, h, tex.u0, tex.v0, tex.u1, tex.v1,
                1f, 1f, 1f, currentAlpha);
    }

    public void drawTransformedSprite(GLTexture tex,
                                      double anchorX, double anchorY,
                                      int centerX, int centerY,
                                      double scaleX, double scaleY, double angle) {
        float lx0 = -centerX;
        float ly0 = -centerY;
        float lx1 = tex.regionWidth - centerX;
        float ly1 = tex.regionHeight - centerY;

        double cos = Math.cos(angle);
        double sin = Math.sin(angle);

        float[] p0 = transformPoint(lx0, ly0, scaleX, scaleY, cos, sin, anchorX, anchorY);
        float[] p1 = transformPoint(lx1, ly0, scaleX, scaleY, cos, sin, anchorX, anchorY);
        float[] p2 = transformPoint(lx1, ly1, scaleX, scaleY, cos, sin, anchorX, anchorY);
        float[] p3 = transformPoint(lx0, ly1, scaleX, scaleY, cos, sin, anchorX, anchorY);

        drawQuadVertices(tex, p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1],
                tex.u0, tex.v0, tex.u1, tex.v1,
                1f, 1f, 1f, currentAlpha);
    }

    private static float[] transformPoint(float lx, float ly,
                                          double sx, double sy,
                                          double cos, double sin,
                                          double tx, double ty) {
        double x = lx * sx;
        double y = ly * sy;
        double rx = x * cos - y * sin + tx;
        double ry = x * sin + y * cos + ty;
        return new float[]{(float) rx, (float) ry};
    }

    public void drawTexturedQuadRaw(GLTexture tex,
                                    float x, float y, float w, float h,
                                    float u0, float v0, float u1, float v1,
                                    float r, float g, float b, float a) {
        drawQuadVertices(tex,
                x, y,
                x + w, y,
                x + w, y + h,
                x, y + h,
                u0, v0, u1, v1, r, g, b, a);
    }

    private void drawQuadVertices(GLTexture tex,
                                  float x0, float y0,
                                  float x1, float y1,
                                  float x2, float y2,
                                  float x3, float y3,
                                  float u0, float v0, float u1, float v1,
                                  float r, float g, float b, float a) {
        if (currentAdditive) {
            GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE);
        } else {
            GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
        }

        spriteShader.bind();
        spriteShader.setMat4("uProjection", orthoMatrix);
        spriteShader.setVec2("uShakeOffset", currentLit ? shakeOffsetX : 0f,
                currentLit ? shakeOffsetY : 0f);
        spriteShader.setInt("uTexture", 0);
        spriteShader.setVec2("uTexSize", tex.width, tex.height);
        spriteShader.setInt("uQualityMode", qualityMode);
        spriteShader.setFloat("uNativeHD", currentNativeHD ? 1f : 0f);
        spriteShader.setFloat("uLit", currentLit ? 1f : 0f);
        spriteShader.setFloat("uEmissive", currentEmissive);
        spriteShader.setFloat("uNormalStrength", currentNormalStrength);
        spriteShader.setFloat("uIsSprite", currentIsSprite ? 1f : 0f);
        spriteShader.setVec4("uFlashColor", flashR, flashG, flashB, flashA);
        spriteShader.setFloat("uAdditive", currentAdditive ? 1f : 0f);
        lighting.uploadToShader(spriteShader, lightingEnabled && currentLit);

        tex.bind(0);

        float minU = Math.min(u0, u1);
        float minV = Math.min(v0, v1);
        float maxU = Math.max(u0, u1);
        float maxV = Math.max(v0, v1);

        spriteVertBuf.clear();
        putSpriteVert(x0, y0, u0, v0, r, g, b, a, minU, minV, maxU, maxV);
        putSpriteVert(x1, y1, u1, v0, r, g, b, a, minU, minV, maxU, maxV);
        putSpriteVert(x2, y2, u1, v1, r, g, b, a, minU, minV, maxU, maxV);

        putSpriteVert(x0, y0, u0, v0, r, g, b, a, minU, minV, maxU, maxV);
        putSpriteVert(x2, y2, u1, v1, r, g, b, a, minU, minV, maxU, maxV);
        putSpriteVert(x3, y3, u0, v1, r, g, b, a, minU, minV, maxU, maxV);
        spriteVertBuf.flip();

        GL30.glBindVertexArray(spriteVao);
        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, spriteVbo);
        GL15.glBufferSubData(GL15.GL_ARRAY_BUFFER, 0, spriteVertBuf);
        GL11.glDrawArrays(GL11.GL_TRIANGLES, 0, 6);
        GL30.glBindVertexArray(0);
    }

    private void putSpriteVert(float x, float y, float u, float v,
                               float r, float g, float b, float a,
                               float bMinU, float bMinV, float bMaxU, float bMaxV) {
        spriteVertBuf.put(x).put(y).put(u).put(v)
                .put(r).put(g).put(b).put(a)
                .put(bMinU).put(bMinV).put(bMaxU).put(bMaxV);
    }

    /**
     * GPU terrain-heightmap projected sheared shadow (replaces CPU per-pixel Shadow.java).
     */
    public void drawGpuShadow(GLTexture spriteTex,
                              double wx, double wy, double wz,
                              double cameraX, double cameraY,
                              int centerX, int centerY,
                              boolean flipX, double jumpHeight, double shear) {
        float w = spriteTex.regionWidth;
        float h = spriteTex.regionHeight * 0.5f;
        float shCenterX = flipX ? (w - centerX) : centerX;
        float shCenterY = (float) ((spriteTex.regionHeight - centerY) * 0.5 - jumpHeight * 0.2);

        // Local shadow quad coordinates (flipped vertically relative to sprite)
        float topY = -shCenterY;
        float botY = h - shCenterY;
        float leftX = -shCenterX;
        float rightX = w - shCenterX;

        float shearTop = (float) (shear * 0.0);
        float shearBot = (float) (shear * h);

        // World ground-plane coordinates for heightmap lookup
        float wxTL = (float) (wx + leftX + shearTop);
        float wxTR = (float) (wx + rightX + shearTop);
        float wxBR = (float) (wx + rightX + shearBot);
        float wxBL = (float) (wx + leftX + shearBot);

        float wzT = (float) (wz + topY);
        float wzB = (float) (wz + botY);

        // Screen coordinates
        float sxTL = (float) (wxTL - cameraX);
        float sxTR = (float) (wxTR - cameraX);
        float sxBR = (float) (wxBR - cameraX);
        float sxBL = (float) (wxBL - cameraX);

        float syT = (float) (wzT + wy - cameraY);
        float syB = (float) (wzB + wy - cameraY);

        // Flip V vertically so feet attach near wz; flip U if facing opposite
        float uL = flipX ? spriteTex.u1 : spriteTex.u0;
        float uR = flipX ? spriteTex.u0 : spriteTex.u1;
        float vT = spriteTex.v1;
        float vB = spriteTex.v0;

        GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
        shadowShader.bind();
        shadowShader.setMat4("uProjection", orthoMatrix);
        shadowShader.setVec2("uShakeOffset", shakeOffsetX, shakeOffsetY);
        shadowShader.setInt("uSpriteTex", 0);
        shadowShader.setInt("uTerrainTex", 1);

        GLTexture terrainTex = textures.getTerrainTexture();
        if (terrainTex != null) {
            shadowShader.setVec2("uTerrainSize", terrainTex.width, terrainTex.height);
            shadowShader.setFloat("uUseTerrainMask", 1.0f);
            terrainTex.bind(1);
        } else {
            shadowShader.setVec2("uTerrainSize", 0f, 0f);
            shadowShader.setFloat("uUseTerrainMask", 0.0f);
        }
        spriteTex.bind(0);

        shadowShader.setVec4("uUvBounds", spriteTex.u0, spriteTex.v0, spriteTex.u1, spriteTex.v1);
        shadowShader.setFloat("uActorWy", (float) wy);
        shadowShader.setFloat("uShadowAlpha", 0.46f);

        shadowVertBuf.clear();
        putShadowVert(sxTL, syT, uL, vT, wxTL, wzT);
        putShadowVert(sxTR, syT, uR, vT, wxTR, wzT);
        putShadowVert(sxBR, syB, uR, vB, wxBR, wzB);

        putShadowVert(sxTL, syT, uL, vT, wxTL, wzT);
        putShadowVert(sxBR, syB, uR, vB, wxBR, wzB);
        putShadowVert(sxBL, syB, uL, vB, wxBL, wzB);
        shadowVertBuf.flip();

        GL30.glBindVertexArray(shadowVao);
        GL15.glBindBuffer(GL15.GL_ARRAY_BUFFER, shadowVbo);
        GL15.glBufferSubData(GL15.GL_ARRAY_BUFFER, 0, shadowVertBuf);
        GL11.glDrawArrays(GL11.GL_TRIANGLES, 0, 6);
        GL30.glBindVertexArray(0);
    }

    private void putShadowVert(float x, float y, float u, float v, float wx, float wz) {
        shadowVertBuf.put(x).put(y).put(u).put(v).put(wx).put(wz);
    }

    public void drawRigPartQuad(GLTexture tex,
                                float anchorX, float anchorY,
                                float w, float h,
                                float pivotX, float pivotY,
                                float scaleX, float scaleY, float angleRad,
                                float r, float g, float b) {
        float lx0 = -pivotX * w;
        float ly0 = -pivotY * h;
        float lx1 = (1f - pivotX) * w;
        float ly1 = (1f - pivotY) * h;

        double cos = Math.cos(angleRad);
        double sin = Math.sin(angleRad);

        float[] p0 = transformPoint(lx0, ly0, scaleX, scaleY, cos, sin, anchorX, anchorY);
        float[] p1 = transformPoint(lx1, ly0, scaleX, scaleY, cos, sin, anchorX, anchorY);
        float[] p2 = transformPoint(lx1, ly1, scaleX, scaleY, cos, sin, anchorX, anchorY);
        float[] p3 = transformPoint(lx0, ly1, scaleX, scaleY, cos, sin, anchorX, anchorY);

        boolean prevHD = currentNativeHD;
        currentNativeHD = true;
        drawQuadVertices(tex,
                p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1],
                tex.u0, tex.v0, tex.u1, tex.v1,
                r, g, b, currentAlpha);
        currentNativeHD = prevHD;
    }

    public void drawColoredQuad(float x0, float y0, float x1, float y1,
                                float x2, float y2, float x3, float y3,
                                float r, float g, float b, float a) {
        GLTexture white = textures.getWhiteTexture();
        boolean prevHD = currentNativeHD;
        boolean prevSprite = currentIsSprite;
        currentNativeHD = true;
        currentIsSprite = false;
        drawQuadVertices(white, x0, y0, x1, y1, x2, y2, x3, y3,
                0f, 0f, 1f, 1f, r, g, b, a);
        currentNativeHD = prevHD;
        currentIsSprite = prevSprite;
    }

    public void drawSoftEllipseShadow(float cx, float cy, float rx, float ry, float alpha) {
        boolean prevLit = currentLit;
        boolean prevHD = currentNativeHD;
        boolean prevSprite = currentIsSprite;
        currentLit = false;
        currentNativeHD = true;
        currentIsSprite = false;
        GLTexture white = textures.getWhiteTexture();
        // Layered concentric octagonal shadow discs for soft modern contact penumbra
        float[] scales = {1.0f, 0.72f, 0.45f};
        float[] alphas = {alpha * 0.28f, alpha * 0.36f, alpha * 0.45f};
        int segs = 12;
        for (int layer = 0; layer < scales.length; layer++) {
            float lrx = rx * scales[layer];
            float lry = ry * scales[layer];
            float la = alphas[layer];
            for (int i = 0; i < segs; i++) {
                double a0 = (i * 2.0 * Math.PI) / segs;
                double a1 = ((i + 1) * 2.0 * Math.PI) / segs;
                float x1 = cx + (float) Math.cos(a0) * lrx;
                float y1 = cy + (float) Math.sin(a0) * lry;
                float x2 = cx + (float) Math.cos(a1) * lrx;
                float y2 = cy + (float) Math.sin(a1) * lry;
                drawQuadVertices(white, cx, cy, x1, y1, x2, y2, cx, cy,
                        0f, 0f, 1f, 1f, 0.03f, 0.02f, 0.06f, la);
            }
        }
        currentLit = prevLit;
        currentNativeHD = prevHD;
        currentIsSprite = prevSprite;
    }

    public void drawSeamlessHDLayer(GLTexture tex, float scrollX,
                                    float destY, float destH, float tileW) {
        if (tex == null) return;
        float off = scrollX % tileW;
        if (off < 0) off += tileW;
        boolean prevHD = currentNativeHD;
        boolean prevSprite = currentIsSprite;
        currentNativeHD = true;
        currentIsSprite = false;
        for (float x = -off; x < CANVAS_WIDTH + tileW; x += tileW) {
            drawTexturedQuadRaw(tex, x, destY, tileW, destH,
                    0f, 0f, 1f, 1f, 1f, 1f, 1f, currentAlpha);
        }
        currentNativeHD = prevHD;
        currentIsSprite = prevSprite;
    }

    public void drawFilledRect(float x, float y, float w, float h, Color color) {
        GLTexture white = textures.getWhiteTexture();
        float r = color.getRed() / 255f;
        float g = color.getGreen() / 255f;
        float b = color.getBlue() / 255f;
        float a = (color.getAlpha() / 255f) * currentAlpha;
        boolean prevSprite = currentIsSprite;
        currentIsSprite = false;
        drawTexturedQuadRaw(white, x, y, w, h, 0f, 0f, 1f, 1f, r, g, b, a);
        currentIsSprite = prevSprite;
    }

    public void drawRectOutline(float x, float y, float w, float h, Color color) {
        drawFilledRect(x, y, w, 1, color);
        drawFilledRect(x, y + h - 1, w, 1, color);
        drawFilledRect(x, y, 1, h, color);
        drawFilledRect(x + w - 1, y, 1, h, color);
    }

    public void drawText(String text, float x, float y, Color color, float scale) {
        boolean prevLit = currentLit;
        boolean prevSprite = currentIsSprite;
        currentLit = false;
        currentIsSprite = false;
        fontAtlas.drawString(this, text, x, y, color, scale);
        currentLit = prevLit;
        currentIsSprite = prevSprite;
    }

    public GLTextureManager getTextures() {
        return textures;
    }

    public LightingSystem getLighting() {
        return lighting;
    }

    public ParticleSystem getParticles() {
        return particles;
    }

    public void dispose() {
        if (spriteVbo != 0) GL15.glDeleteBuffers(spriteVbo);
        if (spriteVao != 0) GL30.glDeleteVertexArrays(spriteVao);
        if (shadowVbo != 0) GL15.glDeleteBuffers(shadowVbo);
        if (shadowVao != 0) GL30.glDeleteVertexArrays(shadowVao);
        if (quadVbo != 0) GL15.glDeleteBuffers(quadVbo);
        if (quadVao != 0) GL30.glDeleteVertexArrays(quadVao);
        if (hdrFbo != null) hdrFbo.dispose();
        if (bloomFboA != null) bloomFboA.dispose();
        if (bloomFboB != null) bloomFboB.dispose();
        if (spriteShader != null) spriteShader.dispose();
        if (shadowShader != null) shadowShader.dispose();
        if (bloomExtractShader != null) bloomExtractShader.dispose();
        if (bloomBlurShader != null) bloomBlurShader.dispose();
        if (postShader != null) postShader.dispose();
        particles.dispose();
        fontAtlas.dispose();
        textures.dispose();
    }
}
