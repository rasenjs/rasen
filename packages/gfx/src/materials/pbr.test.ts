import { describe, expect, it } from 'vitest'
import {
  PBR_FRAGMENT_SHADER,
  PBR_FRAGMENT_SHADER_LINEAR,
  PBR_FRAGMENT_SHADER_OUTPUT,
  PBR_VERTEX_SHADER,
  PBR_WGSL,
  PBR_WGSL_OUTPUT,
  pbrDirectBrdf,
} from './pbr'

describe('PBR BRDF (ADV-07)', () => {
  const base: [number, number, number] = [0.5, 0.25, 0.1]

  it('uses the energy-conserving diffuse factor (1 - F) * (1 - metallic)', () => {
    const terms = pbrDirectBrdf(0.7, 0.8, 0.9, 0.95, 0.5, 0, base)
    const vDotH = 0.95
    const f0 = 0.04
    const fresnel = f0 + (1 - f0) * Math.pow(1 - vDotH, 5)
    expect(terms.diffuse[0]).toBeCloseTo((1 - fresnel) * base[0] / Math.PI, 6)
    expect(terms.diffuse[1]).toBeCloseTo((1 - fresnel) * base[1] / Math.PI, 6)
    // The diffuse term is strictly below the old (missing 1-F) term.
    expect(terms.diffuse[0]).toBeLessThan(base[0] / Math.PI)
  })

  it('zeros diffuse for a fully metallic surface', () => {
    const terms = pbrDirectBrdf(0.7, 0.8, 0.9, 0.95, 0.5, 1, base)
    expect(terms.diffuse).toEqual([0, 0, 0])
    expect(terms.specular[0]).toBeGreaterThan(0)
  })

  it('matches the direct-light Schlick-GGX k = (roughness + 1)^2 / 8', () => {
    const NdotV = 0.7
    const NdotL = 0.8
    const NdotH = 0.9
    const roughness = 0.5
    const alpha = roughness * roughness
    const a2 = alpha * alpha
    const d = NdotH * NdotH * (a2 - 1) + 1
    const D = a2 / (Math.PI * d * d)
    const k = (roughness + 1) * (roughness + 1) / 8
    const G = (NdotV / (NdotV * (1 - k) + k)) * (NdotL / (NdotL * (1 - k) + k))
    const F = [0.04, 0.04, 0.04]
    const expected = D * G * F[0] / (4 * NdotV * NdotL)
    const terms = pbrDirectBrdf(NdotV, NdotL, NdotH, 1, roughness, 0, [0, 0, 0])
    expect(terms.specular[0]).toBeCloseTo(expected, 8)

    // The old IBL k = alpha * 0.5 would produce a different geometry term.
    const oldK = alpha * 0.5
    const oldG = (NdotV / (NdotV * (1 - oldK) + oldK)) * (NdotL / (NdotL * (1 - oldK) + oldK))
    expect(G).not.toBeCloseTo(oldG, 5)
  })

  it('clamps roughness into 0..1', () => {
    const high = pbrDirectBrdf(0.7, 0.8, 0.9, 0.95, 2, 0, base)
    const one = pbrDirectBrdf(0.7, 0.8, 0.9, 0.95, 1, 0, base)
    const low = pbrDirectBrdf(0.7, 0.8, 0.9, 0.95, -1, 0, base)
    const zero = pbrDirectBrdf(0.7, 0.8, 0.9, 0.95, 0, 0, base)
    expect(high.diffuse[0]).toBeCloseTo(one.diffuse[0], 10)
    expect(high.specular[0]).toBeCloseTo(one.specular[0], 10)
    expect(low.diffuse[0]).toBeCloseTo(zero.diffuse[0], 10)
    expect(low.specular[0]).toBeCloseTo(zero.specular[0], 10)
  })

  it('keeps the shader formulas in sync in GLSL and WGSL', () => {
    for (const source of [PBR_FRAGMENT_SHADER, PBR_FRAGMENT_SHADER_LINEAR]) {
      expect(source).toContain('(vec3(1.0) - F) * (1.0 - metallic)')
      expect(source).toContain('float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;')
      expect(source).toContain('max(length(hv), 1e-5)')
      expect(source).toContain('float roughness = clamp(u_roughness, 0.0, 1.0);')
    }
    for (const source of [PBR_WGSL, PBR_WGSL_OUTPUT]) {
      expect(source).toContain('(vec3<f32>(1.0) - F) * (1.0 - metallic)')
      expect(source).toContain('let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;')
      expect(source).toContain('max(length(hv), 1e-5)')
      expect(source).toContain('let roughness = clamp(u.roughness.x, 0.0, 1.0);')
    }
  })

  it('transforms normals by the inverse transpose in both vertex shaders', () => {
    expect(PBR_VERTEX_SHADER).toContain('transpose(inverse(mat3(u_model)))')
    expect(PBR_WGSL).toContain('fn pbrNormalMatrix')
    expect(PBR_WGSL).toContain('pbrNormalMatrix(mat3x3<f32>(u.model[0].xyz, u.model[1].xyz, u.model[2].xyz))')
  })
})

describe('PBR output colour management (L-07 / ADV-08)', () => {
  it('routes the default GLSL shader through sceneOutput with tonemap/sRGB controls', () => {
    expect(PBR_FRAGMENT_SHADER).toBe(PBR_FRAGMENT_SHADER_OUTPUT)
    expect(PBR_FRAGMENT_SHADER).toContain('sceneOutput(color, v_fogDepth)')
    expect(PBR_FRAGMENT_SHADER).toContain('u_useTonemap')
    expect(PBR_FRAGMENT_SHADER).toContain('u_srgbOut')
    expect(PBR_FRAGMENT_SHADER).toContain('u_fogColor')
  })

  it('offers a linear-HDR variant for post-processing pipelines', () => {
    expect(PBR_FRAGMENT_SHADER_LINEAR).not.toContain('sceneOutput(')
    expect(PBR_FRAGMENT_SHADER_LINEAR).toContain('fragColor = vec4(color, 1.0);')
  })

  it('provides an output-managed WGSL twin and keeps the raw layout variants', () => {
    expect(PBR_WGSL).not.toContain('pbrSceneOutput')
    expect(PBR_WGSL_OUTPUT).toContain('fn pbrSceneOutput')
    expect(PBR_WGSL_OUTPUT).toContain('u.srgbOut.x')
    expect(PBR_WGSL_OUTPUT).toContain('u.useTonemap.x')
    expect(PBR_WGSL_OUTPUT).toContain('pbrSceneOutput(color, v.fogDepth)')
  })
})
