package engine.rig;

import engine.gl.GLRenderer;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Glowing HDR weapon blade slash-arc trail rendered in additive OpenGL mode.
 */
public class WeaponTrail {

    private static class Sample {
        float hx, hy; // hilt screen pos
        float tx, ty; // tip screen pos
        float alpha;

        Sample(float hx, float hy, float tx, float ty, float alpha) {
            this.hx = hx;
            this.hy = hy;
            this.tx = tx;
            this.ty = ty;
            this.alpha = alpha;
        }
    }

    private static final int MAX_SAMPLES = 10;
    private final Deque<Sample> samples = new ArrayDeque<>();
    private final float r, g, b;

    public WeaponTrail(float r, float g, float b) {
        this.r = r;
        this.g = g;
        this.b = b;
    }

    public void push(float hx, float hy, float tx, float ty, float alpha) {
        if (alpha > 0.05f) {
            samples.addFirst(new Sample(hx, hy, tx, ty, alpha));
            while (samples.size() > MAX_SAMPLES) {
                samples.removeLast();
            }
        } else if (!samples.isEmpty()) {
            samples.removeLast();
        }
    }

    public void clear() {
        samples.clear();
    }

    public void draw(GLRenderer gl) {
        if (samples.size() < 2) return;
        Sample[] arr = samples.toArray(new Sample[0]);
        gl.setAdditive(true);
        gl.setLit(false);
        gl.setEmissive(1.2f);
        for (int i = 0; i < arr.length - 1; i++) {
            Sample s0 = arr[i];
            Sample s1 = arr[i + 1];
            float fade = (1.0f - (i / (float) arr.length));
            float a = fade * fade * s0.alpha * 0.85f;
            if (a <= 0.02f) continue;
            gl.drawColoredQuad(
                    s0.hx, s0.hy,
                    s0.tx, s0.ty,
                    s1.tx, s1.ty,
                    s1.hx, s1.hy,
                    r, g, b, a);
        }
        gl.setAdditive(false);
        gl.setLit(true);
        gl.setEmissive(0.0f);
    }
}
