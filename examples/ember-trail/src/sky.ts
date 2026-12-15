/**
 * Sky texture — the original's sky shader baked into an equirectangular
 * canvas.
 *
 * The original draws a gradient sphere with a sun disc and glow in a custom
 * fragment shader. Rasen's `<skybox>` samples a panorama, so the same function
 * is evaluated once per texel here. The sphere's UV mapping is
 * `theta = (u + 0.25) * 2π`, `phi = v * π`, which is inverted below to get the
 * view direction for each texel.
 */

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function createSkyTexture(width = 1024, height = 512): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(width, height)
  const data = image.data

  // Sun direction, matching the original's normalize(-.24, .155, -1).
  const sunLen = Math.hypot(-0.24, 0.155, -1)
  const sunX = -0.24 / sunLen
  const sunY = 0.155 / sunLen
  const sunZ = -1 / sunLen

  const cosTheta = new Float32Array(width)
  const sinTheta = new Float32Array(width)
  for (let x = 0; x < width; x++) {
    const theta = ((x / (width - 1)) + 0.25) * Math.PI * 2
    cosTheta[x] = Math.cos(theta)
    sinTheta[x] = Math.sin(theta)
  }

  for (let y = 0; y < height; y++) {
    const phi = (y / (height - 1)) * Math.PI
    const sinPhi = Math.sin(phi)
    const cosPhi = Math.cos(phi)
    for (let x = 0; x < width; x++) {
      const dx = -sinPhi * cosTheta[x]
      const dy = cosPhi
      const dz = sinPhi * sinTheta[x]

      // Horizon → red → purple, exactly the original's two mixes.
      const s1 = smoothstep(-0.03, 0.29, dy)
      let r = 1
      let g = lerp(0.78, 0.385, s1)
      let b = lerp(0.48, 0.32, s1)
      const s2 = smoothstep(0.23, 0.68, dy)
      r = lerp(r, 0.31, s2)
      g = lerp(g, 0.18, s2)
      b = lerp(b, 0.47, s2)

      // Sun glow + disc.
      const dist = Math.hypot(dx - sunX, dy - sunY, dz - sunZ)
      const glow = Math.exp(-6 * dist)
      r += 0.36 * glow
      g += 0.34 * glow
      b += 0.14 * glow
      const disc = 1 - smoothstep(0.092, 0.094, dist)
      r = lerp(r, 1, disc)
      g = lerp(g, 0.99, disc)
      b = lerp(b, 0.81, disc)

      const i = (y * width + x) * 4
      data[i] = Math.round(Math.min(1, r) * 255)
      data[i + 1] = Math.round(Math.min(1, g) * 255)
      data[i + 2] = Math.round(Math.min(1, b) * 255)
      data[i + 3] = 255
    }
  }

  ctx.putImageData(image, 0, 0)
  return canvas
}
