package infra;

import actor.Player;
import actor.Player.PlayerCharacter;
import static actor.Player.PlayerCharacter.*;
import engine.gl.GLRenderer;
import scene.Disclaimer;
import scene.Ending;
import scene.Initializing;
import scene.Intro;
import scene.OLPresents;
import scene.OldMap;
import scene.Ranking;
import scene.SelectPlayer;
import scene.Stage;
import scene.Title;
import scene.WinnersDontUseDrugs;

/**
 * GoldenAxeGame class driving all scenes and storyline state.
 */
public class GoldenAxeGame {

    public static int numberOfPlayers = 1;

    public static PlayerCharacter characterPlayer1;
    public static PlayerCharacter characterPlayer2;

    public static Player player1;
    public static Player player2;

    public static int stage = 0;
    public static String stageId;

    public static int introIndex = 0;
    public static boolean showingDemo = false;
    public static PlayerCharacter demoCharacter = AX;
    public static int demoPotionsCount = 2;
    public static int demoStage = 100;

    public static void reset() {
        numberOfPlayers = 1;
        characterPlayer1 = null;
        characterPlayer2 = null;
        player1 = null;
        player2 = null;
        stage = 0;
        stageId = "";
        introIndex = -1;
        showingDemo = false;
    }

    public static void setNextDemoCharacter() {
        introIndex++;
        if (introIndex > 2) {
            return;
        }
        showingDemo = true;
        demoCharacter = PlayerCharacter.values()[introIndex];
        demoPotionsCount = Util.random(1, demoCharacter.maxPotions);
        demoStage = 100 + introIndex;
    }

    private final SceneManager sceneManager = new SceneManager();

    public void start() {
        Audio.start();

        sceneManager.addState(new Initializing(sceneManager, this));
        sceneManager.addState(new OLPresents(sceneManager, this));
        sceneManager.addState(new Disclaimer(sceneManager, this));
        sceneManager.addState(new WinnersDontUseDrugs(sceneManager, this));
        sceneManager.addState(new Title(sceneManager, this));
        sceneManager.addState(new Intro(sceneManager, this));
        sceneManager.addState(new SelectPlayer(sceneManager, this));
        sceneManager.addState(new Stage(sceneManager, this));
        sceneManager.addState(new OldMap(sceneManager, this));
        sceneManager.addState(new Ending(sceneManager, this));
        sceneManager.addState(new Ranking(sceneManager, this));
        sceneManager.startAll();

        reset();
        numberOfPlayers = 1;
        sceneManager.switchTo("select_player");
    }

    public void goToSelectPlayer() {
        if (sceneManager.isTransiting()) return;
        reset();
        numberOfPlayers = 1;
        sceneManager.switchTo("select_player");
    }

    public void startStage1ForVerification() {
        if (sceneManager.isTransiting()) return;
        reset();
        characterPlayer1 = AX;
        characterPlayer2 = null;
        numberOfPlayers = 1;
        showingDemo = false;
        stage = 0;
        sceneManager.switchTo("stage");
    }

    public void update(long delta) {
        sceneManager.update(delta);
    }

    public void fixedUpdate() {
        Audio.update();
        sceneManager.fixedUpdate();
    }

    public void draw(GLRenderer g) {
        sceneManager.draw(g);
    }
}
