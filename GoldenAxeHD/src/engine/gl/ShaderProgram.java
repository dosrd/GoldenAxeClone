package engine.gl;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.FloatBuffer;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.stream.Collectors;
import org.lwjgl.opengl.GL20;
import org.lwjgl.opengl.GL30;

/**
 * OpenGL 3.3 Core GLSL Shader Program wrapper with uniform location caching.
 */
public class ShaderProgram {

    private final int programId;
    private final Map<String, Integer> uniformCache = new HashMap<>();

    public ShaderProgram(String vertResourcePath, String fragResourcePath) {
        String vertSrc = readResource(vertResourcePath);
        String fragSrc = readResource(fragResourcePath);

        int vertId = compileShader(GL20.GL_VERTEX_SHADER, vertSrc, vertResourcePath);
        int fragId = compileShader(GL20.GL_FRAGMENT_SHADER, fragSrc, fragResourcePath);

        programId = GL20.glCreateProgram();
        GL20.glAttachShader(programId, vertId);
        GL20.glAttachShader(programId, fragId);
        GL20.glLinkProgram(programId);

        if (GL20.glGetProgrami(programId, GL20.GL_LINK_STATUS) == 0) {
            String log = GL20.glGetProgramInfoLog(programId);
            throw new RuntimeException("Shader link failed (" + vertResourcePath + ", "
                    + fragResourcePath + "):\n" + log);
        }

        GL20.glDetachShader(programId, vertId);
        GL20.glDetachShader(programId, fragId);
        GL20.glDeleteShader(vertId);
        GL20.glDeleteShader(fragId);
    }

    private static String readResource(String path) {
        try (InputStream is = ShaderProgram.class.getResourceAsStream(path)) {
            if (is == null) {
                throw new RuntimeException("Shader resource not found: " + path);
            }
            try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(is, StandardCharsets.UTF_8))) {
                return br.lines().collect(Collectors.joining("\n"));
            }
        } catch (Exception ex) {
            throw new RuntimeException("Failed to read shader: " + path, ex);
        }
    }

    private static int compileShader(int type, String src, String name) {
        int id = GL20.glCreateShader(type);
        GL20.glShaderSource(id, src);
        GL20.glCompileShader(id);
        if (GL20.glGetShaderi(id, GL20.GL_COMPILE_STATUS) == 0) {
            String log = GL20.glGetShaderInfoLog(id);
            throw new RuntimeException("Shader compile failed (" + name + "):\n" + log);
        }
        return id;
    }

    public void bind() {
        GL20.glUseProgram(programId);
    }

    public static void unbind() {
        GL20.glUseProgram(0);
    }

    public int getUniformLocation(String name) {
        return uniformCache.computeIfAbsent(name,
                k -> GL20.glGetUniformLocation(programId, k));
    }

    public void setInt(String name, int v) {
        int loc = getUniformLocation(name);
        if (loc >= 0) GL20.glUniform1i(loc, v);
    }

    public void setFloat(String name, float v) {
        int loc = getUniformLocation(name);
        if (loc >= 0) GL20.glUniform1f(loc, v);
    }

    public void setVec2(String name, float x, float y) {
        int loc = getUniformLocation(name);
        if (loc >= 0) GL20.glUniform2f(loc, x, y);
    }

    public void setVec3(String name, float x, float y, float z) {
        int loc = getUniformLocation(name);
        if (loc >= 0) GL20.glUniform3f(loc, x, y, z);
    }

    public void setVec4(String name, float x, float y, float z, float w) {
        int loc = getUniformLocation(name);
        if (loc >= 0) GL20.glUniform4f(loc, x, y, z, w);
    }

    public void setVec4Array(String name, float[] data, int count) {
        int loc = getUniformLocation(name);
        if (loc >= 0 && count > 0) {
            GL20.glUniform4fv(loc, java.util.Arrays.copyOf(data, count * 4));
        }
    }

    public void setMat4(String name, FloatBuffer matrix) {
        int loc = getUniformLocation(name);
        if (loc >= 0) GL20.glUniformMatrix4fv(loc, false, matrix);
    }

    public void dispose() {
        GL20.glDeleteProgram(programId);
    }
}
