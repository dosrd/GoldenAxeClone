package infra;

import engine.gl.GLRenderer;
import static infra.Settings.*;
import java.awt.Color;
import java.awt.Point;
import java.awt.Rectangle;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Animation class with GPU shader hit-flash and GPU shadow projection.
 */
public class Animation {

    public static class FramePoint extends Point {
        String name;
        Sprite sprite;

        public FramePoint(String name, Sprite sprite, int x, int y) {
            super(x, y);
            this.name = name;
            this.sprite = sprite;
        }

        public String getName() {
            return name;
        }

        public Sprite getSprite() {
            return sprite;
        }

        public void convertPointToCameraSpace(Point convertedPoint,
                                              double wx, double wy, double wz,
                                              double cameraX, double cameraY, Direction direction) {
            double xTmp = this.x;
            if (direction != sprite.getOriginalDirection()) {
                xTmp = -xTmp;
            }
            int cameraSpaceX = (int) (xTmp + wx - cameraX);
            int cameraSpaceY = (int) (this.y + wy + wz - cameraY);
            convertedPoint.setLocation(cameraSpaceX, cameraSpaceY);
        }
    }

    public static class Frame {
        List<Collider> colliders;
        Shadow shadow;
        Sprite sprite;
        boolean createBlink;
        Color blinkColor1;
        Color blinkColor2;
        Map<String, FramePoint> points = new HashMap<>();

        public Frame(Sprite sprite, boolean createShadow,
                     boolean createBlink, Color blinkColor1, Color blinkColor2) {
            this.colliders = new ArrayList<>();
            if (createShadow) {
                this.shadow = new Shadow(sprite);
            }
            this.sprite = sprite;
            this.createBlink = createBlink;
            this.blinkColor1 = blinkColor1 != null ? blinkColor1 : Color.RED;
            this.blinkColor2 = blinkColor2 != null ? blinkColor2 : Color.WHITE;
        }

        public Sprite getSprite(int index) {
            return sprite;
        }

        public Map<String, FramePoint> getPoints() {
            return points;
        }

        public FramePoint getPoint(String pointName) {
            return points.get(pointName);
        }

        public FramePoint getFirstPoint(String startsWith) {
            for (String keyCandidate : points.keySet()) {
                if (keyCandidate.startsWith(startsWith)) {
                    return points.get(keyCandidate);
                }
            }
            return null;
        }

        public static String createHash(Sprite sprite, boolean createShadow,
                                        boolean createBlink, Color blinkColor1, Color blinkColor2) {
            return sprite.getHash() + "_" + createShadow + "_"
                    + createBlink + "_" + blinkColor1 + "_" + blinkColor2;
        }
    }

    private final String name;
    private final List<Frame> frames = new ArrayList<>();
    private final List<Actor> reactedActors = new ArrayList<>();
    private final double blinkStartValue = 9999 * Math.random();
    private final boolean shadowVisible;
    private double speed = 0.1;
    private double currentFrameIndex;
    private boolean looping = false;
    private boolean collisionCheckEnabled = true;
    private double blinkTimeFactor = 0.00000005;
    private boolean finished;
    private final Map<String, String> parameters = new HashMap<>();

    public Animation(String name, boolean shadowVisible) {
        this.name = name;
        this.shadowVisible = shadowVisible;
    }

    public String getName() {
        return name;
    }

    public void addFrame(Sprite sprite, Rectangle characterRectangle,
                         List<Collider> characterColliders,
                         List<FramePoint> characterPoints,
                         boolean createShadow, boolean createBlink,
                         Color blinkColor1, Color blinkColor2) {

        Frame frame = Resource.getFrame(
                sprite, createShadow, createBlink, blinkColor1, blinkColor2);

        for (Collider collider : characterColliders) {
            if (collider.intersects(characterRectangle)) {
                Collider copy = new Collider(collider.x, collider.y,
                        collider.width, collider.height,
                        sprite.getOriginalDirection(),
                        collider.getDamage(), collider.getScore());
                copy.setType(collider.getType());
                copy.setReaction(collider.getReaction());
                copy.x -= characterRectangle.x + sprite.getCenterX();
                copy.y -= characterRectangle.y + sprite.getCenterY();
                frame.colliders.add(copy);
            }
        }

        for (FramePoint point : characterPoints) {
            if (characterRectangle.contains(point)) {
                FramePoint copy = new FramePoint(
                        point.getName(), sprite, point.x, point.y);
                copy.x -= characterRectangle.x + sprite.getCenterX();
                copy.y -= characterRectangle.y + sprite.getCenterY();
                frame.points.put(point.getName(), copy);
            }
        }

        frames.add(frame);
    }

    public double getSpeed() {
        return speed;
    }

    public void setSpeed(double speed) {
        this.speed = speed;
    }

    public int getFramesCount() {
        return frames.size();
    }

    public Frame getFrame(int index) {
        return frames.get(index);
    }

    public Frame getCurrentFrame() {
        return frames.get((int) currentFrameIndex);
    }

    public double getCurrentFrameIndex() {
        return currentFrameIndex;
    }

    public void setCurrentFrameIndex(double currentFrameIndex) {
        this.finished = false;
        this.currentFrameIndex = currentFrameIndex;
    }

    public boolean isLooping() {
        return looping;
    }

    public void setLooping(boolean looping) {
        this.looping = looping;
    }

    public boolean isCollisionCheckEnabled() {
        return collisionCheckEnabled;
    }

    public void setCollisionCheckEnabled(boolean collisionCheckEnabled) {
        this.collisionCheckEnabled = collisionCheckEnabled;
    }

    public void setBlinkTimeFactor(double blinkTimeFactor) {
        this.blinkTimeFactor = blinkTimeFactor;
    }

    public void clearReactedActors() {
        reactedActors.clear();
    }

    public void addReactedActor(Actor actor) {
        reactedActors.add(actor);
    }

    public boolean isActorReacted(Actor actor) {
        return reactedActors.contains(actor);
    }

    public void setParameter(String key, String value) {
        switch (key) {
            case "animation_speed" -> speed = Double.parseDouble(value);
            case "animation_loop" -> looping = Boolean.parseBoolean(value);
            default -> parameters.put(key, value);
        }
    }

    public boolean isParameterAvailable(String key) {
        return parameters.get(key) != null;
    }

    public String getParameter(String key) {
        return switch (key) {
            case "animation_speed" -> "" + speed;
            case "animation_loop" -> "" + looping;
            default -> parameters.get(key);
        };
    }

    public boolean isFinished() {
        return finished;
    }

    public void update() {
        finished = false;
        currentFrameIndex += speed;
        if (currentFrameIndex > frames.size() - 0.01) {
            if (looping) {
                currentFrameIndex = 0.0;
                finished = false;
            } else {
                currentFrameIndex = frames.size() - 0.01;
                finished = true;
            }
        }
    }

    public void drawShadow(GLRenderer g, double wx, double wy, double wz,
                           double cameraX, double cameraY, Direction direction,
                           double jumpHeight, double shear) {
        Frame currentFrame = frames.get((int) currentFrameIndex);
        if (shadowVisible && currentFrame.shadow != null) {
            currentFrame.shadow.draw(g, wx, wy, wz,
                    cameraX, cameraY, direction, jumpHeight, shear);
        }
    }

    private final Collider colliderTmp = new Collider(0, 0, 0, 0, 0, 0);
    private final Point pointTmp = new Point();

    public void draw(GLRenderer g, double wx, double wy, double wz,
                     int cameraX, int cameraY, Direction direction, boolean blink,
                     double scaleX, double scaleY, double angle) {

        Frame currentFrame = frames.get((int) currentFrameIndex);
        if (blink && currentFrame.createBlink) {
            int blinkIndex = Math.abs((int) (System.nanoTime() * blinkTimeFactor
                    + blinkStartValue)) % 3;
            if (blinkIndex == 1) {
                Color c = currentFrame.blinkColor1;
                g.setFlash(c.getRed() / 255f, c.getGreen() / 255f, c.getBlue() / 255f, 0.85f);
            } else if (blinkIndex == 2) {
                Color c = currentFrame.blinkColor2;
                g.setFlash(c.getRed() / 255f, c.getGreen() / 255f, c.getBlue() / 255f, 0.85f);
            } else {
                g.setFlash(1f, 1f, 1f, 0f);
            }
        } else {
            g.setFlash(1f, 1f, 1f, 0f);
        }

        currentFrame.sprite.draw(g, wx, wy, wz, cameraX, cameraY, direction,
                scaleX, scaleY, angle);
        g.setFlash(1f, 1f, 1f, 0f);

        if (SHOW_DEBUG_COLLIDERS) {
            for (Collider collider : currentFrame.colliders) {
                collider.convertToCameraSpace(
                        colliderTmp, wx, wy, wz, cameraX, cameraY, direction);
                Color col = switch (collider.getType()) {
                    case BODY -> DEBUG_COLLIDERS_BODY_COLOR;
                    case ATTACK -> DEBUG_COLLIDERS_ATTACK_COLOR;
                    case TOUCH -> DEBUG_COLLIDERS_TOUCH_COLOR;
                    case FIRE -> DEBUG_COLLIDERS_FIRE_COLOR;
                };
                g.drawFilledRect(colliderTmp.x, colliderTmp.y,
                        colliderTmp.width, colliderTmp.height, col);
            }
        }

        if (SHOW_DEBUG_POINTS) {
            for (FramePoint point : currentFrame.points.values()) {
                point.convertPointToCameraSpace(
                        pointTmp, wx, wy, wz, cameraX, cameraY, direction);
                g.drawFilledRect(pointTmp.x, pointTmp.y, 2, 2, DEBUG_POINTS_COLOR);
            }
        }
    }
}
