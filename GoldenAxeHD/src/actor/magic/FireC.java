package actor.magic;

import infra.Actor;
import infra.Animator;
import infra.Collider;
import infra.Magic;
import infra.Resource;
import engine.gl.GLRenderer;
import scene.Stage;

/**
 * FireC (magic) class.
 * 
 * @author Leonardo Ono (ono.leo80@gmail.com)
 */
public class FireC extends Magic {

    private final Animator animator;
    
    public FireC(Stage stage, Actor owner) {
        super(stage, "magic_fire_c", owner);
        
        animator = Resource.getAnimators("magic_fire_c").get("magic_fire_c");
    }
    
    @Override
    public void create() {
        consumedPotions = 6;
        collider = new Collider(0, 0, 1, 1, 30, 3);        
    }

    @Override
    public boolean isFinished() {
        return animator.isFinished();
    }

    
    @Override
    public void fixedUpdate() {
        super.fixedUpdate();
        animator.fixedUpdate();
        wz = 9999;
    }

    @Override
    public void draw(GLRenderer g, int cameraX, int cameraY) {
        g.getLighting().addFrameLight(138f, 100f, 240f, 1.9f, 0.72f, 0.18f, 1.8f, true);
        animator.draw(g, 0, 0);
    }
    
    @Override
    public void use() {
        animator.play();
        destroyed = false;
        stage.addActor(this);
    }

}
