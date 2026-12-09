package engine.gl;

import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;
import org.lwjgl.opengl.GL13;

/**
 * Lightweight GPU Texture handle and UV sub-region descriptor.
 */
public class GLTexture {

    public final int id;
    public final int width;
    public final int height;
    public final float u0, v0, u1, v1;
    public final int regionWidth;
    public final int regionHeight;

    public GLTexture(int id, int width, int height) {
        this(id, width, height, 0f, 0f, 1f, 1f, width, height);
    }

    public GLTexture(int id, int texWidth, int texHeight,
                     float u0, float v0, float u1, float v1,
                     int regionWidth, int regionHeight) {
        this.id = id;
        this.width = texWidth;
        this.height = texHeight;
        this.u0 = u0;
        this.v0 = v0;
        this.u1 = u1;
        this.v1 = v1;
        this.regionWidth = regionWidth;
        this.regionHeight = regionHeight;
    }

    public GLTexture subRegion(int x, int y, int w, int h) {
        float nu0 = x / (float) width;
        float nv0 = y / (float) height;
        float nu1 = (x + w) / (float) width;
        float nv1 = (y + h) / (float) height;
        return new GLTexture(id, width, height, nu0, nv0, nu1, nv1, w, h);
    }

    public void bind(int slot) {
        GL13.glActiveTexture(GL13.GL_TEXTURE0 + slot);
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, id);
    }

    public void setLinear(boolean linear) {
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, id);
        int f = linear ? GL11.GL_LINEAR : GL11.GL_NEAREST;
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MIN_FILTER, f);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MAG_FILTER, f);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_S, GL12.GL_CLAMP_TO_EDGE);
        GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_T, GL12.GL_CLAMP_TO_EDGE);
    }

    public void dispose() {
        GL11.glDeleteTextures(id);
    }
}
