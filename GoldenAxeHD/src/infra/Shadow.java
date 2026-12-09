package infra;

import engine.gl.GLRenderer;
import engine.gl.GLTexture;

/**
 * GPU-projected sheared shadow using the OpenGL terrain-heightmap shadow shader.
 * Replaces the legacy CPU per-pixel shadow rasterizer.
 */
public class Shadow {

    private final Sprite sourceSprite;

    public Shadow(Sprite sprite) {
        this.sourceSprite = sprite;
    }

    public void draw(GLRenderer g, double wx, double wy, double wz,
                     double cameraX, double cameraY, Direction direction,
                     double jumpHeight, double shear) {
        if (sourceSprite == null) return;
        GLTexture tex = sourceSprite.getGLTexture(g);
        boolean flipX = (direction != sourceSprite.getOriginalDirection());
        g.drawGpuShadow(tex, wx, wy, wz, cameraX, cameraY,
                sourceSprite.getCenterX(), sourceSprite.getCenterY(),
                flipX, jumpHeight, shear);
    }
}
