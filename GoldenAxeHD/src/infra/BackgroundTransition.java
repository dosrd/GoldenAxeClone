package infra;

import engine.gl.GLRenderer;
import engine.gl.LightingSystem.StageMood;
import java.util.HashMap;
import java.util.Map;

/**
 * Hardware-accelerated BackgroundTransition with automatic dynamic lighting mood syncing.
 */
public class BackgroundTransition {

    protected boolean enabled = true;

    protected final Map<String, Background> backgrounds = new HashMap<>();
    protected Background currentBackground;
    protected Background transitionBackground;

    protected double transitionSpeed;
    protected double transitionProgress = 1.0;
    protected boolean transitionStarted;
    protected long transitionStartTime;

    public BackgroundTransition() {
    }

    public void reset() {
        backgrounds.clear();
        currentBackground = null;
        transitionBackground = null;
        transitionSpeed = 0.02;
        transitionProgress = 2.0;
        transitionStarted = false;
        transitionStartTime = 0;
    }

    public boolean isFinished() {
        return transitionProgress >= 2.0;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public void addBackground(String transitionId, Background background) {
        backgrounds.put(transitionId, background);
        if (currentBackground == null) {
            currentBackground = background;
        }
    }

    public void startTransition(String transitionId, double transitionSpeed, long delayTime) {
        transitionBackground = backgrounds.get(transitionId);
        transitionProgress = 0.0;
        this.transitionSpeed = transitionSpeed;
        transitionStartTime = Util.getTime() + delayTime;
        transitionStarted = false;

        // Sync dynamic OpenGL lighting mood with stage background atmosphere
        GLRenderer gl = GLRenderer.get();
        if (gl != null && transitionId != null) {
            switch (transitionId) {
                case "fog" -> gl.getLighting().setMood(StageMood.FOG, false);
                case "red", "sky_eagle_red" -> gl.getLighting().setMood(StageMood.RED_SUNSET, false);
                case "night", "sky_eagle_night" -> gl.getLighting().setMood(StageMood.NIGHT_CAMPFIRE, false);
                case "sky_eagle" -> gl.getLighting().setMood(StageMood.EAGLE_SKY, false);
                case "default" -> gl.getLighting().setMood(StageMood.DEFAULT, false);
                default -> { }
            }
        }
    }

    public void startVelocityTransition(String backgroundId,
                                        double targetVx, double targetVy, double transitionSpeed) {
        Background bg = backgrounds.get(backgroundId);
        if (bg != null) {
            bg.startVelocityTransition(targetVx, targetVy, transitionSpeed);
        }
    }

    public void update() {
        if (!enabled) return;
        backgrounds.values().forEach(Background::update);
        if (transitionProgress < 2.0 && !transitionStarted) {
            if (Util.getTime() >= transitionStartTime) {
                transitionStarted = true;
            }
        } else if (transitionProgress < 2.0 && transitionStarted) {
            transitionProgress += transitionSpeed;
            if (transitionProgress >= 2.0) {
                transitionProgress = 2.0;
                currentBackground = transitionBackground;
                transitionBackground = null;
            }
        }
    }

    public void draw(GLRenderer g, double cameraX, double cameraY) {
        if (!enabled) return;
        float prevAlpha = g.getAlpha();
        if (transitionProgress < 1.0) {
            if (currentBackground != null) {
                g.setAlpha(1.0f);
                currentBackground.draw(g, cameraX, cameraY);
            }
            if (transitionBackground != null) {
                g.setAlpha((float) transitionProgress);
                transitionBackground.draw(g, cameraX, cameraY);
            }
        } else if (transitionProgress < 2.0) {
            if (currentBackground != null) {
                g.setAlpha((float) (2.0 - transitionProgress));
                currentBackground.draw(g, cameraX, cameraY);
            }
            if (transitionBackground != null) {
                g.setAlpha(1.0f);
                transitionBackground.draw(g, cameraX, cameraY);
            }
        } else if (transitionProgress >= 2.0 && currentBackground != null) {
            g.setAlpha(1.0f);
            currentBackground.draw(g, cameraX, cameraY);
        }
        g.setAlpha(prevAlpha);
    }
}
