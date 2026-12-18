/**
 * The PAC-9 rifle — the player's view model.
 *
 * `<Rifle>` draws the weapon: the rifle body parts, the gloved hands, the
 * markings decal, the reflex lens and the muzzle flash, all bound to a
 * {@link WeaponRig}'s reactive refs. `<RifleSurface>` is the rifle's own
 * material pass — the shared surface shader plus the weapon's HDR vertex
 * colours and procedural rain droplets.
 *
 * Both the first-person game view and the weapon showcase share this
 * component, so the weapon's appearance lives in one place.
 */

import { com, type Mountable } from '@rasenjs/core'
import { unref, type BitmapSource, type GfxNode, type MaybeRef } from '@rasenjs/gfx'
import { computed } from '@rasenjs/reactive-signals'
import { SURFACE_ATTRIBUTES, SURFACE_FRAGMENT, SURFACE_SAMPLERS, SURFACE_TEXTURE_OPTIONS, SURFACE_UNIFORMS, SURFACE_VERTEX, getMaterial, surfaceEnv, surfaceTextures, surfaceValues, type MaterialDef, type MaterialSpec, type SurfaceSet } from '../materials/index.ts'
import {
  FLASH_ATTRIBUTES,
  FLASH_FRAGMENT,
  FLASH_UNIFORMS,
  FLASH_VERTEX,
  LENS_ATTRIBUTES,
  LENS_FRAGMENT,
  LENS_UNIFORMS,
  LENS_VERTEX,
  MARKINGS_ATTRIBUTES,
  MARKINGS_FRAGMENT,
  MARKINGS_SAMPLERS,
  MARKINGS_TEXTURE_OPTIONS,
  MARKINGS_UNIFORMS,
  MARKINGS_VERTEX,
  MARKINGS_WGSL,
  LENS_WGSL,
  FLASH_WGSL,
  lensValues,
  markingsValues,
} from './accessories.ts'
import { PAC9_SPEC } from './pac9.ts'
import type { WeaponRig } from './rig.ts'
import { toNonIndexed, type Geo } from './geometry.ts'
import { SURFACE_WGSL_COLOR } from '../materials/surface-shader.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

// ---------------------------------------------------------------------------
// Weapon material specs
// ---------------------------------------------------------------------------
//
// The original creates dedicated flat `MeshStandardMaterial`s for the rifle
// (anodised, phosphate, polymer, matte, polymer-tan) and uses the catalog
// `glove_fabric` / `brass` materials. All of them multiply their base colour
// by the geometry's HDR vertex colours. These specs reproduce those finishes
// on top of the surface shader with a 1x1 neutral texture set, so the tint /
// roughness / metalness match the original exactly.
//
// The specs live here rather than in a separate module: the rifle is their only
// consumer, and keeping them beside the view model makes the weapon's whole
// appearance readable in one file.

/** Builds a 1x1 RGBA bitmap used by the flat weapon material sets. */
function rawPixel(r: number, g: number, b: number, a = 255): BitmapSource {
  return { width: 1, height: 1, bytes: new Uint8Array([r, g, b, a]) }
}

const flatSet: SurfaceSet = {
  key: 'weapon_flat',
  albedo: rawPixel(255, 255, 255, 255),
  orm: rawPixel(255, 255, 255, 255),
  normal: rawPixel(128, 128, 255, 255),
  tile: [1, 1],
  size: 1,
}

const flatDef: MaterialDef = {
  set: 'metal',
  tint: 0,
  color: 0xffffff,
  rough: 1,
  metal: 1,
  wet: [0, 0, 0, 0],
  macro: [0, 0, 0, 0],
  nrm: 0,
}

/** Builds a flat, untextured weapon `MaterialSpec` (no wetness, macro or FX). */
function flatSpec(
  name: string,
  color: readonly [number, number, number],
  roughness: number,
  metalness: number
): MaterialSpec {
  return {
    name,
    def: flatDef,
    set: flatSet,
    tint: color,
    tintMode: 0,
    roughness,
    metalness,
    normalScale: 0,
    wetP: [0, 0, 0, 0],
    macro: [0, 0, 0, 0],
    tile: [1, 1],
    fx: 0,
    alphaCut: 0,
    transparent: false,
    doubleSide: false,
    emissive: [0, 0, 0],
  }
}

/** The original's `Bf(material, kind)` argument: 0 anodised, 1 phosphate, 2 polymer; -1 = no weapon droplet patch (matte, catalog materials). */
export const WEAPON_KINDS: Record<string, number> = {
  pac9_anodised: 0,
  pac9_phosphate: 1,
  pac9_polymer: 2,
  pac9_polymer_tan: 2,
  pac9_matte: -1,
  brass: -1,
  glove_fabric: -1,
}

/** Flat material specs for the PAC-9 finishes and the catalog materials it reuses. */
export const WEAPON_MATERIALS = {
  anodized: flatSpec('pac9_anodised', [0.0085, 0.009, 0.0105], 0.4, 0.45),
  matte: flatSpec('pac9_matte', [1, 1, 1], 0.92, 0),
  phosphate: flatSpec('pac9_phosphate', [0.016, 0.016, 0.0165], 0.5, 0.7),
  polymer: flatSpec('pac9_polymer', [0.0125, 0.0128, 0.0135], 0.62, 0),
  polymerTan: flatSpec('pac9_polymer_tan', [0.105, 0.08, 0.05], 0.62, 0),
  get brass(): MaterialSpec {
    return getMaterial('brass')
  },
  get glove(): MaterialSpec {
    return getMaterial('glove_fabric')
  },
}

/** Props for `<RifleSurface>`. */
export interface WeaponSurfaceProps {
  material: MaybeRef<string | MaterialSpec>
  geometry: MaybeRef<Geo>
  visible?: MaybeRef<boolean>
  x?: MaybeRef<number>
  y?: MaybeRef<number>
  z?: MaybeRef<number>
  rotationX?: MaybeRef<number>
  rotationY?: MaybeRef<number>
  rotationZ?: MaybeRef<number>
  scale?: MaybeRef<number>
  scaleX?: MaybeRef<number>
  scaleY?: MaybeRef<number>
  scaleZ?: MaybeRef<number>
  /** Triplanar texture mapping (the original's `triplanar: true` catalog materials). */
  triplanar?: MaybeRef<boolean>
  /** Triplanar tile multiplier (the original's `scale` option). */
  triplanarScale?: MaybeRef<number>
}

/**
 * The weapon uses the shared surface shader's analytic environment (the same
 * sky capture, cloud deck and roughness blend as the world), matching the
 * original's shared PMREM environment.
 *
 * The weapon also uses the original's HDR vertex colours (tan gloves, blue
 * sleeves, orange stripes, bright steel details), so the local shader adds an
 * `a_color` attribute and multiplies the albedo by it.
 */
const WEAPON_VERTEX = SURFACE_VERTEX
  .replace('in vec2 a_uv;', 'in vec2 a_uv;\nin vec3 a_color;')
  .replace('out vec2 vUv;', 'out vec2 vUv;\nout vec3 vColor;')
  .replace('vUv = a_uv;', 'vUv = a_uv;\n  vColor = a_color;')

/**
 * Rain droplets on the weapon — the original's `AC` / `RC` / `CC` shader
 * patches (rig.js): procedural droplets on up-facing surfaces, a wet sheen
 * that halves roughness, and a height bump that perturbs the normal.
 */
const DROPLET_GLSL = glsl`
uniform float uKind;
uniform float uRain;
float dh3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float dn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(dh3(i), dh3(i + vec3(1,0,0)), f.x), mix(dh3(i + vec3(0,1,0)), dh3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(dh3(i + vec3(0,0,1)), dh3(i + vec3(1,0,1)), f.x), mix(dh3(i + vec3(0,1,1)), dh3(i + vec3(1,1,1)), f.x), f.y), f.z); }
vec2 dh2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
vec2 dDrops(vec2 uv, float cell, float seed){ vec2 g = uv / cell, i = floor(g), f = fract(g); float best = 0.0;
  for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) { vec2 o = vec2(float(a), float(b)); vec2 r = dh2(i + o + seed);
    float keep = step(0.70, fract(r.x * 7.31 + r.y * 3.17)); vec2 c = o + 0.2 + 0.6 * r; float rad = (0.16 + 0.22 * fract(r.x * 13.7)) * keep;
    float d = length(f - c); best = max(best, sqrt(max(rad * rad - d * d, 0.0))); }
  return vec2(best * cell, step(1e-6, best)); }
vec3 dBump(vec3 N, float h){ vec3 dpdx = dFdx(vWorldPos), dpdy = dFdy(vWorldPos); float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpdy, N), r2 = cross(N, dpdx); float det = dot(dpdx, r1); vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - g); }
`

const DROPLET_APPLY = `
  if (uKind > -0.5) {
    vec3 dP = vObjPos; vec3 dAn = abs(vObjNormal);
    vec2 dUV = (dAn.y > dAn.x && dAn.y > dAn.z) ? dP.xz : (dAn.x > dAn.z ? dP.zy : dP.xy);
    float dSm = dn3(dP * 36.0), dSm2 = dn3(dP * 150.0 + 7.0), dFine = dn3(dP * 2400.0);
    float dHt = 0.0, dR = 0.0;
    if (uKind < 0.5) {
      float scuff = smoothstep(0.70, 0.9, dn3(dP * vec3(420.0, 420.0, 26.0) + 3.0));
      float smudge = smoothstep(0.55, 0.8, dn3(dP * 55.0 + 11.0));
      dR = (dSm - 0.5) * 0.20 + (dSm2 - 0.5) * 0.10 + (dFine - 0.5) * 0.08 + scuff * 0.18 - smudge * 0.12;
      dHt = dFine * 0.000010 - scuff * 0.000015;
    } else if (uKind < 1.5) {
      float ring = sin(dP.z * 5200.0) * 0.5 + 0.5, streak = dn3(vec3(dP.z * 950.0, 1.0, 2.0));
      dR = (streak - 0.5) * 0.26 + (dSm - 0.5) * 0.14 + (dFine - 0.5) * 0.10;
      dHt = ring * 0.000014 + dFine * 0.000010;
    } else {
      float st = dn3(dP * 1500.0) * 0.6 + dn3(dP * 3100.0 + 5.0) * 0.4;
      dR = (dSm - 0.5) * 0.18 + (st - 0.5) * 0.14 - smoothstep(0.6, 0.85, dSm2) * 0.10;
      dHt = st * 0.000075;
    }
    float dUp = smoothstep(0.30, 0.75, normalize(vNormal).y) * uRain;
    vec2 dD1 = dDrops(dUV, 0.0046, 3.0), dD2 = dDrops(dUV + 0.31, 0.0023, 9.0);
    float dDrop = max(dD1.y, dD2.y) * dUp, dDropH = max(dD1.x, dD2.x) * dUp;
    float dWet = dUp * (0.5 + 0.5 * smoothstep(0.3, 0.7, dSm));
    roughness = clamp(roughness + dR, 0.10, 1.0);
    roughness = mix(roughness, roughness * 0.5, dWet);
    roughness = mix(roughness, 0.10, dDrop);
    albedo *= 1.0 - 0.18 * dWet;
    N = dBump(N, dHt + dDropH * 0.32);
  }
`

const WEAPON_UNIFORMS = [
  ...SURFACE_UNIFORMS,
  { name: 'uKind', type: 'float' as const },
  { name: 'uRain', type: 'float' as const },
]

const WEAPON_FRAGMENT = SURFACE_FRAGMENT
  .replace('in vec2 vUv;', 'in vec2 vUv;\nin vec3 vColor;\n' + DROPLET_GLSL)
  .replace('  vec3 N = normalize(vNormal);', '  albedo *= vColor;\n  vec3 N = normalize(vNormal);')
  .replace('  roughness = mix(roughness, roughness * u_wetP.y, wetK);', DROPLET_APPLY + '\n  roughness = mix(roughness, roughness * u_wetP.y, wetK);')

const DROPLET_WGSL_FNS = wgsl`
fn dh3(p: vec3<f32>) -> f32 {
  return fract(sin(dot(p, vec3<f32>(127.1, 311.7, 74.7))) * 43758.5453);
}

fn dn3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f0 = fract(p);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  return mix(
    mix(
      mix(dh3(i), dh3(i + vec3<f32>(1.0, 0.0, 0.0)), f.x),
      mix(dh3(i + vec3<f32>(0.0, 1.0, 0.0)), dh3(i + vec3<f32>(1.0, 1.0, 0.0)), f.x),
      f.y,
    ),
    mix(
      mix(dh3(i + vec3<f32>(0.0, 0.0, 1.0)), dh3(i + vec3<f32>(1.0, 0.0, 1.0)), f.x),
      mix(dh3(i + vec3<f32>(0.0, 1.0, 1.0)), dh3(i + vec3<f32>(1.0, 1.0, 1.0)), f.x),
      f.y,
    ),
    f.z,
  );
}

fn dh2(p: vec2<f32>) -> vec2<f32> {
  return fract(
    sin(
      vec2<f32>(dot(p, vec2<f32>(127.1, 311.7)), dot(p, vec2<f32>(269.5, 183.3))),
    ) * 43758.5453,
  );
}

fn dDrops(uv: vec2<f32>, cell: f32, seed: f32) -> vec2<f32> {
  let g = uv / cell;
  let i = floor(g);
  let f = fract(g);
  var best = 0.0;
  for (var a = -1; a <= 1; a = a + 1) {
    for (var b = -1; b <= 1; b = b + 1) {
      let o = vec2<f32>(f32(a), f32(b));
      let r = dh2(i + o + vec2<f32>(seed));
      let keep = step(0.70, fract(r.x * 7.31 + r.y * 3.17));
      let c = o + vec2<f32>(0.2, 0.2) + 0.6 * r;
      let rad = (0.16 + 0.22 * fract(r.x * 13.7)) * keep;
      let d = length(f - c);
      best = max(best, sqrt(max(rad * rad - d * d, 0.0)));
    }
  }
  return vec2<f32>(best * cell, step(1e-6, best));
}

fn dBump(N: vec3<f32>, h: f32, worldPos: vec3<f32>) -> vec3<f32> {
  let dPdx = dpdx(worldPos);
  // WebGPU's dpdy points the opposite way to GL's dFdy (fragCoord.y runs
  // downwards), so the Y derivatives are negated to match the GLSL twin.
  let dPdy = -dpdy(worldPos);
  let dhx = dpdx(h);
  let dhy = -dpdy(h);
  let r1 = cross(dPdy, N);
  let r2 = cross(N, dPdx);
  let det = dot(dPdx, r1);
  let g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - g);
}
`

const DROPLET_APPLY_WGSL = wgsl`  if (u.uKind.x > -0.5) {
    let dP = in.vObjPos;
    let dAn = abs(in.vObjNormal);
    var dUV = dP.xy;
    if (dAn.y > dAn.x && dAn.y > dAn.z) {
      dUV = dP.xz;
    } else if (dAn.x > dAn.z) {
      dUV = dP.zy;
    }
    let dSm = dn3(dP * 36.0);
    let dSm2 = dn3(dP * 150.0 + vec3<f32>(7.0));
    let dFine = dn3(dP * 2400.0);
    var dHt = 0.0;
    var dR = 0.0;
    if (u.uKind.x < 0.5) {
      let scuff = smoothstep(0.70, 0.9, dn3(dP * vec3<f32>(420.0, 420.0, 26.0) + vec3<f32>(3.0)));
      let smudge = smoothstep(0.55, 0.8, dn3(dP * 55.0 + vec3<f32>(11.0)));
      dR = (dSm - 0.5) * 0.20 + (dSm2 - 0.5) * 0.10 + (dFine - 0.5) * 0.08 + scuff * 0.18
        - smudge * 0.12;
      dHt = dFine * 0.000010 - scuff * 0.000015;
    } else if (u.uKind.x < 1.5) {
      let ring = sin(dP.z * 5200.0) * 0.5 + 0.5;
      let streak = dn3(vec3<f32>(dP.z * 950.0, 1.0, 2.0));
      dR = (streak - 0.5) * 0.26 + (dSm - 0.5) * 0.14 + (dFine - 0.5) * 0.10;
      dHt = ring * 0.000014 + dFine * 0.000010;
    } else {
      let st = dn3(dP * 1500.0) * 0.6 + dn3(dP * 3100.0 + vec3<f32>(5.0)) * 0.4;
      dR = (dSm - 0.5) * 0.18 + (st - 0.5) * 0.14 - smoothstep(0.6, 0.85, dSm2) * 0.10;
      dHt = st * 0.000075;
    }
    let dUp = smoothstep(0.30, 0.75, normalize(in.vNormal).y) * u.uRain.x;
    let dD1 = dDrops(dUV, 0.0046, 3.0);
    let dD2 = dDrops(dUV + vec2<f32>(0.31), 0.0023, 9.0);
    let dDrop = max(dD1.y, dD2.y) * dUp;
    let dDropH = max(dD1.x, dD2.x) * dUp;
    let dWet = dUp * (0.5 + 0.5 * smoothstep(0.3, 0.7, dSm));
    roughness = clamp(roughness + dR, 0.10, 1.0);
    roughness = mix(roughness, roughness * 0.5, dWet);
    roughness = mix(roughness, 0.10, dDrop);
    albedo = albedo * (1.0 - 0.18 * dWet);
    N = dBump(N, dHt + dDropH * 0.32, in.vWorldPos);
  }
`

/**
 * WGSL twin of the weapon surface: the shared vertex-colour surface module
 * plus the declared `uKind`/`uRain` slots and the procedural droplet patch,
 * injected at the same points as the GLSL string patches above.
 */
export const WEAPON_WGSL = SURFACE_WGSL_COLOR
  .replace(
    '  u_tonemap: vec4<f32>,\n',
    '  u_tonemap: vec4<f32>,\n  uKind: vec4<f32>,\n  uRain: vec4<f32>,\n',
  )
  .replace('struct SurfaceFragIn {', wgsl`${DROPLET_WGSL_FNS}\nstruct SurfaceFragIn {`)
  .replace(
    '  roughness = mix(roughness, roughness * u.u_wetP.y, wetK);\n',
    `${DROPLET_APPLY_WGSL}  roughness = mix(roughness, roughness * u.u_wetP.y, wetK);\n`,
  )

const WEAPON_ATTRIBUTES = [
  ...SURFACE_ATTRIBUTES,
  { name: 'a_color', components: 3 },
] as const

/** Cache of non-indexed copies so repeated renders do not re-expand geometry. */
const flatCache = new WeakMap<Geo, Geo>()

/** Returns a cached non-indexed copy of `geo` (or `geo` itself when already flat). */
function flat(geo: Geo): Geo {
  if (!geo.indices) return geo
  let out = flatCache.get(geo)
  if (!out) {
    out = toNonIndexed(geo)
    flatCache.set(geo, out)
  }
  return out
}

interface VertexColorGeometry {
  vertices: Float32Array
  normals?: Float32Array
  uv?: Float32Array
  vertexColors: Float32Array
}

/** Cache of vertex-colour views keyed by source geometry. */
const vcCache = new WeakMap<Geo, VertexColorGeometry>()

/** Returns a cached view exposing the geometry with a default white vertex-colour array. */
function withVertexColors(geo: Geo): VertexColorGeometry {
  let out = vcCache.get(geo)
  if (!out) {
    const vertexColors = geo.colors ?? new Float32Array(geo.vertices.length).fill(1)
    out = { vertices: geo.vertices, normals: geo.normals, uv: geo.uv, vertexColors }
    vcCache.set(geo, out)
  }
  return out
}

/** Renders weapon geometry with the HDR vertex-colour surface shader and rain droplets. */
export const RifleSurface = com((props: WeaponSurfaceProps): Mountable<GfxNode> => {
  const mat = unref(props.material) as string | MaterialSpec
  const spec = typeof mat === 'string' ? getMaterial(mat) : mat
  const values = () => {
    const triplanar = unref(props.triplanar) ?? false
    const scale = unref(props.triplanarScale) ?? 1
    const v = surfaceValues(spec, triplanar)
    const kind = WEAPON_KINDS[spec.name] ?? -1
    const rain = surfaceEnv.wet
    if (triplanar && scale !== 1) {
      return { ...v, u_tile: [spec.tile[0] / scale, spec.tile[1] / scale] as const, uKind: kind, uRain: rain }
    }
    return { ...v, uKind: kind, uRain: rain }
  }
  const textures = surfaceTextures(spec)
  const geometry = () => withVertexColors(flat(unref(props.geometry) as Geo))

  return (
    <material
      geometry={geometry}
      vertex={WEAPON_VERTEX}
      fragment={WEAPON_FRAGMENT}
      wgsl={{ module: WEAPON_WGSL }}
      attributes={WEAPON_ATTRIBUTES}
      uniforms={WEAPON_UNIFORMS}
      samplers={SURFACE_SAMPLERS}
      textures={textures}
      textureOptions={SURFACE_TEXTURE_OPTIONS}
      values={values}
      visible={props.visible ?? true}
      x={props.x ?? 0}
      y={props.y ?? 0}
      z={props.z ?? 0}
      rotationX={props.rotationX ?? 0}
      rotationY={props.rotationY ?? 0}
      rotationZ={props.rotationZ ?? 0}
      scale={props.scale ?? 1}
      scaleX={props.scaleX ?? 1}
      scaleY={props.scaleY ?? 1}
      scaleZ={props.scaleZ ?? 1}
      cull={spec.doubleSide ? 'none' : 'back'}
    />
  )
})

/** Props for `<Rifle>`. */
export interface RifleProps {
  /** Reactive weapon rig providing geometry, transforms and flash state. */
  rig: WeaponRig
  /**
   * Optional reactive markings atlas canvas. Defaults to the rig's initial
   * markings canvas; the showcase swaps it once webfonts are ready.
   */
  markingsCanvas?: { value: HTMLCanvasElement }
}

/**
 * Quaternion → Euler XYZ (R = Rx·Ry·Rz), matching the gfx group transform.
 * Local copy: the shared `quatToEulerXYZ` has a wrong gimbal-lock branch
 * (it reads r11/r10 instead of r21/r11), which mirrors the view model when
 * the camera yaw is ±π/2.
 */
function quatToEuler(qx: number, qy: number, qz: number, qw: number): {
  x: number
  y: number
  z: number
} {
  const x = qx
  const y = qy
  const z = qz
  const w = qw
  const r00 = 1 - 2 * (y * y + z * z)
  const r01 = 2 * (x * y - w * z)
  const r02 = 2 * (x * z + w * y)
  const r11 = 1 - 2 * (x * x + z * z)
  const r12 = 2 * (y * z - w * x)
  const r21 = 2 * (y * z + w * x)
  const r22 = 1 - 2 * (x * x + y * y)
  const ey = Math.asin(Math.max(-1, Math.min(1, r02)))
  if (Math.abs(r02) < 0.9999999) {
    return { x: Math.atan2(-r12, r22), y: ey, z: Math.atan2(-r01, r00) }
  }
  return { x: Math.atan2(r21, r11), y: ey, z: 0 }
}

/** Reactive PAC-9 rifle view model. */
export const Rifle = com((props: RifleProps): Mountable<GfxNode> => {
  const rig = props.rig
  const markingsCanvas = props.markingsCanvas
  const markingsTextures = markingsCanvas
    ? () => [markingsCanvas.value]
    : [rig.markings.canvas]

  const rootX = computed(() => rig.root.value.x)
  const rootY = computed(() => rig.root.value.y)
  const rootZ = computed(() => rig.root.value.z)
  const rootRX = computed(() => rig.root.value.rx)
  const rootRY = computed(() => rig.root.value.ry)
  const rootRZ = computed(() => rig.root.value.rz)

  const boltZ = computed(() => rig.boltZ.value)

  const magX = computed(() => rig.mag.value.x)
  const magY = computed(() => rig.mag.value.y)
  const magZ = computed(() => rig.mag.value.z)
  const magEuler = computed(() => {
    const q = rig.mag.value
    return quatToEuler(q.qx, q.qy, q.qz, q.qw)
  })
  const magRX = computed(() => magEuler.value.x)
  const magRY = computed(() => magEuler.value.y)
  const magRZ = computed(() => magEuler.value.z)

  const supportX = computed(() => rig.supportHandTransform.value.x)
  const supportY = computed(() => rig.supportHandTransform.value.y)
  const supportZ = computed(() => rig.supportHandTransform.value.z)
  const supportEuler = computed(() => {
    const q = rig.supportHandTransform.value
    return quatToEuler(q.qx, q.qy, q.qz, q.qw)
  })
  const supportRX = computed(() => supportEuler.value.x)
  const supportRY = computed(() => supportEuler.value.y)
  const supportRZ = computed(() => supportEuler.value.z)

  const triggerX = computed(() => rig.triggerHandTransform.value.x)
  const triggerY = computed(() => rig.triggerHandTransform.value.y)
  const triggerZ = computed(() => rig.triggerHandTransform.value.z)
  const triggerEuler = computed(() => {
    const q = rig.triggerHandTransform.value
    return quatToEuler(q.qx, q.qy, q.qz, q.qw)
  })
  const triggerRX = computed(() => triggerEuler.value.x)
  const triggerRY = computed(() => triggerEuler.value.y)
  const triggerRZ = computed(() => triggerEuler.value.z)

  const fingerGeo = (): typeof rig.fingerGeo.value => rig.fingerGeo.value
  const roundVisible = computed(() => rig.roundVisible.value)

  const flashVisible = computed(() => rig.flash.value.visible)
  const flashRotZ = computed(() => rig.flash.value.rotZ)
  const flashScaleX = computed(() => rig.flash.value.scaleX)
  const flashScaleY = computed(() => rig.flash.value.scaleY)
  const flashScaleZ = computed(() => rig.flash.value.scaleZ)
  const flashValues = (): Record<string, number | readonly number[]> => ({
    uSeed: rig.flash.value.seed,
    uInt: rig.flash.value.intensity,
    uHeat: rig.flash.value.heat,
    uJet: rig.flash.value.jet,
    u_exposure: surfaceEnv.exposure,
  })

  const muzzleX = PAC9_SPEC.muzzle[0]
  const muzzleY = PAC9_SPEC.muzzle[1]
  const muzzleZ = PAC9_SPEC.muzzle[2]

  return (
    <group x={rootX} y={rootY} z={rootZ} rotationY={rootRY}>
      <group rotationX={rootRX}>
        <group rotationZ={rootRZ}>
          <RifleSurface material={WEAPON_MATERIALS.anodized} geometry={rig.parts.ano} />
          <RifleSurface material={WEAPON_MATERIALS.phosphate} geometry={rig.parts.gun} />
          <RifleSurface material={WEAPON_MATERIALS.polymer} geometry={rig.parts.poly} />
          <RifleSurface material={WEAPON_MATERIALS.matte} geometry={rig.parts.plain} />
          <group z={boltZ}>
            <RifleSurface material={WEAPON_MATERIALS.phosphate} geometry={rig.parts.bolt} />
          </group>
          <group
            x={magX}
            y={magY}
            z={magZ}
            rotationX={magRX}
            rotationY={magRY}
            rotationZ={magRZ}
          >
            <RifleSurface material={WEAPON_MATERIALS.polymerTan} geometry={rig.parts.mag} />
            <RifleSurface
              material={WEAPON_MATERIALS.brass}
              geometry={rig.parts.round}
              visible={roundVisible}
              triplanar
              triplanarScale={4}
            />
          </group>
          <group
            x={triggerX}
            y={triggerY}
            z={triggerZ}
            rotationX={triggerRX}
            rotationY={triggerRY}
            rotationZ={triggerRZ}
          >
            <RifleSurface
              material={WEAPON_MATERIALS.glove}
              geometry={rig.triggerHand.fabric}
              triplanar
              triplanarScale={3}
            />
            <RifleSurface
              material={WEAPON_MATERIALS.glove}
              geometry={fingerGeo}
              triplanar
              triplanarScale={3}
            />
          </group>
          <group
            x={supportX}
            y={supportY}
            z={supportZ}
            rotationX={supportRX}
            rotationY={supportRY}
            rotationZ={supportRZ}
          >
            <RifleSurface
              material={WEAPON_MATERIALS.glove}
              geometry={rig.supportHand.fabric}
              triplanar
              triplanarScale={3}
            />
          </group>
          <material
            geometry={rig.markings.geometry}
            vertex={MARKINGS_VERTEX}
            fragment={MARKINGS_FRAGMENT}
            wgsl={{ module: MARKINGS_WGSL }}
            attributes={MARKINGS_ATTRIBUTES}
            uniforms={MARKINGS_UNIFORMS}
            samplers={MARKINGS_SAMPLERS}
            textures={markingsTextures}
            textureOptions={[MARKINGS_TEXTURE_OPTIONS]}
            values={markingsValues}
            blend="normal"
            depthWrite={false}
            cull="none"
          />
          <material
            geometry={rig.lens}
            vertex={LENS_VERTEX}
            fragment={LENS_FRAGMENT}
            wgsl={{ module: LENS_WGSL }}
            attributes={LENS_ATTRIBUTES}
            uniforms={LENS_UNIFORMS}
            values={lensValues}
            blend="normal"
            depthWrite={false}
            cull="none"
          />
          <group
            x={muzzleX}
            y={muzzleY}
            z={muzzleZ}
            rotationZ={flashRotZ}
            scaleX={flashScaleX}
            scaleY={flashScaleY}
            scaleZ={flashScaleZ}
            visible={flashVisible}
          >
            <material
              geometry={rig.flashGeometry}
              vertex={FLASH_VERTEX}
              fragment={FLASH_FRAGMENT}
              wgsl={{ module: FLASH_WGSL }}
              attributes={FLASH_ATTRIBUTES}
              uniforms={FLASH_UNIFORMS}
              values={flashValues}
              blend="additive"
              depthWrite={false}
              cull="none"
            />
          </group>
        </group>
      </group>
    </group>
  )
})
