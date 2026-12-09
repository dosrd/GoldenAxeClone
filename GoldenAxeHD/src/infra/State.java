package infra;

import engine.gl.GLRenderer;

/**
 * State class.
 */
public abstract class State<T, S> {

    protected final S manager;
    protected final String name;
    protected final T owner;

    public State(S manager, String name, T owner) {
        this.manager = manager;
        this.name = name;
        this.owner = owner;
    }

    public void start() {
    }

    public S getManager() {
        return manager;
    }

    public String getName() {
        return name;
    }

    public T getOwner() {
        return owner;
    }

    public void onEnter() {
    }

    public void onExit() {
    }

    public void update(long delta) {
    }

    public void fixedUpdate() {
    }

    public void draw(GLRenderer g) {
    }

    public void draw(GLRenderer g, double wx, double wy, double wz,
                     int cameraX, int cameraY, Direction direction, boolean blink,
                     double scaleX, double scaleY, double angle) {
    }
}
