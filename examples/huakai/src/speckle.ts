/**
 * The world-space surface-grain texture the original generates at startup.
 *
 * A 128×128 RGBA noise bitmap: R and G are uniform noise, B is mostly 128 with
 * a 5.3% chance of a bright speck, A is opaque. The renderer samples it at two
 * scales and modulates the albedo (see the `speckle` render option).
 */

export function createSpeckleTexture(): HTMLCanvasElement {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(size, size)
  let seed = 43
  const rnd = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = rnd() * 255
    img.data[i + 1] = rnd() * 255
    img.data[i + 2] = rnd() < 0.053 ? rnd() * 253 : 128
    img.data[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}
