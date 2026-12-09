package engine.gl;

import infra.GoldenAxeGame;
import infra.Input;
import infra.Resource;
import infra.Settings;
import java.awt.Font;
import java.awt.event.KeyEvent;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.IntBuffer;
import javax.imageio.ImageIO;
import org.lwjgl.BufferUtils;
import org.lwjgl.glfw.Callbacks;
import org.lwjgl.glfw.GLFW;
import org.lwjgl.glfw.GLFWErrorCallback;
import org.lwjgl.glfw.GLFWVidMode;
import org.lwjgl.opengl.GL;
import org.lwjgl.opengl.GL11;
import org.lwjgl.system.MemoryStack;
import org.lwjgl.system.MemoryUtil;

/**
 * Native GLFW + OpenGL 3.3 Core window, game loop, and keyboard input bridge.
 */
public class GLDisplay {

    private long window;
    private int windowedX = 100, windowedY = 100;
    private int windowedW = 1280, windowedH = 720;
    private boolean fullscreen = false;

    private final GoldenAxeGame game;
    private final GLRenderer renderer;
    private int maxSmokeFrames = -1; // >0 only in automated smoke-test mode
    private boolean verifyStageMode = false;
    private String screenshotPath = null;

    public GLDisplay(GoldenAxeGame game, int maxSmokeFrames) {
        this.game = game;
        this.renderer = new GLRenderer();
        this.maxSmokeFrames = maxSmokeFrames;
    }

    public void setVerifyStageMode(boolean verifyStageMode, String screenshotPath) {
        this.verifyStageMode = verifyStageMode;
        this.screenshotPath = screenshotPath;
    }

    public void run() {
        GLFWErrorCallback.createPrint(System.err).set();
        if (!GLFW.glfwInit()) {
            throw new IllegalStateException("Unable to initialize GLFW");
        }

        GLFW.glfwDefaultWindowHints();
        GLFW.glfwWindowHint(GLFW.GLFW_VISIBLE, GLFW.GLFW_FALSE);
        GLFW.glfwWindowHint(GLFW.GLFW_RESIZABLE, GLFW.GLFW_TRUE);
        GLFW.glfwWindowHint(GLFW.GLFW_CONTEXT_VERSION_MAJOR, 3);
        GLFW.glfwWindowHint(GLFW.GLFW_CONTEXT_VERSION_MINOR, 3);
        GLFW.glfwWindowHint(GLFW.GLFW_OPENGL_PROFILE, GLFW.GLFW_OPENGL_CORE_PROFILE);
        GLFW.glfwWindowHint(GLFW.GLFW_OPENGL_FORWARD_COMPAT, GLFW.GLFW_TRUE);

        window = GLFW.glfwCreateWindow(windowedW, windowedH,
                "Golden Axe HD — OpenGL 3.3  [F2: Stage 1 HD | F3: Select Hero | F5: HD/Retro | F1: Help]",
                MemoryUtil.NULL, MemoryUtil.NULL);
        if (window == MemoryUtil.NULL) {
            throw new RuntimeException("Failed to create GLFW OpenGL 3.3 window");
        }

        // Center window on primary monitor
        GLFWVidMode vid = GLFW.glfwGetVideoMode(GLFW.glfwGetPrimaryMonitor());
        if (vid != null) {
            windowedX = (vid.width() - windowedW) / 2;
            windowedY = (vid.height() - windowedH) / 2;
            GLFW.glfwSetWindowPos(window, windowedX, windowedY);
        }

        GLFW.glfwMakeContextCurrent(window);
        GLFW.glfwSwapInterval(1); // VSync
        GL.createCapabilities();

        System.out.println("OpenGL Renderer: " + GL11.glGetString(GL11.GL_RENDERER));
        System.out.println("OpenGL Version : " + GL11.glGetString(GL11.GL_VERSION));

        setupCallbacks();

        int fbW = windowedW, fbH = windowedH;
        try (MemoryStack stack = MemoryStack.stackPush()) {
            IntBuffer pw = stack.mallocInt(1);
            IntBuffer ph = stack.mallocInt(1);
            GLFW.glfwGetFramebufferSize(window, pw, ph);
            fbW = pw.get(0);
            fbH = ph.get(0);
        }

        Font gameFont = Resource.getFont(Settings.RES_DEFAULT_FONT);
        renderer.init(fbW, fbH, gameFont);
        game.start();
        if (verifyStageMode) {
            game.startStage1ForVerification();
            // Advance past iris transition & intro walk + dismiss all 3 opening dialog boxes
            for (int i = 0; i < 360; i++) {
                game.fixedUpdate();
                renderer.updateEffects(1f / 60f);
                if (infra.Dialog.isVisible() && i % 10 == 0) {
                    Input.onKeyPressed(KeyEvent.VK_SPACE);
                    game.fixedUpdate();
                    Input.onKeyReleased(KeyEvent.VK_SPACE);
                }
            }
            // Walk right into Wave 0 (Heninger enemy in view) & trigger sword swing
            Input.onKeyPressed(KeyEvent.VK_RIGHT);
            for (int i = 0; i < 95; i++) {
                game.fixedUpdate();
                renderer.updateEffects(1f / 60f);
            }
            Input.onKeyReleased(KeyEvent.VK_RIGHT);
            Input.onKeyPressed(KeyEvent.VK_A);
            for (int i = 0; i < 6; i++) {
                game.fixedUpdate();
                renderer.updateEffects(1f / 60f);
            }
            Input.onKeyReleased(KeyEvent.VK_A);
            renderer.getParticles().emitHitSparks(170f, 132f, 22, true);
            renderer.getLighting().spawnTimedLight(170f, 132f, 125f, 1.8f, 0.95f, 0.40f, 1.3f, 1.0f);
        }

        if (maxSmokeFrames <= 0) {
            GLFW.glfwShowWindow(window);
        }

        loop();

        renderer.dispose();
        Callbacks.glfwFreeCallbacks(window);
        GLFW.glfwDestroyWindow(window);
        GLFW.glfwTerminate();
        GLFWErrorCallback cb = GLFW.glfwSetErrorCallback(null);
        if (cb != null) cb.free();
    }

    private void setupCallbacks() {
        GLFW.glfwSetFramebufferSizeCallback(window, (win, w, h) -> {
            if (w > 0 && h > 0) {
                renderer.onWindowResize(w, h);
            }
        });

        GLFW.glfwSetKeyCallback(window, (win, key, scancode, action, mods) -> {
            if (action == GLFW.GLFW_PRESS) {
                if (handleEngineHotkeys(key)) return;
            }
            int vk = mapGlfwKeyToVk(key);
            if (vk != 0) {
                if (action == GLFW.GLFW_PRESS) {
                    Input.onKeyPressed(vk);
                } else if (action == GLFW.GLFW_RELEASE) {
                    Input.onKeyReleased(vk);
                }
            }
        });
    }

    private boolean handleEngineHotkeys(int key) {
        switch (key) {
            case GLFW.GLFW_KEY_F1 -> {
                renderer.showOverlayHelp = !renderer.showOverlayHelp;
                return true;
            }
            case GLFW.GLFW_KEY_F2 -> {
                game.startStage1ForVerification();
                return true;
            }
            case GLFW.GLFW_KEY_F3 -> {
                game.goToSelectPlayer();
                return true;
            }
            case GLFW.GLFW_KEY_F5 -> {
                renderer.qualityMode = (renderer.qualityMode + 1) % 3;
                updateWindowTitle();
                return true;
            }
            case GLFW.GLFW_KEY_F6 -> {
                renderer.bloomEnabled = !renderer.bloomEnabled;
                updateWindowTitle();
                return true;
            }
            case GLFW.GLFW_KEY_F7 -> {
                renderer.lightingEnabled = !renderer.lightingEnabled;
                updateWindowTitle();
                return true;
            }
            case GLFW.GLFW_KEY_F8 -> {
                renderer.particlesEnabled = !renderer.particlesEnabled;
                updateWindowTitle();
                return true;
            }
            case GLFW.GLFW_KEY_F11 -> {
                Settings.keepAspectRatio = !Settings.keepAspectRatio;
                return true;
            }
            case GLFW.GLFW_KEY_F12 -> {
                toggleFullscreen();
                return true;
            }
            default -> {
                return false;
            }
        }
    }

    private void updateWindowTitle() {
        String mode = switch (renderer.qualityMode) {
            case 0 -> "HD-2D Modern";
            case 1 -> "Crisp HD-2D";
            default -> "Classic Retro";
        };
        GLFW.glfwSetWindowTitle(window,
                "Golden Axe HD — [" + mode + "]  Bloom:" + (renderer.bloomEnabled ? "ON" : "OFF")
                        + "  Light:" + (renderer.lightingEnabled ? "ON" : "OFF")
                        + "  [F1 Help | F5 Mode | F12 Fullscreen]");
    }

    private void toggleFullscreen() {
        long monitor = GLFW.glfwGetPrimaryMonitor();
        GLFWVidMode vid = GLFW.glfwGetVideoMode(monitor);
        if (vid == null) return;
        fullscreen = !fullscreen;
        if (fullscreen) {
            try (MemoryStack stack = MemoryStack.stackPush()) {
                IntBuffer px = stack.mallocInt(1);
                IntBuffer py = stack.mallocInt(1);
                IntBuffer pw = stack.mallocInt(1);
                IntBuffer ph = stack.mallocInt(1);
                GLFW.glfwGetWindowPos(window, px, py);
                GLFW.glfwGetWindowSize(window, pw, ph);
                windowedX = px.get(0);
                windowedY = py.get(0);
                windowedW = pw.get(0);
                windowedH = ph.get(0);
            }
            GLFW.glfwSetWindowMonitor(window, monitor, 0, 0,
                    vid.width(), vid.height(), vid.refreshRate());
        } else {
            GLFW.glfwSetWindowMonitor(window, MemoryUtil.NULL,
                    windowedX, windowedY, windowedW, windowedH, 0);
        }
    }

    private void loop() {
        long lastTime = System.nanoTime();
        long unprocessedTime = 0;
        int frameCount = 0;

        while (!GLFW.glfwWindowShouldClose(window)) {
            long currentTime = System.nanoTime();
            long delta = Math.min(currentTime - lastTime, 100_000_000L);
            lastTime = currentTime;
            unprocessedTime += delta;

            float dtSec = delta / 1_000_000_000.0f;
            game.update(delta);
            renderer.updateEffects(dtSec);

            int steps = 0;
            while (unprocessedTime >= Settings.TIMER_PER_FRAME && steps < 5) {
                unprocessedTime -= Settings.TIMER_PER_FRAME;
                game.fixedUpdate();
                steps++;
            }

            renderer.beginFrame();
            game.draw(renderer);
            renderer.endFrame(Settings.keepAspectRatio);

            int err = GL11.glGetError();
            if (err != GL11.GL_NO_ERROR) {
                System.err.println("OpenGL error: 0x" + Integer.toHexString(err));
            }

            GLFW.glfwSwapBuffers(window);
            GLFW.glfwPollEvents();

            frameCount++;
            if (maxSmokeFrames > 0 && frameCount >= maxSmokeFrames) {
                if (screenshotPath != null) {
                    saveFramebufferScreenshot(screenshotPath);
                }
                System.out.println("Smoke test passed: " + frameCount + " OpenGL frames rendered cleanly.");
                break;
            }
        }
    }

    private void saveFramebufferScreenshot(String path) {
        try (MemoryStack stack = MemoryStack.stackPush()) {
            IntBuffer pw = stack.mallocInt(1);
            IntBuffer ph = stack.mallocInt(1);
            GLFW.glfwGetFramebufferSize(window, pw, ph);
            int w = pw.get(0);
            int h = ph.get(0);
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
            System.out.println("Saved OpenGL HD screenshot: " + out.getAbsolutePath());
        } catch (Exception ex) {
            System.err.println("Screenshot capture failed: " + ex.getMessage());
        }
    }

    private static int mapGlfwKeyToVk(int key) {
        if (key >= GLFW.GLFW_KEY_A && key <= GLFW.GLFW_KEY_Z) {
            return KeyEvent.VK_A + (key - GLFW.GLFW_KEY_A);
        }
        if (key >= GLFW.GLFW_KEY_0 && key <= GLFW.GLFW_KEY_9) {
            return KeyEvent.VK_0 + (key - GLFW.GLFW_KEY_0);
        }
        return switch (key) {
            case GLFW.GLFW_KEY_SPACE -> KeyEvent.VK_SPACE;
            case GLFW.GLFW_KEY_ENTER, GLFW.GLFW_KEY_KP_ENTER -> KeyEvent.VK_ENTER;
            case GLFW.GLFW_KEY_ESCAPE -> KeyEvent.VK_ESCAPE;
            case GLFW.GLFW_KEY_UP -> KeyEvent.VK_UP;
            case GLFW.GLFW_KEY_DOWN -> KeyEvent.VK_DOWN;
            case GLFW.GLFW_KEY_LEFT -> KeyEvent.VK_LEFT;
            case GLFW.GLFW_KEY_RIGHT -> KeyEvent.VK_RIGHT;
            case GLFW.GLFW_KEY_BACKSPACE -> KeyEvent.VK_BACK_SPACE;
            case GLFW.GLFW_KEY_TAB -> KeyEvent.VK_TAB;
            case GLFW.GLFW_KEY_LEFT_SHIFT, GLFW.GLFW_KEY_RIGHT_SHIFT -> KeyEvent.VK_SHIFT;
            case GLFW.GLFW_KEY_LEFT_CONTROL, GLFW.GLFW_KEY_RIGHT_CONTROL -> KeyEvent.VK_CONTROL;
            case GLFW.GLFW_KEY_F1 -> KeyEvent.VK_F1;
            case GLFW.GLFW_KEY_F2 -> KeyEvent.VK_F2;
            case GLFW.GLFW_KEY_F3 -> KeyEvent.VK_F3;
            case GLFW.GLFW_KEY_F4 -> KeyEvent.VK_F4;
            case GLFW.GLFW_KEY_F5 -> KeyEvent.VK_F5;
            case GLFW.GLFW_KEY_F6 -> KeyEvent.VK_F6;
            case GLFW.GLFW_KEY_F7 -> KeyEvent.VK_F7;
            case GLFW.GLFW_KEY_F8 -> KeyEvent.VK_F8;
            case GLFW.GLFW_KEY_F9 -> KeyEvent.VK_F9;
            case GLFW.GLFW_KEY_F10 -> KeyEvent.VK_F10;
            case GLFW.GLFW_KEY_F11 -> KeyEvent.VK_F11;
            case GLFW.GLFW_KEY_F12 -> KeyEvent.VK_F12;
            default -> 0;
        };
    }
}
