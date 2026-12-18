import { describe, expect, it } from 'vitest'
import {
  SCENE_LIGHTING_GLSL,
  SCENE_LIGHTING_WGSL,
  SCENE_OUTPUT_GLSL,
  SCENE_OUTPUT_WGSL,
  SCENE_SHADOW_GLSL,
  sceneWgsl,
} from './scene'
import { DEFAULT_FRAGMENT_SHADER, DEFAULT_FRAGMENT_SHADER_ES3 } from '../renderer/gl/shader'

describe('scene lighting snippets (L-03)', () => {
  it('uses the same hemisphere + sun formula in GLSL, WGSL and the batch shader', () => {
    expect(SCENE_LIGHTING_GLSL).toContain('uniform vec3 u_ground;')
    expect(SCENE_LIGHTING_GLSL).toContain('uniform float u_sun;')
    expect(SCENE_LIGHTING_GLSL).toContain('mix(u_ground, u_ambient, 0.5 + 0.5 * n.y)')
    expect(SCENE_LIGHTING_GLSL).toContain('albedo * (hemi + u_sun * diff)')
    expect(SCENE_LIGHTING_GLSL).not.toContain('0.8 * diff')

    expect(SCENE_LIGHTING_WGSL).toContain('mix(u.u_ground.xyz, u.u_ambient.xyz, 0.5 + 0.5 * n.y)')
    expect(SCENE_LIGHTING_WGSL).toContain('albedo * (hemi + u.u_sun.x * diff)')

    for (const source of [DEFAULT_FRAGMENT_SHADER, DEFAULT_FRAGMENT_SHADER_ES3]) {
      expect(source).toContain('mix(u_ground, u_ambient, 0.5 + 0.5 * n.y)')
      expect(source).toContain('hemi + u_sun * diff * shadowFactor')
    }
  })
})

describe('scene output snippets (L-02 / L-05)', () => {
  it('gates ACES behind u_useTonemap and u_skipTonemap in both languages', () => {
    for (const source of [SCENE_OUTPUT_GLSL, SCENE_OUTPUT_WGSL]) {
      expect(source).toContain('u_useTonemap')
      expect(source).toContain('u_skipTonemap')
      expect(source).toContain('2.51 * color + 0.03')
      expect(source).toContain('1.0 / 1.15')
    }
    // Mode 2 is linear HDR: the tonemap / output-transfer block is gated off.
    expect(SCENE_OUTPUT_GLSL).toContain('if (u_useTonemap < 1.5)')
    expect(SCENE_OUTPUT_WGSL).toContain('if (u_useTonemap < 1.5)')
    expect(SCENE_OUTPUT_GLSL).toContain('if (u_skipTonemap < 0.5)')
    expect(SCENE_OUTPUT_WGSL).toContain('if (u_skipTonemap < 0.5)')
  })

  it('applies ACES before the clamp and output transfer (L-02)', () => {
    const glslMax = SCENE_OUTPUT_GLSL.indexOf('color = max(color, 0.0)')
    const glslAces = SCENE_OUTPUT_GLSL.indexOf('color = (color * (2.51 * color + 0.03))')
    const glslClamp = SCENE_OUTPUT_GLSL.indexOf('color = clamp(color, 0.0, 1.0)', glslAces)
    const glslOut = SCENE_OUTPUT_GLSL.indexOf('if (u_srgbOut > 0.5)', glslClamp)
    expect(glslMax).toBeGreaterThan(-1)
    expect(glslAces).toBeGreaterThan(glslMax)
    expect(glslClamp).toBeGreaterThan(glslAces)
    expect(glslOut).toBeGreaterThan(glslClamp)

    const wgslMax = SCENE_OUTPUT_WGSL.indexOf('color = max(color, vec3<f32>(0.0))')
    const wgslAces = SCENE_OUTPUT_WGSL.indexOf('color = (color * (2.51 * color + 0.03))')
    const wgslClamp = SCENE_OUTPUT_WGSL.indexOf('color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0))', wgslAces)
    const wgslOut = SCENE_OUTPUT_WGSL.indexOf('if (u.u_srgbOut.x > 0.5)', wgslClamp)
    expect(wgslMax).toBeGreaterThan(-1)
    expect(wgslAces).toBeGreaterThan(wgslMax)
    expect(wgslClamp).toBeGreaterThan(wgslAces)
    expect(wgslOut).toBeGreaterThan(wgslClamp)
  })

  it('appends u_useTonemap and u_skipTonemap to sceneWgsl after u_cameraPos', () => {
    const wgsl = sceneWgsl()
    const block = wgsl.match(/struct MaterialUniforms \{([\s\S]*?)\};/)![1]
    const members = [...block.matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1])
    expect(members).toContain('u_useTonemap')
    expect(members).toContain('u_skipTonemap')
    const camera = members.indexOf('u_cameraPos')
    expect(members.indexOf('u_useTonemap')).toBe(camera + 1)
    expect(members.indexOf('u_skipTonemap')).toBe(camera + 2)
    expect(members.indexOf('u_shadowMatrix')).toBe(camera + 3)
  })
})

describe('scene shadow snippet (L-11 / L-12)', () => {
  it('uses the uploaded shadow map size and rejects negative uvz.z', () => {
    expect(SCENE_SHADOW_GLSL).toContain('uniform vec2 u_shadowMapSize;')
    expect(SCENE_SHADOW_GLSL).toContain('8.0 / max(u_shadowMapSize.x, 1.0)')
    expect(SCENE_SHADOW_GLSL).toContain('uvz.z < 0.0')
  })
  it('rejects negative uvz.z in both batch fragment shaders (L-12)', () => {
    for (const source of [DEFAULT_FRAGMENT_SHADER, DEFAULT_FRAGMENT_SHADER_ES3]) {
      expect(source).toContain('uvz.z >= 0.0 && uvz.z <= 1.0')
    }
  })
})
