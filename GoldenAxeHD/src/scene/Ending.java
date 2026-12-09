package scene;

import infra.Animator;
import infra.Audio;
import infra.Dialog;
import infra.State;
import infra.GoldenAxeGame;
import infra.Input;
import infra.Offscreen;
import infra.Resource;
import infra.SceneManager;
import static infra.Settings.*;
import infra.Terrain;
import infra.Util;
import engine.gl.GLRenderer;
import engine.gl.LightingSystem.StageMood;

/**
 * Ending class.
 * 
 * @author Leonardo Ono (ono.leo80@gmail.com)
 */
public class Ending extends State<GoldenAxeGame, SceneManager> {

    private Offscreen collisionMask;
    private Offscreen shadowLayer;
    private Animator animator;
    
    public Ending(SceneManager manager, GoldenAxeGame game) {
        super(manager, "ending", game);
    }
    
    private void reset() {
        collisionMask = null;
        shadowLayer = null;
        animator = null;
        Terrain.reset();
        Dialog.hide();
    }
    
    @Override
    public void onEnter() {
        reset();
        collisionMask = new Offscreen(CANVAS_WIDTH, CANVAS_HEIGHT);
        collisionMask.getG2d().setColor(Util.getColor("0x998000"));
        collisionMask.getG2d().fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        shadowLayer = new Offscreen(CANVAS_WIDTH, CANVAS_HEIGHT);
        Terrain.setCollisionMask(collisionMask.getImage());
        animator = Resource.getAnimators("ending").get("ending");
        animator.play();
        Audio.playMusic("ending");
    }

    @Override
    public void onExit() {
        reset();
        System.gc();
    }
    
    @Override
    public void fixedUpdate() {
        animator.fixedUpdate();
        
        if ((Input.isKeyJustPressed(KEY_START_1) 
            || Input.isKeyJustPressed(KEY_START_2)
                || Input.isKeyJustPressed(KEY_CANCEL))
                    && !manager.isTransiting() && animator.isFinished()) {

            Audio.stopMusic();
            manager.switchTo("ranking");
        }
    }

    @Override
    public void draw(GLRenderer g) {
        g.getLighting().setMood(StageMood.DEFAULT, false);
        g.setLit(true);
        animator.drawShadow(g, 0, 0, 0.75);
        animator.draw(g, 0, 0);
    }

}
