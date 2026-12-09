package actor.magic;

import infra.Actor;
import infra.Animator;
import infra.Collider;
import infra.Magic;
import infra.Resource;
import engine.gl.GLRenderer;
import scene.Stage;

/**
 * FireF (magic) class.
 * 
 * @author Leonardo Ono (ono.leo80@gmail.com)
 */
public class FireF extends Magic {

    private final Animator animator;
    
    public FireF(Stage stage, Actor owner) {
        super(stage, "magic_fire_f", owner);
        
        animator = Resource.getAnimators("magic_fire_f").get("magic_fire_f");
    }
    
    @Override
    public void create() {
        consumedPotions = 8;
        collider = new Collider(0, 0, 1, 1, 80, 8);        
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
        g.getLighting().addFrameLight(138f, 100f, 260f, 2.1f, 0.65f, 0.15f, 2.0f, true);
        animator.draw(g, 0, 0);
    }
    
    @Override
    public void use() {
        animator.play();
        destroyed = false;
        stage.addActor(this);
    }

}
