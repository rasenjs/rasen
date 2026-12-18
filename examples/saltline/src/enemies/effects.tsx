/**
 * Enemy-only material effects: the gull's translucent rotor discs and its
 * additive searchlight cone. `<Surface>` has no blend/depth-write controls, so
 * these two use the raw `<material>` component with small local shaders.
 */

import { com, type Mountable } from '@rasenjs/core'
import { sceneWgsl, type GfxNode } from '@rasenjs/gfx'
import { triangulate, type MeshGeometry } from '../tools/geometry.ts'
import { surfaceEnv } from '../materials/index.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

const ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
] as const

const DISC_ATTRIBUTES = [{ name: 'a_position', components: 3 }] as const

const DISC_VERTEX = glsl`#version 300 es
in vec3 a_position;
uniform mat4 u_viewProj;
uniform mat4 u_model;
void main() {
  gl_Position = u_viewProj * u_model * vec4(a_position, 1.0);
}
`

const DISC_FRAGMENT = glsl`#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float u_opacity;
uniform float u_exposure;
out vec4 fragColor;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec3 c = aces(u_color * u_exposure);
  c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(c, u_opacity);
}
`

const DISC_UNIFORMS = [
  { name: 'u_color', type: 'vec3' },
  { name: 'u_opacity', type: 'float' },
  { name: 'u_exposure', type: 'float' },
] as const

/** WGSL twin of the rotor-disc shader for the WebGPU backend. */
export const DISC_WGSL = wgsl`
${sceneWgsl(wgsl`
  u_color: vec4<f32>,
  u_opacity: vec4<f32>,
  u_exposure: vec4<f32>,
`)}

struct DiscIn {
  @location(0) a_position: vec3<f32>,
};

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@vertex fn vertexMain(input: DiscIn) -> @builtin(position) vec4<f32> {
  return u.u_viewProj * u.u_model * vec4<f32>(input.a_position, 1.0);
}

@fragment fn fragmentMain() -> @location(0) vec4<f32> {
  var c = aces(u.u_color.xyz * u.u_exposure.x);
  c = pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(c, u.u_opacity.x);
}
`

const CONE_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform vec3 u_cameraPos;
out float vT;
out vec3 vN;
out vec3 vV;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vN = mat3(u_model) * a_normal;
  vV = u_cameraPos - world.xyz;
  vT = 1.0 - a_uv.y;
  gl_Position = u_viewProj * world;
}
`

const CONE_FRAGMENT = glsl`#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float u_gain;
in float vT;
in vec3 vN;
in vec3 vV;
out vec4 fragColor;
void main() {
  float f = abs(dot(normalize(vN), normalize(vV)));
  f = f * f * (3.0 - 2.0 * f);
  float t = clamp(vT, 0.0, 1.0);
  float k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));
  fragColor = vec4(u_color * (u_gain * f * k), 1.0);
}
`

const CONE_UNIFORMS = [
  { name: 'u_color', type: 'vec3' },
  { name: 'u_gain', type: 'float' },
] as const

/** WGSL twin of the searchlight-cone shader for the WebGPU backend. */
export const CONE_WGSL = wgsl`
${sceneWgsl(wgsl`
  u_color: vec4<f32>,
  u_gain: vec4<f32>,
`)}

struct ConeIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
};

struct ConeOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vT: f32,
  @location(1) vN: vec3<f32>,
  @location(2) vV: vec3<f32>,
};

@vertex fn vertexMain(input: ConeIn) -> ConeOut {
  var out: ConeOut;
  let world = u.u_model * vec4<f32>(input.a_position, 1.0);
  out.vN = (u.u_model * vec4<f32>(input.a_normal, 0.0)).xyz;
  out.vV = u.u_cameraPos.xyz - world.xyz;
  out.vT = 1.0 - input.a_uv.y;
  out.position = u.u_viewProj * world;
  return out;
}

struct ConeFsIn {
  @location(0) vT: f32,
  @location(1) vN: vec3<f32>,
  @location(2) vV: vec3<f32>,
};

@fragment fn fragmentMain(input: ConeFsIn) -> @location(0) vec4<f32> {
  var f = abs(dot(normalize(input.vN), normalize(input.vV)));
  f = f * f * (3.0 - 2.0 * f);
  let t = clamp(input.vT, 0.0, 1.0);
  let k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));
  return vec4<f32>(u.u_color.xyz * (u.u_gain.x * f * k), 1.0);
}
`

const DISC_COLOR: readonly [number, number, number] = [0.0037, 0.004, 0.0048]
const CONE_COLOR: readonly [number, number, number] = [1, 0.9, 0.74]

const discValues = (): Record<string, number | readonly number[]> => ({
  u_color: DISC_COLOR,
  u_opacity: 0.42,
  u_exposure: surfaceEnv.exposure,
})

const coneValues = (): Record<string, number | readonly number[]> => ({
  u_color: CONE_COLOR,
  u_gain: 0.085,
})

const triangulated = new WeakMap<MeshGeometry, MeshGeometry>()
function flat(geo: MeshGeometry): MeshGeometry {
  let out = triangulated.get(geo)
  if (!out) {
    out = triangulate(geo)
    triangulated.set(geo, out)
  }
  return out
}

/** Translucent blurred rotor disc around a gull's rotor hub. */
export const RotorDisc = com(
  (props: { geometry: MeshGeometry }): Mountable<GfxNode> => {
    const geo = flat(props.geometry)
    return (
      <material
        geometry={geo}
        vertex={DISC_VERTEX}
        fragment={DISC_FRAGMENT}
        wgsl={{ module: DISC_WGSL }}
        attributes={DISC_ATTRIBUTES}
        uniforms={DISC_UNIFORMS}
        values={discValues}
        blend="normal"
        depthWrite={false}
        cull="none"
      />
    )
  }
)

/** Additive conical searchlight beam under the gull's lamp. */
export const SearchlightCone = com(
  (props: { geometry: MeshGeometry }): Mountable<GfxNode> => {
    const geo = flat(props.geometry)
    return (
      <material
        geometry={geo}
        vertex={CONE_VERTEX}
        fragment={CONE_FRAGMENT}
        wgsl={{ module: CONE_WGSL }}
        attributes={ATTRIBUTES}
        uniforms={CONE_UNIFORMS}
        values={coneValues}
        blend="additive"
        depthWrite={false}
        cull="none"
      />
    )
  }
)
