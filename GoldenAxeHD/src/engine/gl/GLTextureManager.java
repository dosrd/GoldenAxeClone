package engine.gl;

import java.awt.image.BufferedImage;
import java.nio.ByteBuffer;
import java.util.IdentityHashMap;
import java.util.Map;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;

/**
 * Manages GPU texture uploads from BufferedImages, shared sprite-sheet regions,
 * dynamic offscreen re-uploads, and the GPU terrain collision heightmap texture.
 */
public class GLTextureManager {

    private final Map<BufferedImage, GLTexture> cache = new IdentityHashMap<>();
    private final Map<BufferedImage, Boolean> dynamicImages = new IdentityHashMap<>();
    private GLTexture whiteTexture;
    private GLTexture terrainTexture;

    public void init() {
        ByteBuffer buf = BufferUtils.createByteBuffer(4);
        buf.put((byte) 255).put((byte) 255).put((byte) 255).put((byte) 255).flip();
        int id = GL11.glGenTextures();
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, id);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MIN_FILTER, GL11.GL_NEAREST);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MAG_FILTER, GL11.GL_NEAREST);
        GL11.glTexImage2D(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA8, 1, 1, 0,
                GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, buf);
        whiteTexture = new GLTexture(id, 1, 1);
    }

    public GLTexture getWhiteTexture() {
        return whiteTexture;
    }

    public GLTexture getTerrainTexture() {
        return terrainTexture;
    }

    /**
     * Uploads a stage's bit-packed terrain collision mask to the GPU with GL_NEAREST
     * so shadow shaders can decode exact 16-bit heights and flag bits per fragment.
     */
    public void uploadTerrainMask(BufferedImage mask) {
        if (terrainTexture != null) {
            terrainTexture.dispose();
            terrainTexture = null;
        }
        if (mask == null) return;
        terrainTexture = uploadImage(mask, false);
    }

    public GLTexture getOrUpload(BufferedImage img) {
        if (img == null) return whiteTexture;
        GLTexture tex = cache.get(img);
        if (tex == null) {
            tex = uploadImage(img, false);
            cache.put(img, tex);
        }
        return tex;
    }

    /**
     * Uploads or updates a dynamic BufferedImage (used by Dialog, OldMap pen,
     * Ranking table, and Intro offscreens).
     */
    public GLTexture getOrUpdateDynamic(BufferedImage img, boolean dirty) {
        if (img == null) return whiteTexture;
        GLTexture tex = cache.get(img);
        if (tex == null) {
            tex = uploadImage(img, false);
            cache.put(img, tex);
            dynamicImages.put(img, Boolean.TRUE);
        } else if (dirty) {
            updateTextureData(tex, img);
        }
        return tex;
    }

    public void updateTextureData(GLTexture tex, BufferedImage img) {
        ByteBuffer buf = toRgbaBuffer(img);
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, tex.id);
        GL11.glTexSubImage2D(GL11.GL_TEXTURE_2D, 0, 0, 0,
                img.getWidth(), img.getHeight(),
                GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, buf);
    }

    public GLTexture uploadImage(BufferedImage img, boolean linear) {
        int w = img.getWidth();
        int h = img.getHeight();
        ByteBuffer buf = toRgbaBuffer(img);

        int id = GL11.glGenTextures();
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, id);
        int filter = linear ? GL11.GL_LINEAR : GL11.GL_NEAREST;
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MIN_FILTER, filter);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MAG_FILTER, filter);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_S, GL12.GL_CLAMP_TO_EDGE);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_T, GL12.GL_CLAMP_TO_EDGE);

        GL11.glPixelStorei(GL11.GL_UNPACK_ALIGNMENT, 1);
        GL11.glTexImage2D(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA8, w, h, 0,
                GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, buf);

        return new GLTexture(id, w, h);
    }

    private static ByteBuffer toRgbaBuffer(BufferedImage img) {
        int w = img.getWidth();
        int h = img.getHeight();
        int[] pixels = new int[w * h];
        img.getRGB(0, 0, w, h, pixels, 0, w);
        ByteBuffer buf = BufferUtils.createByteBuffer(w * h * 4);
        for (int p : pixels) {
            buf.put((byte) ((p >> 16) & 0xFF)); // R
            buf.put((byte) ((p >> 8) & 0xFF));  // G
            buf.put((byte) (p & 0xFF));         // B
            buf.put((byte) ((p >> 24) & 0xFF)); // A
        }
        buf.flip();
        return buf;
    }

    public void dispose() {
        for (GLTexture tex : cache.values()) {
            tex.dispose();
        }
        cache.clear();
        dynamicImages.clear();
        if (whiteTexture != null) whiteTexture.dispose();
        if (terrainTexture != null) terrainTexture.dispose();
    }
}
