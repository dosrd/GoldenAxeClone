package infra;

import engine.gl.GLRenderer;
import static infra.TextRenderer.*;
import java.awt.Color;

/**
 * Crisp HD OpenGL Dialog box and typewriter text renderer.
 */
public class Dialog {

    private static boolean visible;

    private static int width;
    private static int height;
    private static int startCol;
    private static int startRow;
    private static boolean baloonVisible;

    private static String text = "";
    private static double textIndex;
    private static int lastTextIndex;
    private static double textSpeed;

    private static final Color BALOON_COLOR = new Color(36, 9, 14, 224);
    private static final Color BALOON_BORDER_COLOR = new Color(224, 214, 186, 255);
    private static final Color BALOON_INNER_BORDER = new Color(140, 96, 52, 230);
    private static final Color BALOON_DROP_SHADOW = new Color(0, 0, 0, 140);

    private static Color color;
    private static Color colorShadow;

    public static void updateAnimator(double frameIndex, double startFrame, double endFrame) {
        if (!visible) return;
        double textIndexTmp = (text.length() - 1)
                * (frameIndex - startFrame) / (endFrame - startFrame);
        updateInternal(textIndexTmp);
    }

    public static void update() {
        if (!visible) return;
        updateInternal(textIndex + textSpeed);
    }

    private static void updateInternal(double textIndexTmp) {
        textIndex = textIndexTmp;
        if ((int) textIndex > text.length() - 1) {
            textIndex = text.length() - 1;
        }
        if ((int) textIndex > lastTextIndex) {
            lastTextIndex = (int) textIndex;
        }
    }

    public static void draw(GLRenderer g) {
        if (!visible || text == null) return;

        g.setLit(false);
        g.setAdditive(false);
        g.setFlash(1f, 1f, 1f, 0f);

        if (baloonVisible) {
            float bx = (startCol - 1) * 9 - 5;
            float by = (startRow + 1) * 9 - 3;
            float bw = width * 9 + 6;
            float bh = height * 9 + 9;
            g.drawFilledRect(bx + 2, by + 2, bw, bh, BALOON_DROP_SHADOW);
            g.drawFilledRect(bx, by, bw, bh, BALOON_BORDER_COLOR);
            g.drawFilledRect(bx + 1, by + 1, bw - 2, bh - 2, BALOON_INNER_BORDER);
            g.drawFilledRect(bx + 2, by + 2, bw - 4, bh - 4, BALOON_COLOR);
        }

        int curCol = startCol;
        int curRow = startRow;
        int maxChar = Math.min(text.length() - 1, Math.max(lastTextIndex, (int) textIndex));
        StringBuilder lineBuf = new StringBuilder();
        int lineStartCol = curCol;

        for (int i = 0; i <= maxChar; i++) {
            char c = text.charAt(i);
            if (c == '|') {
                if (lineBuf.length() > 0) {
                    TextRenderer.draw(g, lineBuf.toString(), lineStartCol, curRow, color, colorShadow);
                    lineBuf.setLength(0);
                }
                curCol = startCol;
                lineStartCol = startCol;
                curRow++;
            } else {
                lineBuf.append(c);
                curCol++;
            }
        }
        if (lineBuf.length() > 0) {
            TextRenderer.draw(g, lineBuf.toString(), lineStartCol, curRow, color, colorShadow);
        }
    }

    public static void show(int startCol, int startRow, int width, int height,
                            String text, boolean baloonVisible) {
        show(startCol, startRow, width, height, text, baloonVisible,
                DEFAULT_FONT_COLOR, DEFAULT_FONT_SHADOW_COLOR);
    }

    public static void show(int startCol, int startRow, int width, int height,
                            String text, boolean baloonVisible,
                            Color color, Color colorShadow) {
        Dialog.width = width;
        Dialog.height = height;
        Dialog.baloonVisible = baloonVisible;
        Dialog.startCol = startCol;
        Dialog.startRow = startRow;
        Dialog.text = text != null ? text : "";
        textSpeed = 0.2;
        textIndex = 0.0;
        lastTextIndex = -1;
        Dialog.color = color;
        Dialog.colorShadow = colorShadow;
        visible = true;
    }

    public static int getLastTextIndex() {
        return lastTextIndex;
    }

    public static boolean isVisible() {
        return visible;
    }

    public static void hide() {
        visible = false;
    }

    public static void showAll() {
        textIndex = Math.max(0, text.length() - 1);
        lastTextIndex = (int) textIndex;
    }

    public static boolean isFinished() {
        return (int) textIndex >= text.length() - 1;
    }
}
