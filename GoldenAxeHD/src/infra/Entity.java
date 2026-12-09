package infra;

import engine.gl.GLRenderer;
import scene.Stage;

/**
 * Entity class.
 */
public class Entity {

    protected final Stage stage;
    protected String id;
    protected boolean started;
    protected boolean destroyed;
    protected boolean visible = true;

    public Entity(Stage stage, String id) {
        this.stage = stage;
        this.id = id;
    }

    public String getId() {
        return id;
    }

    public boolean isStarted() {
        return started;
    }

    public void setStarted(boolean started) {
        this.started = started;
    }

    public boolean isDestroyed() {
        return destroyed;
    }

    public void destroy() {
        destroyed = true;
        onDestroy();
    }

    public void setDestroyed(boolean destroyed) {
        this.destroyed = destroyed;
    }

    public void onDestroy() {
    }

    public boolean isVisible() {
        return visible;
    }

    public void setVisible(boolean visible) {
        this.visible = visible;
    }

    public void start() {
    }

    public void fixedUpdate() {
    }

    public void drawShadow(GLRenderer g, int cameraX, int cameraY, double shear) {
    }

    public void draw(GLRenderer g, int cameraX, int cameraY) {
    }
}
