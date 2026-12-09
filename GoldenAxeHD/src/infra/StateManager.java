package infra;

import engine.gl.GLRenderer;
import java.util.HashMap;
import java.util.Map;

/**
 * StateManager class.
 */
public class StateManager<T, S> {

    protected final Map<String, State<T, S>> states = new HashMap<>();
    protected State<T, S> currentState;
    protected State<T, S> nextState;

    public StateManager() {
    }

    public State<T, S> getCurrentState() {
        return currentState;
    }

    @SuppressWarnings("unchecked")
    public void addState(State state) {
        states.put(state.getName(), state);
    }

    public void removeState(String stateName) {
        states.remove(stateName);
    }

    public State getState(String stateId) {
        return states.get(stateId);
    }

    public void startAll() {
        states.keySet().forEach(key -> states.get(key).start());
    }

    public boolean isStateAvailable(String stateName) {
        return states.containsKey(stateName);
    }

    public State<T, S> switchTo(String stateName) {
        if (currentState == null) {
            currentState = states.get(stateName);
            currentState.onEnter();
            return currentState;
        } else {
            nextState = states.get(stateName);
            return nextState;
        }
    }

    public void fixedUpdate() {
        if (nextState != null) {
            if (currentState != null) {
                currentState.onExit();
            }
            currentState = nextState;
            nextState = null;
            currentState.onEnter();
        }
        if (currentState != null) {
            currentState.fixedUpdate();
        }
    }

    public void draw(GLRenderer g) {
        if (currentState != null) {
            currentState.draw(g);
        }
    }

    public void draw(GLRenderer g, double wx, double wy, double wz,
                     int cameraX, int cameraY, Direction direction, boolean blink,
                     double scaleX, double scaleY, double angle) {

        if (currentState != null) {
            currentState.draw(g, wx, wy, wz, cameraX, cameraY,
                    direction, blink, scaleX, scaleY, angle);
        }
    }
}
