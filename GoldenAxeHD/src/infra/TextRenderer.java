package infra;

import engine.gl.GLRenderer;
import java.awt.Color;

/**
 * Crisp HD GPU TextRenderer backed by the 4x rasterized golden_axe.ttf font atlas.
 */
public class TextRenderer {

    public static final Color DEFAULT_FONT_COLOR = Util.getColor("0xceefef");
    public static final Color DEFAULT_FONT_SHADOW_COLOR = Util.getColor("0x8c0000");

    public static void draw(GLRenderer g, String text, int col, int row) {
        draw(g, text, col, row, DEFAULT_FONT_COLOR, DEFAULT_FONT_SHADOW_COLOR);
    }

    public static void draw(GLRenderer g, String text, int col, int row, Color color) {
        g.drawText(text, col * 8f, (row + 1) * 10f, color, 1.0f);
    }

    public static void draw(GLRenderer g, String text, int col, int row,
                            Color color, Color colorShadow) {
        if (colorShadow != null) {
            g.drawText(text, col * 8f + 0.8f, (row + 1) * 10f + 0.8f, colorShadow, 1.0f);
        }
        g.drawText(text, col * 8f, (row + 1) * 10f, color, 1.0f);
    }
}
