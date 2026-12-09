package infra;

import engine.gl.GLRenderer;
import engine.gl.GLTexture;
import static infra.Direction.*;
import static infra.Settings.*;
import java.awt.image.BufferedImage;

/**
 * Hardware-accelerated OpenGL Sprite backed by shared GPU texture regions.
 */
public class Sprite {

    private final String id;
    private final BufferedImage image;
    private final BufferedImage parentSheet;
    private final int subX, subY, subW, subH;
    private final int centerX;
    private final int centerY;
    private final Direction originalDirection;
    private final boolean useAdditiveblend;
    private final String hash;

    private GLTexture glTexture;

    public Sprite(String id, BufferedImage image, int cx, int cy,
                  Direction originalDirection, boolean useAdditiveblend, String hash) {
        this(id, image, null, 0, 0, image.getWidth(), image.getHeight(),
                cx, cy, originalDirection, useAdditiveblend, hash);
    }

    public Sprite(String id, BufferedImage image, BufferedImage parentSheet,
                  int subX, int subY, int subW, int subH,
                  int cx, int cy, Direction originalDirection,
                  boolean useAdditiveblend, String hash) {
        this.id = id;
        this.image = image;
        this.parentSheet = parentSheet;
        this.subX = subX;
        this.subY = subY;
        this.subW = subW;
        this.subH = subH;
        this.centerX = cx;
        this.centerY = cy;
        this.originalDirection = originalDirection;
        this.useAdditiveblend = useAdditiveblend;
        this.hash = hash;
    }

    public static String createHash(String id, String spriteSheetId,
                                    int x1, int y1, int w1, int h1,
                                    int cx, int cy, Direction originalDirection,
                                    boolean useAdditiveblend) {
        return id + "_" + spriteSheetId + "_" + x1 + "_" + y1 + "_"
                + w1 + "_" + h1 + "_" + cx + "_" + cy + "_" + originalDirection
                + "_" + useAdditiveblend;
    }

    public GLTexture getGLTexture(GLRenderer g) {
        if (glTexture == null) {
            if (parentSheet != null) {
                GLTexture sheetTex = g.getTextures().getOrUpload(parentSheet);
                glTexture = sheetTex.subRegion(subX, subY, subW, subH);
            } else {
                glTexture = g.getTextures().getOrUpload(image);
            }
        }
        return glTexture;
    }

    public void invalidateGLTexture() {
        glTexture = null;
    }

    public String getId() {
        return id;
    }

    public BufferedImage getImage() {
        return image;
    }

    public int getCenterX() {
        return centerX;
    }

    public int getCenterY() {
        return centerY;
    }

    public Direction getOriginalDirection() {
        return originalDirection;
    }

    public boolean isUseAdditiveblend() {
        return useAdditiveblend;
    }

    public String getHash() {
        return hash;
    }

    public void draw(GLRenderer g, double wx, double wy, double wz,
                     int cameraX, int cameraY, Direction direction,
                     double scaleX, double scaleY, double angle) {

        Direction drawDir = (direction != originalDirection) ? LEFT : RIGHT;
        GLTexture tex = getGLTexture(g);

        g.setAdditive(useAdditiveblend);
        g.setIsSprite(true);
        g.setNormalStrength(1.55f);
        g.setEmissive(useAdditiveblend ? 0.65f : 0.12f);

        g.drawTransformedSprite(tex,
                wx - cameraX,
                wy + wz - cameraY,
                centerX, centerY,
                drawDir.getDx() * scaleX, scaleY, angle);

        if (useAdditiveblend) {
            g.setAdditive(false);
        }

        if (SHOW_DEBUG_SPRITE_BOUNDING_BOX) {
            int spriteHeight = image.getHeight();
            int spriteWidth = drawDir.getDx() * image.getWidth();
            int spriteY = (int) (wy + wz - centerY - cameraY);
            int spriteX = (int) (wx - drawDir.getDx() * centerX - cameraX);
            spriteX += spriteWidth < 0 ? spriteWidth : 0;
            g.drawRectOutline(spriteX, spriteY, image.getWidth(), spriteHeight,
                    DEBUG_SPRITE_BOUNDING_BOX_COLOR);
        }

        if (SHOW_DEBUG_SPRITE_CENTER) {
            int px = (int) (wx - cameraX);
            int py = (int) (wy + wz - cameraY);
            g.drawFilledRect(px - 1, py, 3, 1, DEBUG_SPRITE_CENTER_COLOR);
            g.drawFilledRect(px, py - 1, 1, 3, DEBUG_SPRITE_CENTER_COLOR);
        }
    }

    @Override
    public String toString() {
        return "Sprite{" + "id=" + id
                + ", centerX=" + centerX + ", centerY=" + centerY
                + ", originalDirection=" + originalDirection + '}';
    }
}
