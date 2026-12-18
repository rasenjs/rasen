/**
 * Custom materials for the backdrop's animated bits:
 *  - `LampMaterial`: the original's blinking beacon material (`pb`), with
 *    per-vertex colour and blink parameters packed into `a_normal`.
 *  - `GullMaterial`: the original's gull flock vertex shader (`wb`), with the
 *    orbit / flap parameters packed into `a_normal`, `a_uv` and `a_color`.
 */

import { com, type Mountable } from '@rasenjs/core'
import { sceneWgsl, type GfxNode } from '@rasenjs/gfx'
import type { SignalRef } from '@rasenjs/reactive-signals'
import type { LampGeometry } from './backdrop-geometry.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

const LAMP_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_color;
in vec3 a_normal;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime;
out vec3 vColor;
out float vBlink;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  gl_Position = u_viewProj * world;
  float bph = fract(uTime / max(a_normal.x, 0.001) + a_normal.y);
  vBlink = a_normal.x <= 0.0 ? 1.0 : mix(0.02, 1.0, smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(a_normal.z, a_normal.z + 0.12, bph)));
  vColor = a_color;
}`

const LAMP_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vColor;
in float vBlink;
out vec4 fragColor;
void main() {
  // Linear HDR: the post chain owns exposure, tone mapping and the sRGB transfer.
  fragColor = vec4(vColor * vBlink, 1.0);
}`

const LAMP_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_color', components: 3 },
  { name: 'a_normal', components: 3 },
] as const

const LAMP_UNIFORMS = [{ name: 'uTime', type: 'float' as const }] as const

/** WGSL module for `LampMaterial` (same blink logic as the GLSL shader). */
export const LAMP_WGSL = wgsl`
${sceneWgsl(wgsl`
  uTime: vec4<f32>,
`)}

struct LampIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_color: vec3<f32>,
  @location(2) a_normal: vec3<f32>,
};

struct LampOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vColor: vec3<f32>,
  @location(1) vBlink: f32,
};

@vertex fn vertexMain(input: LampIn) -> LampOut {
  var out: LampOut;
  let world = u.u_model * vec4<f32>(input.a_position, 1.0);
  out.position = u.u_viewProj * world;
  let bph = fract(u.uTime.x / max(input.a_normal.x, 0.001) + input.a_normal.y);
  let blink = mix(
    0.02,
    1.0,
    smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(input.a_normal.z, input.a_normal.z + 0.12, bph)),
  );
  out.vBlink = select(blink, 1.0, input.a_normal.x <= 0.0);
  out.vColor = input.a_color;
  return out;
}

struct LampFsIn {
  @location(0) vColor: vec3<f32>,
  @location(1) vBlink: f32,
};

@fragment fn fragmentMain(input: LampFsIn) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vColor * input.vBlink, 1.0);
}
`

/** Props for `LampMaterial`. */
export interface LampMaterialProps {
  geometry: LampGeometry
  time: SignalRef<number>
}

/** Blinking beacon material driven by per-vertex blink parameters. */
export const LampMaterial = com((props: LampMaterialProps): Mountable<GfxNode> => {
  const values = () => ({ uTime: props.time.value })
  return (
    <material
      geometry={props.geometry}
      vertex={LAMP_VERTEX}
      fragment={LAMP_FRAGMENT}
      wgsl={{ module: LAMP_WGSL }}
      attributes={LAMP_ATTRIBUTES}
      uniforms={LAMP_UNIFORMS}
      values={values}
      cull="back"
    />
  )
})

const GULL_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
in vec3 a_color;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime;
out vec3 vColor;
void main() {
  vec4 aOrbit = vec4(a_normal, a_uv.x);
  vec4 aPar = vec4(a_uv.y, a_color);
  float ga = aPar.y + uTime * aPar.x;
  float gdir = sign(aPar.x);
  vec3 gfw = vec3(-sin(ga), 0.0, cos(ga)) * gdir;
  vec3 grt = vec3(gfw.z, 0.0, -gfw.x);
  vec3 gl = a_position + vec3(0.0, 60.0, 0.0);
  float glide = smoothstep(-0.2, 0.5, sin(uTime * 0.31 + aPar.y * 3.0));
  float gflap = sin(uTime * aPar.z + aPar.y * 7.0) * mix(0.12, 0.55, glide) + 0.18;
  gl.y += aPar.w * gflap * abs(gl.z);
  gl.z *= mix(1.0, 0.86, aPar.w * abs(gflap));
  vec3 gc = aOrbit.xyz + vec3(cos(ga), 0.0, sin(ga)) * aOrbit.w + vec3(0.0, sin(ga * 0.7 + aPar.y) * 2.2 + sin(uTime * 0.23 + aPar.y) * 1.5, 0.0);
  vec3 transformed = gc + gfw * gl.x + grt * gl.z + vec3(0.0, gl.y - 0.3 * gdir * gl.z, 0.0);
  gl_Position = u_viewProj * u_model * vec4(transformed, 1.0);
  vColor = vec3(0.2, 0.21, 0.23);
}`

const GULL_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vColor;
out vec4 fragColor;
void main() {
  // Linear HDR: the post chain owns exposure, tone mapping and the sRGB transfer.
  fragColor = vec4(vColor, 1.0);
}`

const GULL_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
  { name: 'a_color', components: 3 },
] as const

/** WGSL module for `GullMaterial`. */
export const GULL_WGSL = wgsl`
${sceneWgsl(wgsl`
  uTime: vec4<f32>,
`)}

struct GullIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_color: vec3<f32>,
};

struct GullOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vColor: vec3<f32>,
};

@vertex fn vertexMain(input: GullIn) -> GullOut {
  var out: GullOut;
  let time = u.uTime.x;
  let aOrbit = vec4<f32>(input.a_normal, input.a_uv.x);
  let aPar = vec4<f32>(input.a_uv.y, input.a_color);
  let ga = aPar.y + time * aPar.x;
  let gdir = sign(aPar.x);
  let gfw = vec3<f32>(-sin(ga), 0.0, cos(ga)) * gdir;
  let grt = vec3<f32>(gfw.z, 0.0, -gfw.x);
  var gl = input.a_position + vec3<f32>(0.0, 60.0, 0.0);
  let glide = smoothstep(-0.2, 0.5, sin(time * 0.31 + aPar.y * 3.0));
  let gflap = sin(time * aPar.z + aPar.y * 7.0) * mix(0.12, 0.55, glide) + 0.18;
  gl.y = gl.y + aPar.w * gflap * abs(gl.z);
  gl.z = gl.z * mix(1.0, 0.86, aPar.w * abs(gflap));
  let gc = aOrbit.xyz
    + vec3<f32>(cos(ga), 0.0, sin(ga)) * aOrbit.w
    + vec3<f32>(
        0.0,
        sin(ga * 0.7 + aPar.y) * 2.2 + sin(time * 0.23 + aPar.y) * 1.5,
        0.0,
      );
  let transformed = gc + gfw * gl.x + grt * gl.z + vec3<f32>(0.0, gl.y - 0.3 * gdir * gl.z, 0.0);
  out.position = u.u_viewProj * u.u_model * vec4<f32>(transformed, 1.0);
  out.vColor = vec3<f32>(0.2, 0.21, 0.23);
  return out;
}

struct GullFsIn {
  @location(0) vColor: vec3<f32>,
};

@fragment fn fragmentMain(input: GullFsIn) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vColor, 1.0);
}
`

/** Per-vertex attribute buffers consumed by `GullMaterial`. */
export interface GullGeometry {
  vertices: Float32Array
  normals: Float32Array
  uv: Float32Array
  vertexColors: Float32Array
}

/** Props for `GullMaterial`. */
export interface GullMaterialProps {
  geometry: GullGeometry
  time: SignalRef<number>
}

/** Instanced/orbit-animated gull flock material driven by vertex attributes. */
export const GullMaterial = com((props: GullMaterialProps): Mountable<GfxNode> => {
  const values = () => ({ uTime: props.time.value })
  return (
    <material
      geometry={props.geometry}
      vertex={GULL_VERTEX}
      fragment={GULL_FRAGMENT}
      wgsl={{ module: GULL_WGSL }}
      attributes={GULL_ATTRIBUTES}
      uniforms={LAMP_UNIFORMS}
      values={values}
      cull="none"
    />
  )
})
