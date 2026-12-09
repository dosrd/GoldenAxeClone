package engine.rig;

import engine.gl.GLRenderer;
import engine.gl.GLTexture;
import java.awt.image.BufferedImage;
import java.io.InputStream;
import javax.imageio.ImageIO;

/**
 * Single high-resolution textured body part belonging to a 2D skeletal CharacterRig.
 */
public class RigPart {

    public final String name;
    public final BufferedImage image;
    public final float width;   // target draw width in virtual game units
    public final float height;  // target draw height in virtual game units
    public final float pivotX;  // normalized pivot X (0..1)
    public final float pivotY;  // normalized pivot Y (0..1)
    private GLTexture glTexture;

    public RigPart(String name, String resourcePath, float targetHeight,
                   float pivotX, float pivotY) {
        this(name, resourcePath, targetHeight, 1.0f, pivotX, pivotY);
    }

    public RigPart(String name, String resourcePath, float targetHeight,
                   float widthScale, float pivotX, float pivotY) {
        this.name = name;
        this.image = loadPng(resourcePath);
        this.pivotX = pivotX;
        this.pivotY = pivotY;
        if (image != null) {
            float aspect = image.getWidth() / (float) Math.max(1, image.getHeight());
            this.height = targetHeight;
            this.width = targetHeight * aspect * widthScale;
        } else {
            this.width = targetHeight * widthScale;
            this.height = targetHeight;
        }
    }

    private static BufferedImage loadPng(String resourcePath) {
        try (InputStream is = RigPart.class.getResourceAsStream(resourcePath)) {
            if (is == null) return null;
            return ImageIO.read(is);
        } catch (Exception ex) {
            return null;
        }
    }

    public boolean isLoaded() {
        return image != null;
    }

    public GLTexture getTexture(GLRenderer g) {
        if (glTexture == null && image != null) {
            glTexture = g.getTextures().uploadImage(image, true); // smooth linear HD sampling
        }
        return glTexture;
    }
}
