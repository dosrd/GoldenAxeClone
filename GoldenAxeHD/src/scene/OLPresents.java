package scene;

import infra.Animator;
import infra.Audio;
import infra.Dialog;
import infra.State;
import infra.GoldenAxeGame;
import infra.Resource;
import infra.SceneManager;
import engine.gl.GLRenderer;

/**
 * OLPresents class.
 * 
 * @author Leonardo Ono (ono.leo80@gmail.com)
 */
public class OLPresents extends State<GoldenAxeGame, SceneManager> {

    private Animator animator;
    
    public OLPresents(SceneManager manager, GoldenAxeGame game) {
        super(manager, "ol_presents", game);
    }
    
    private void reset() {
        animator = null;
        Dialog.hide();
    }
    
    @Override
    public void onEnter() {
        reset();
        animator = Resource.getAnimators("ol_presents").get("ol_presents");
        animator.play();
        Audio.stopMusic();
    }

    @Override
    public void onExit() {
        reset();
        System.gc();
    }
    
    @Override
    public void fixedUpdate() {
        animator.fixedUpdate();
        if (!manager.isTransiting() && animator.isFinished()) {
            manager.switchTo("disclaimer");
        }
    }

    @Override
    public void draw(GLRenderer g) {
        g.setLit(false);
        animator.draw(g, 0, 0);
    }

}
