package infra;

import engine.gl.GLRenderer;

/**
 * Hardware-accelerated MagicBackgroundTransition dimming the scene during magic spells.
 */
public class MagicBackgroundTransition extends BackgroundTransition {

    private static final float MAX_ALPHA = (255 - 96) / 255f;

    private final Background magicBackground;

    public MagicBackgroundTransition() {
        super();
        magicBackground = new Background(
                "magic_layer", 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, true);
    }

    @Override
    public void reset() {
        super.reset();
        backgrounds.put("magic", magicBackground);
    }

    @Override
    public void draw(GLRenderer g, double cameraX, double cameraY) {
        if (!enabled) return;
        float prevAlpha = g.getAlpha();
        g.setLit(false);
        if (transitionProgress < 1.0) {
            if (currentBackground != null) {
                g.setAlpha(MAX_ALPHA);
                currentBackground.draw(g, cameraX, cameraY);
            }
            if (transitionBackground != null) {
                g.setAlpha((float) (transitionProgress * MAX_ALPHA));
                transitionBackground.draw(g, cameraX, cameraY);
            }
        } else if (transitionProgress < 2.0) {
            if (currentBackground != null) {
                g.setAlpha((float) ((2.0 - transitionProgress) * MAX_ALPHA));
                currentBackground.draw(g, cameraX, cameraY);
            }
            if (transitionBackground != null) {
                g.setAlpha(MAX_ALPHA);
                transitionBackground.draw(g, cameraX, cameraY);
            }
        } else if (transitionProgress >= 2.0 && currentBackground != null) {
            g.setAlpha(MAX_ALPHA);
            currentBackground.draw(g, cameraX, cameraY);
        }
        g.setLit(true);
        g.setAlpha(prevAlpha);
    }
}
