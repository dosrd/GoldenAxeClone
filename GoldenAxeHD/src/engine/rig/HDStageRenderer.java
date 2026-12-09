package engine.rig;

import actor.Player;
import engine.gl.GLRenderer;
import engine.gl.GLTexture;
import static infra.Settings.CANVAS_HEIGHT;
import static infra.Settings.CANVAS_WIDTH;
import static infra.Settings.MAX_ENERGY;
import infra.TextRenderer;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.InputStream;
import javax.imageio.ImageIO;

/**
 * High-Resolution Painted Stage 1 Parallax Renderer & Modern HD HUD.
 */
public class HDStageRenderer {

    private static final HDStageRenderer INSTANCE = new HDStageRenderer();

    public static HDStageRenderer get() {
        return INSTANCE;
    }

    private BufferedImage skyImg;
    private BufferedImage groundImg;
    private BufferedImage axPortraitImg;

    private GLTexture skyTex;
    private GLTexture groundTex;
    private GLTexture axPortraitTex;
    private boolean initialized = false;

    private void ensureLoaded(GLRenderer g) {
        if (initialized) return;
        initialized = true;
        skyImg = loadPng("/hd/stage1_sky.png");
        groundImg = loadPng("/hd/stage1_ground.png");
        axPortraitImg = loadPng("/hd/ax_portrait.png");
        if (skyImg != null) skyTex = g.getTextures().uploadImage(skyImg, true);
        if (groundImg != null) groundTex = g.getTextures().uploadImage(groundImg, true);
        if (axPortraitImg != null) axPortraitTex = g.getTextures().uploadImage(axPortraitImg, true);
    }

    private static BufferedImage loadPng(String path) {
        try (InputStream is = HDStageRenderer.class.getResourceAsStream(path)) {
            if (is == null) return null;
            return ImageIO.read(is);
        } catch (Exception ex) {
            return null;
        }
    }

    /**
     * Active on Stage 1 (and Demo Stage 100) whenever not in Classic Retro mode (F5).
     */
    public boolean isHDStageActive(int stageNum, GLRenderer g) {
        if (g == null || g.qualityMode == 2) return false;
        if (stageNum != 1 && stageNum != 100) return false;
        ensureLoaded(g);
        return skyTex != null && groundTex != null;
    }

    public void drawStage1Background(GLRenderer g, int cameraX, int cameraY) {
        ensureLoaded(g);
        g.setLit(true);
        g.setAdditive(false);
        g.setEmissive(0.06f);
        g.setNormalStrength(0.85f);

        // Layer 0: Misty distant forest, craggy mountains & golden god-rays (0.35x parallax)
        float skyTileW = 355f;
        float skyY = -(cameraY - 129) * 0.18f - 10f;
        g.drawSeamlessHDLayer(skyTex, cameraX * 0.35f, skyY, 165f, skyTileW);

        // Layer 1: Painted ancient ruins, gnarled roots & cobblestone forest road (1.0x scroll)
        // Aligned to match Stage 1's exact walkable terrain vertical corridor!
        g.setNormalStrength(1.25f);
        float groundTileW = 368f;
        float groundY = -(cameraY - 129) * 0.65f + 16f;
        g.drawSeamlessHDLayer(groundTex, cameraX, groundY, 200f, groundTileW);
    }

    /**
     * Sleek modern HD HUD with Ax Battler's high-res painted portrait, glowing metallic
     * health bar, lives counter, and radiant arcane potion slots.
     */
    public void drawModernPlayer1Hud(GLRenderer g, Player p1) {
        ensureLoaded(g);
        if (p1 == null || axPortraitTex == null) return;

        g.setLit(false);
        g.setAdditive(false);
        g.setFlash(1f, 1f, 1f, 0f);

        // --- Bottom-Left Hero Portrait & Beveled Health Bar ---
        float px = 7f;
        float py = CANVAS_HEIGHT - 34f;
        float pSize = 27f;

        // Portrait drop shadow + double bronze/gold medallion frame
        g.drawFilledRect(px + 1.5f, py + 1.5f, pSize + 2, pSize + 2, new Color(0, 0, 0, 155));
        g.drawFilledRect(px - 1, py - 1, pSize + 2, pSize + 2, new Color(214, 178, 98, 255));
        g.drawFilledRect(px, py, pSize, pSize, new Color(40, 16, 12, 255));
        g.setNativeHD(true);
        g.drawTexture(axPortraitTex, px + 0.5f, py + 0.5f, pSize - 1, pSize - 1);
        g.setNativeHD(false);

        // Hero name & lives
        float barX = px + pSize + 5f;
        float barY = py + 12f;
        float barW = 86f;
        float barH = 8.5f;

        g.drawText("AX BATTLER", barX, py + 8f, new Color(252, 232, 176), 0.72f);
        g.drawText("x" + Math.max(0, p1.getLives()), barX + barW - 14f, py + 8f,
                new Color(255, 255, 255), 0.72f);

        // Health bar frame + smooth glowing fill
        float hpRatio = Math.max(0f, Math.min(1f, p1.getEnergy() / (float) MAX_ENERGY));
        g.drawFilledRect(barX - 1, barY - 1, barW + 2, barH + 2, new Color(20, 14, 12, 220));
        g.drawFilledRect(barX, barY, barW, barH, new Color(58, 14, 18, 230));
        if (hpRatio > 0f) {
            Color fillMain = hpRatio > 0.35f
                    ? new Color(218, 46, 38, 255)
                    : new Color(255, 92, 28, 255);
            Color fillTop = new Color(255, 162, 92, 210);
            g.setEmissive(0.22f);
            g.drawFilledRect(barX, barY, barW * hpRatio, barH, fillMain);
            g.drawFilledRect(barX, barY, barW * hpRatio, barH * 0.35f, fillTop);
            g.setEmissive(0.0f);
        }
        // 5 Classic energy segment notches
        for (int i = 1; i < 5; i++) {
            float nx = barX + (barW * i / 5f);
            g.drawFilledRect(nx, barY, 0.8f, barH, new Color(20, 10, 10, 180));
        }

        // Magic Potion Orbs right below health bar
        int potions = p1.getPotions().size();
        float orbY = barY + barH + 3.5f;
        for (int i = 0; i < 6; i++) {
            float ox = barX + i * 11f;
            g.drawFilledRect(ox, orbY, 8.5f, 4.5f, new Color(18, 22, 34, 210));
            if (i < potions) {
                g.setEmissive(0.75f);
                g.drawFilledRect(ox + 1f, orbY + 0.8f, 6.5f, 2.9f, new Color(72, 185, 255, 255));
                g.setEmissive(0.0f);
            }
        }

        // Crisp top-left stage badge
        TextRenderer.draw(g, "STAGE " + infra.GoldenAxeGame.stage + " HD", 1, 1);
    }
}
