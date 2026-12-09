package engine.gl;

import java.awt.Color;
import java.awt.Font;
import java.awt.FontMetrics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;

/**
 * High-resolution GPU bitmap font atlas rasterized from golden_axe.ttf at 4x scale
 * so all in-game story text, HUD, menus, and dialogs render razor-sharp on OpenGL.
 */
public class GLFontAtlas {

    private static final int FIRST_CHAR = 32;
    private static final int LAST_CHAR = 126;
    private static final int COLS = 16;
    private static final int ROWS = 6;
    private static final int SCALE = 4; // 4x crisp HD glyph resolution

    private GLTexture atlasTexture;
    private int cellW;
    private int cellH;
    private int ascent;
    private final int[] charWidths = new int[LAST_CHAR - FIRST_CHAR + 1];

    public void init(Font baseFont, GLTextureManager texMgr) {
        Font hdFont = baseFont.deriveFont(7.0f * SCALE);

        BufferedImage tmp = new BufferedImage(1, 1, BufferedImage.TYPE_INT_ARGB);
        Graphics2D tg = tmp.createGraphics();
        tg.setFont(hdFont);
        FontMetrics fm = tg.getFontMetrics();
        ascent = fm.getAscent();
        cellW = Math.max(32, fm.getMaxAdvance() + 12);
        cellH = Math.max(32, fm.getHeight() + 8);
        tg.dispose();

        int atlasW = cellW * COLS;
        int atlasH = cellH * ROWS;
        BufferedImage atlasImg = new BufferedImage(atlasW, atlasH, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = atlasImg.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,
                RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS,
                RenderingHints.VALUE_FRACTIONALMETRICS_ON);
        g.setFont(hdFont);
        g.setColor(Color.WHITE);

        for (int c = FIRST_CHAR; c <= LAST_CHAR; c++) {
            int idx = c - FIRST_CHAR;
            int col = idx % COLS;
            int row = idx / COLS;
            charWidths[idx] = fm.charWidth((char) c);
            g.drawString(String.valueOf((char) c), col * cellW + 2, row * cellH + ascent + 2);
        }
        g.dispose();

        atlasTexture = texMgr.uploadImage(atlasImg, true);
    }

    public void drawString(GLRenderer renderer, String text, float x, float y,
                           Color color, float scaleMultiplier) {
        if (text == null || text.isEmpty() || atlasTexture == null) return;
        float r = color.getRed() / 255f;
        float g = color.getGreen() / 255f;
        float b = color.getBlue() / 255f;
        float a = color.getAlpha() / 255f;

        float invScale = scaleMultiplier / SCALE;
        float drawW = cellW * invScale;
        float drawH = cellH * invScale;
        float baselineOffset = (ascent + 2) * invScale;

        float cursorX = x - 2f * invScale;
        float drawY = y - baselineOffset;

        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (ch < FIRST_CHAR || ch > LAST_CHAR) ch = ' ';
            int idx = ch - FIRST_CHAR;
            int col = idx % COLS;
            int row = idx / COLS;

            float u0 = (col * cellW) / (float) atlasTexture.width;
            float v0 = (row * cellH) / (float) atlasTexture.height;
            float u1 = ((col + 1) * cellW) / (float) atlasTexture.width;
            float v1 = ((row + 1) * cellH) / (float) atlasTexture.height;

            renderer.drawTexturedQuadRaw(atlasTexture,
                    cursorX, drawY, drawW, drawH,
                    u0, v0, u1, v1,
                    r, g, b, a);

            cursorX += charWidths[idx] * invScale;
        }
    }

    public void dispose() {
        if (atlasTexture != null) atlasTexture.dispose();
    }
}
