package main;

import engine.gl.GLDisplay;
import infra.GoldenAxeGame;

/**
 * Golden Axe HD — Modern OpenGL 3.3 Core Rebuild.
 *
 * Game entry point. Supports optional `--smoke-test` and `--verify-stage` flags.
 */
public class Main {

    public static void main(String[] args) {
        int smokeFrames = -1;
        boolean verifyStage = false;
        String screenshotPath = null;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--smoke-test" -> smokeFrames = 45;
                case "--verify-stage" -> {
                    verifyStage = true;
                    smokeFrames = 90;
                }
                case "--screenshot" -> {
                    if (i + 1 < args.length) {
                        screenshotPath = args[++i];
                    }
                }
                default -> { }
            }
        }
        GoldenAxeGame game = new GoldenAxeGame();
        GLDisplay display = new GLDisplay(game, smokeFrames);
        if (verifyStage) {
            display.setVerifyStageMode(true, screenshotPath);
        }
        display.run();
        // Ensure Java Sound MIDI background threads terminate cleanly on window close
        System.exit(0);
    }
}
