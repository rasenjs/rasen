/**
 * Procedural sprite textures.
 *
 * The original game has no image assets — every surface is a flat colour on a
 * primitive. The glow sprites below keep that property: they are computed once
 * into a canvas at boot, so the fireball halo, the lantern bloom and the ember
 * sparkle all come from maths rather than a download.
 */

/** A canvas of the given size, painted by `paint(x, y) -> [r, g, b, a]`. */
function paint(
  size: number,
  paint: (x: number, y: number) => [number, number, number, number],
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(size, size)
  const data = image.data
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = paint(x, y)
      const i = (y * size + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = a
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}

/**
 * A soft round glow: white core, quadratic falloff, transparent rim.
 *
 * Drawn with additive blending it reads as light rather than as a sprite, which
 * is what makes the fireball and the lanterns feel lit.
 */
export function createGlowTexture(
  r = 255,
  g = 255,
  b = 255,
  size = 128,
): HTMLCanvasElement {
  const half = size / 2
  return paint(size, (x, y) => {
    const dx = (x + 0.5 - half) / half
    const dy = (y + 0.5 - half) / half
    const d = Math.min(1, Math.hypot(dx, dy))
    // `(1 - d²)²` keeps the centre solid and the edge perfectly smooth.
    const falloff = (1 - d * d) * (1 - d * d)
    return [r, g, b, Math.round(falloff * 255)]
  })
}

/**
 * A flame tongue: a teardrop that is wide and bright at the bottom and tapers
 * to nothing at the top. Used for the fireball's trail.
 */
export function createFlameTexture(size = 128): HTMLCanvasElement {
  const half = size / 2
  return paint(size, (x, y) => {
    // v = 0 at the bottom (bright, wide), 1 at the top (tapered).
    const v = (y + 0.5) / size
    const u = (x + 0.5 - half) / half
    // The tongue narrows as it rises, and its centre drifts slightly.
    const width = 0.92 * (1 - v) ** 0.75
    const drift = 0.12 * v * v
    const d = Math.abs(u - drift) / Math.max(width, 1e-4)
    const across = Math.max(0, 1 - d * d)
    const along = Math.max(0, 1 - v) ** 0.6
    const alpha = across * across * along
    // Hot white-yellow at the base, deep orange at the tip.
    const r = 255
    const g = Math.round(120 + 135 * (1 - v))
    const b = Math.round(40 + 150 * (1 - v) ** 3)
    return [r, g, b, Math.round(alpha * 255)]
  })
}

/** Deterministic 2D hash in 0..1 — the noise the wood grain is built from. */
function hash2(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth value noise — bilinear over the hash lattice. */
export function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
}

/**
 * Wood grain, as a near-white modulation map.
 *
 * The renderer multiplies the texture by the vertex colour, so the texture only
 * has to carry the GRAIN — the plank palette stays in the geometry. That is why
 * one map can dress the deck, the rails and the torii posts without any of them
 * losing their own colour.
 *
 * What makes it read as wood rather than as stripes:
 *
 *  - the growth rings are a SINE OF A WARPED COORDINATE, and the warp has a
 *    high-frequency octave whose amplitude is about one ring — so individual
 *    lines wobble, merge and split instead of marching in step;
 *  - a slow "streak" octave varies the tone ALONG the grain, so a plank is not
 *    uniformly dark end to end;
 *  - fine fibre is stretched along the grain (high frequency across, low along);
 *  - a few knots bend the rings around them.
 *
 * Grain runs along U; one UV tile is 2 world units (see `MeshBuilder`).
 */
export function createWoodTexture(size = 512): HTMLCanvasElement {
  /** Fractal noise: three octaves, each half the amplitude of the last. */
  const fbm = (x: number, y: number): number =>
    valueNoise(x, y) * 0.55 + valueNoise(x * 2.1, y * 2.1) * 0.3 + valueNoise(x * 4.3, y * 4.3) * 0.15

  // Knots, placed once so the map is deterministic.
  const knots = Array.from({ length: 4 }, (_, i) => ({
    u: hash2(i * 7 + 1, 3),
    v: hash2(i * 11 + 5, 9),
    r: 0.03 + hash2(i * 13 + 2, 17) * 0.04,
  }))

  return paint(size, (x, y) => {
    const u = (x + 0.5) / size
    const v = (y + 0.5) / size

    // Across-grain coordinate, warped at two scales. The fine octave is what
    // breaks the "corduroy" look: its amplitude is ~1 ring, so neighbouring
    // lines drift in and out of phase.
    const warp =
      fbm(u * 1.6, v * 1.6) * 11 +
      fbm(u * 9, v * 9) * 4.5 +
      fbm(u * 34, v * 34) * 2.2 +
      fbm(u * 90, v * 90) * 0.8
    const phase = v * 72 + warp
    // Sharp dark line, wide light body — the profile of a growth ring.
    const ring = Math.pow(Math.abs(Math.sin(phase * Math.PI)), 0.6)

    // Tone along the grain: slow, so a plank varies end to end.
    const streak =
      fbm(u * 0.7, v * 2.6) * 0.45 +
      fbm(u * 2.4, v * 1.1) * 0.3 +
      fbm(u * 3.2, v * 9) * 0.25
    // Fibre: stretched along U (the grain direction).
    const fibre = valueNoise(u * 26, v * 340) * 0.5 + valueNoise(u * 90, v * 700) * 0.5

    let shade = 0.4 + 0.36 * ring + 0.26 * streak + 0.08 * fibre

    // Knots: rings that bend the grain around a dark core.
    for (const k of knots) {
      const d = Math.hypot(u - k.u, v - k.v)
      if (d < k.r * 3.4) {
        const ring2 = Math.cos((d / k.r) * Math.PI * 2.2) * 0.5 + 0.5
        const core = Math.max(0, 1 - d / (k.r * 0.5))
        shade *= 1 - 0.18 * ring2 * Math.max(0, 1 - d / (k.r * 3.4)) - 0.3 * core
      }
    }

    shade = Math.max(0.1, Math.min(1, shade))
    return [
      Math.round(255 * shade),
      Math.round(255 * shade * 0.955),
      Math.round(255 * shade * 0.885),
      255,
    ]
  })
}
