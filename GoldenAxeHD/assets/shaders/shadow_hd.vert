#version 330 core

layout (location = 0) in vec2 aPos;     // world-projected shadow quad screen pos
layout (location = 1) in vec2 aUv;      // sprite UV
layout (location = 2) in vec2 aWorldXZ; // world (wx, wz) on the ground plane

uniform mat4 uProjection;
uniform vec2 uShakeOffset;

out vec2 vUv;
out vec2 vWorldXZ;

void main() {
    vUv = aUv;
    vWorldXZ = aWorldXZ;
    gl_Position = uProjection * vec4(aPos + uShakeOffset, 0.0, 1.0);
}
