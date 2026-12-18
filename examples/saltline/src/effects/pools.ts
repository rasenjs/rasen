/**
 * Debris, shell casing and decal pools — the original's `src/effects/pools.js`.
 *
 * The original renders debris and shells with instanced meshes and decals with
 * a single indexed quad mesh. Here each pool writes a flat triangle list into
 * a per-frame vertex buffer (the material pass has no index buffer), keeping
 * the same physics, lifetimes and atlas layout.
 */

import { sceneWgsl, type RawPixelSource } from '@rasenjs/gfx'
import { createNoise } from './particles.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

// ---------------------------------------------------------------------------
// Decal atlas (the original's `Hb`)
// ---------------------------------------------------------------------------

/** Decal atlas column count. */
export const DECAL_ATLAS_COLS = 4
/** Decal atlas row count. */
export const DECAL_ATLAS_ROWS = 2

/** Atlas frame indices per decal kind. */
export const DECAL_FRAMES: Record<string, number[]> = {
  bullet_metal: [0, 1],
  bullet_concrete: [2, 3],
  bullet_wood: [4],
  scorch: [5],
  soot: [6],
  bullet_glass: [7],
}

/** World-space decal sizes (metres) per decal kind. */
export const DECAL_SIZES: Record<string, number> = {
  bullet_metal: 0.25,
  bullet_concrete: 0.34,
  bullet_wood: 0.24,
  scorch: 2.4,
  soot: 0.3,
  bullet_glass: 0.3,
}

/** Decal atlas textures and frame UV lookup. */
export interface DecalAtlas {
  map: RawPixelSource
  orm: RawPixelSource
  nrm: RawPixelSource
  uv: (frame: number) => [number, number, number, number]
}

function canvasToRaw(canvas: HTMLCanvasElement): RawPixelSource {
  const ctx = canvas.getContext('2d')!
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return {
    width: canvas.width,
    height: canvas.height,
    bytes: new Uint8Array(data.data.buffer.slice(0)),
  }
}

/** Decal atlas: 4×2 frames of bullet holes, scorch, soot and glass (the original's `Hb`). */
/**
 * Paints the decal atlas (bullet holes on metal/concrete/wood/glass, scorch
 * marks and soot) into canvas-backed albedo/ORM/normal textures.
 *
 * @param size Size of one atlas frame in pixels
 */
export function createDecalAtlas(size = 256): DecalAtlas {
  const width = size * DECAL_ATLAS_COLS
  const height = size * DECAL_ATLAS_ROWS
  const mapCanvas = document.createElement('canvas')
  mapCanvas.width = width
  mapCanvas.height = height
  const ormCanvas = document.createElement('canvas')
  ormCanvas.width = width
  ormCanvas.height = height
  const nrmCanvas = document.createElement('canvas')
  nrmCanvas.width = width
  nrmCanvas.height = height
  // Albedo, ORM (G = roughness, B = metalness) and height/normal canvases.
  const mapCtx = mapCanvas.getContext('2d')!
  const ormCtx = ormCanvas.getContext('2d')!
  const normalCtx = nrmCanvas.getContext('2d', { willReadFrequently: true })!

  normalCtx.fillStyle = 'rgb(128,128,128)'
  normalCtx.fillRect(0, 0, width, height)

  const radialHeight = (stops: Array<[number, number]>, radius: number): void => {
    const grad = normalCtx.createRadialGradient(0, 0, 0, 0, 0, radius)
    for (const [stop, value] of stops) grad.addColorStop(stop, `rgb(${value},${value},${value})`)
    normalCtx.fillStyle = grad
    normalCtx.beginPath()
    normalCtx.arc(0, 0, radius, 0, Math.PI * 2)
    normalCtx.fill()
  }

  const random = createNoise(77123).rnd
  ormCtx.fillStyle = 'rgb(0,235,0)'
  ormCtx.fillRect(0, 0, width, height)

  const TAU = Math.PI * 2

  /** Paints a jittered polygon path around the current origin. */

  const polygon = (
    ctx: CanvasRenderingContext2D,
    radius: number,
    jitter: number,
    points = 22,
    squash = 1,
  ): void => {
    ctx.beginPath()
    for (let i = 0; i < points; i++) {
      const angle = (i / points) * TAU
      const rr = radius * (1 + (random() - 0.5) * jitter)
      const x = Math.cos(angle) * rr
      const y = Math.sin(angle) * rr * squash
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
    ctx.closePath()
  }

  /** Draws a jittered radial crack line. */
  const crack = (
    ctx: CanvasRenderingContext2D,
    angle: number,
    r0: number,
    r1: number,
    width: number,
    wobble: number,
    color: string,
  ): void => {
    ctx.beginPath()
    let radius = r0
    let a0 = angle
    ctx.moveTo(Math.cos(a0) * radius, Math.sin(a0) * radius)
    const steps = 5 + Math.floor(random() * 4)
    for (let i = 1; i <= steps; i++) {
      radius = r0 + ((r1 - r0) * i) / steps
      a0 += (random() - 0.5) * wobble
      ctx.lineTo(Math.cos(a0) * radius, Math.sin(a0) * radius)
    }
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke()
  }

  /** Runs `draw` clipped and translated to the given atlas frame. */
  const frame = (index: number, draw: (half: number) => void): void => {
    const cx = ((index % DECAL_ATLAS_COLS) + 0.5) * size
    const cy = (Math.floor(index / DECAL_ATLAS_COLS) + 0.5) * size
    const half = size / 2
    for (const ctx of [mapCtx, ormCtx, normalCtx]) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(cx - half, cy - half, size, size)
      ctx.clip()
      ctx.translate(cx, cy)
    }
    draw(half)
    mapCtx.restore()
    ormCtx.restore()
    normalCtx.restore()
  }

  const radial = (
    ctx: CanvasRenderingContext2D,
    r0: number,
    r1: number,
    stops: Array<[number, string]>,
  ): CanvasGradient => {
    const grad = ctx.createRadialGradient(0, 0, r0, 0, 0, r1)
    for (const [stop, color] of stops) grad.addColorStop(stop, color)
    return grad
  }

  // Bullet hole in metal: torn petals, shards and a dark centre hole.
  for (const index of DECAL_FRAMES.bullet_metal) {
    frame(index, (halfSize) => {
      mapCtx.fillStyle = radial(mapCtx, halfSize * 0.1, halfSize * 0.6, [
        [0, 'rgba(14,13,12,0.4)'],
        [0.5, 'rgba(18,17,16,0.14)'],
        [1, 'rgba(20,20,20,0)'],
      ])
      mapCtx.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize)
      const cracks = 6 + Math.floor(random() * 5)
      for (let i = 0; i < cracks; i++) {
        const angle = random() * TAU
        crack(mapCtx, angle, halfSize * 0.2, halfSize * (0.38 + random() * 0.45), 0.3, 0.8 + random(), 'rgba(8,8,8,0.55)')
      }
      const w = halfSize * (0.24 + random() * 0.08)
      const squash = 0.7 + random() * 0.5
      const rot = random() * TAU
      const petal = (
        tx: number,
        ty: number,
        radius: number,
        angle: number,
        jitter: number,
        points: number,
      ): void => {
        for (const ctx of [mapCtx, ormCtx]) {
          ctx.save()
          ctx.translate(tx, ty)
          ctx.rotate(angle)
        }
        const radii: number[] = []
        for (let i = 0; i < points; i++) radii.push(1 + (random() - 0.5) * jitter)
        const path = (ctx: CanvasRenderingContext2D, scale: number): void => {
          ctx.beginPath()
          for (let i = 0; i < points; i++) {
            const ang = (i / points) * TAU
            const rr = radius * radii[i] * scale
            const x = Math.cos(ang) * rr
            const y = Math.sin(ang) * rr * squash
            if (i) ctx.lineTo(x, y)
            else ctx.moveTo(x, y)
          }
          ctx.closePath()
        }
        path(mapCtx, 1)
        mapCtx.lineJoin = 'miter'
        mapCtx.strokeStyle = 'rgba(92,54,36,0.95)'
        mapCtx.lineWidth = Math.max(1.5, radius * 0.14)
        mapCtx.stroke()
        const shade = 150 + Math.floor(random() * 50)
        path(mapCtx, 1)
        mapCtx.fillStyle = radial(mapCtx, 0, radius * 1.2, [
          [0, `rgb(${shade - 30},${shade - 26},${shade - 20})`],
          [0.7, `rgb(${shade + 30},${shade + 33},${shade + 36})`],
          [1, `rgb(${shade},${shade + 3},${shade + 6})`],
        ])
        mapCtx.fill()
        path(ormCtx, 1)
        ormCtx.fillStyle = 'rgb(0,85,255)'
        ormCtx.fill()
        mapCtx.restore()
        ormCtx.restore()
      }
      petal(0, 0, w, rot, 0.75, 11)
      const petals = 2 + Math.floor(random() * 4)
      for (let i = 0; i < petals; i++) {
        const angle = random() * TAU
        const dist = w * (1 + random() * 0.7)
        petal(
          Math.cos(angle) * dist,
          Math.sin(angle) * dist,
          w * (0.15 + random() * 0.3),
          random() * TAU,
          0.8,
          7,
        )
      }
      for (let i = 0; i < 9; i++) {
        const angle = random() * TAU
        const r0 = w * 0.3
        const r1 = w * (0.6 + random() * 0.3)
        mapCtx.beginPath()
        mapCtx.moveTo(Math.cos(angle) * r0, Math.sin(angle) * r0)
        mapCtx.lineTo(Math.cos(angle + 0.1) * r1, Math.sin(angle + 0.1) * r1)
        mapCtx.strokeStyle = random() < 0.5 ? 'rgba(245,246,248,0.7)' : 'rgba(70,72,76,0.5)'
        mapCtx.lineWidth = 0.8
        mapCtx.stroke()
      }
      const q = halfSize * (0.1 + random() * 0.025)
      const shards = 8 + Math.floor(random() * 5)
      for (let i = 0; i < shards; i++) {
        if (random() < 0.15) continue
        const angle = ((i + (random() - 0.5) * 0.6) / shards) * TAU
        const r1 = q * (1.25 + random() * 0.9)
        const spread = 0.16 + random() * 0.16
        const shade = 205 + Math.floor(random() * 50)
        mapCtx.beginPath()
        mapCtx.moveTo(Math.cos(angle - spread) * q * 0.9, Math.sin(angle - spread) * q * 0.9)
        mapCtx.lineTo(Math.cos(angle) * r1, Math.sin(angle) * r1)
        mapCtx.lineTo(Math.cos(angle + spread) * q * 0.9, Math.sin(angle + spread) * q * 0.9)
        mapCtx.closePath()
        mapCtx.fillStyle = `rgb(${shade},${shade},${Math.min(255, shade + 4)})`
        mapCtx.fill()
        mapCtx.strokeStyle = 'rgba(40,40,42,0.6)'
        mapCtx.lineWidth = 0.7
        mapCtx.stroke()
      }
      ormCtx.beginPath()
      ormCtx.arc(0, 0, q * 1.8, 0, TAU)
      ormCtx.fillStyle = 'rgb(0,60,255)'
      ormCtx.fill()
      polygon(mapCtx, q, 0.3, 11)
      mapCtx.fillStyle = radial(mapCtx, 0, q, [
        [0, '#000000'],
        [0.8, '#040404'],
        [1, '#141414'],
      ])
      mapCtx.fill()
      radialHeight(
        [
          [0, 0],
          [0.26, 10],
          [0.36, 240],
          [0.5, 200],
          [0.62, 100],
          [1, 128],
        ],
        q * 3.4,
      )
      polygon(ormCtx, q, 0.1, 11)
      ormCtx.fillStyle = 'rgb(0,250,0)'
      ormCtx.fill()
    })
  }

  // Bullet hole in concrete: pale chipped crater with radial cracks.
  for (const index of DECAL_FRAMES.bullet_concrete) {
    frame(index, (halfSize) => {
      mapCtx.fillStyle = radial(mapCtx, halfSize * 0.2, halfSize * 0.9, [
        [0, 'rgba(186,180,168,0.22)'],
        [0.6, 'rgba(180,175,165,0.07)'],
        [1, 'rgba(170,165,155,0)'],
      ])
      mapCtx.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize)
      const cracks = 4 + Math.floor(random() * 4)
      for (let i = 0; i < cracks; i++) {
        const angle = random() * TAU
        const r1 = halfSize * (0.5 + random() * 0.42)
        crack(mapCtx, angle, halfSize * 0.25, r1, 0.35, 1.3 + random() * 1.3, 'rgba(20,19,18,0.75)')
        if (random() < 0.5) {
          crack(
            mapCtx,
            angle + (random() - 0.5) * 0.6,
            r1 * 0.7,
            r1 * 1.05,
            0.6,
            0.9,
            'rgba(20,19,18,0.5)',
          )
        }
      }
      const w = halfSize * (0.33 + random() * 0.09)
      const points = 12
      const radii: number[] = []
      for (let i = 0; i < points; i++) radii.push(1 + (random() - 0.5) * 0.6)
      const chip = (
        ctx: CanvasRenderingContext2D,
        scale: number,
        ox: number,
        oy: number,
      ): void => {
        ctx.beginPath()
        for (let i = 0; i < points; i++) {
          const angle = (i / points) * TAU
          const rr = w * radii[i] * scale
          const x = Math.cos(angle) * rr + ox
          const y = Math.sin(angle) * rr + oy
          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }
        ctx.closePath()
      }
      chip(mapCtx, 1.05, 1.5, 1.5)
      mapCtx.fillStyle = 'rgba(22,21,20,0.8)'
      mapCtx.fill()
      chip(mapCtx, 1, 0, 0)
      mapCtx.fillStyle = radial(mapCtx, w * 0.1, w * 1.1, [
        [0, '#35332f'],
        [0.4, '#6f6b63'],
        [0.8, '#8f8b82'],
        [1, '#9a968c'],
      ])
      mapCtx.fill()
      chip(mapCtx, 0.97, -1, -1)
      mapCtx.strokeStyle = 'rgba(206,201,190,0.55)'
      mapCtx.lineWidth = 1.2
      mapCtx.stroke()
      for (let i = 0; i < 6; i++) {
        const angle = random() * TAU
        crack(mapCtx, angle, w * 0.2, w * 0.9, 0.5, 1, 'rgba(28,27,25,0.5)')
      }
      for (let i = 0; i < 60; i++) {
        const angle = random() * TAU
        const dist = Math.sqrt(random()) * w * 0.85
        mapCtx.fillStyle = random() < 0.55 ? 'rgba(36,34,32,0.6)' : 'rgba(196,191,180,0.6)'
        mapCtx.beginPath()
        mapCtx.arc(Math.cos(angle) * dist, Math.sin(angle) * dist, 0.7 + random() * 2, 0, TAU)
        mapCtx.fill()
      }
      polygon(mapCtx, w * 0.3, 0.45, 9)
      mapCtx.fillStyle = radial(mapCtx, 0, w * 0.33, [
        [0, '#060606'],
        [0.7, '#161514'],
        [1, '#2c2a27'],
      ])
      mapCtx.fill()
      radialHeight(
        [
          [0, 0],
          [0.24, 20],
          [0.3, 70],
          [0.8, 112],
          [0.88, 150],
          [1, 128],
        ],
        w * 1.15,
      )
      for (let i = 0; i < 22; i++) {
        const angle = random() * TAU
        const dist = w * (1.15 + random() * 1.3)
        mapCtx.fillStyle = random() < 0.5 ? 'rgba(190,185,175,0.45)' : 'rgba(30,29,27,0.45)'
        mapCtx.beginPath()
        mapCtx.arc(Math.cos(angle) * dist, Math.sin(angle) * dist, 0.6 + random() * 1.6, 0, TAU)
        mapCtx.fill()
      }
    })
  }

  // Bullet hole in wood: splintered grain and a dark centre.
  for (const index of DECAL_FRAMES.bullet_wood) {
    frame(index, (halfSize) => {
      polygon(mapCtx, halfSize * 0.27, 0.7, 11, 1.45)
      mapCtx.fillStyle = 'rgba(206,182,140,0.85)'
      mapCtx.fill()
      for (let i = 0; i < 46; i++) {
        const x = (random() - 0.5) * halfSize * 0.62
        const len = halfSize * (0.25 + random() * 0.6) * (1 - Math.abs(x) / (halfSize * 0.4))
        const z = (random() - 0.5) * halfSize * 0.2
        mapCtx.beginPath()
        mapCtx.moveTo(x, z - len)
        mapCtx.lineTo(x + (random() - 0.5) * 5, z + len)
        mapCtx.strokeStyle = random() < 0.5 ? 'rgba(236,216,172,0.85)' : 'rgba(88,62,38,0.7)'
        mapCtx.lineWidth = 0.8 + random() * 2.2
        mapCtx.stroke()
      }
      polygon(mapCtx, halfSize * 0.1, 0.5, 9, 1.1)
      mapCtx.fillStyle = radial(mapCtx, 0, halfSize * 0.12, [
        [0, '#050403'],
        [0.8, '#140f0a'],
        [1, '#3a2a1a'],
      ])
      mapCtx.fill()
      radialHeight(
        [
          [0, 0],
          [0.5, 30],
          [0.8, 140],
          [1, 128],
        ],
        halfSize * 0.17,
      )
    })
  }

  // Scorch mark: radial burns and soot speckles.
  for (const index of DECAL_FRAMES.scorch) {
    frame(index, (halfSize) => {
      mapCtx.fillStyle = radial(mapCtx, 0, halfSize * 0.98, [
        [0, 'rgba(6,5,5,0.92)'],
        [0.3, 'rgba(10,9,8,0.85)'],
        [0.55, 'rgba(22,18,15,0.5)'],
        [0.8, 'rgba(30,24,20,0.16)'],
        [1, 'rgba(30,24,20,0)'],
      ])
      mapCtx.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize)
      for (let i = 0; i < 90; i++) {
        const angle = random() * TAU
        const r0 = halfSize * (0.1 + random() * 0.3)
        const r1 = halfSize * (0.5 + random() * 0.46)
        mapCtx.beginPath()
        mapCtx.moveTo(Math.cos(angle - 0.03) * r0, Math.sin(angle - 0.03) * r0)
        mapCtx.lineTo(Math.cos(angle) * r1, Math.sin(angle) * r1)
        mapCtx.lineTo(Math.cos(angle + 0.03) * r0, Math.sin(angle + 0.03) * r0)
        mapCtx.closePath()
        mapCtx.fillStyle = `rgba(8,7,6,${0.12 + random() * 0.3})`
        mapCtx.fill()
      }
      for (let i = 0; i < 60; i++) {
        const angle = random() * TAU
        const dist = halfSize * (0.15 + random() * 0.6)
        mapCtx.fillStyle = random() < 0.3 ? 'rgba(150,140,128,0.25)' : 'rgba(0,0,0,0.4)'
        mapCtx.beginPath()
        mapCtx.arc(Math.cos(angle) * dist, Math.sin(angle) * dist, 1 + random() * 4, 0, TAU)
        mapCtx.fill()
      }
    })
  }

  // Soot smudge: overlapping soft radial blobs.
  for (const index of DECAL_FRAMES.soot) {
    frame(index, (halfSize) => {
      for (let i = 0; i < 14; i++) {
        const angle = random() * TAU
        const dist = random() * halfSize * 0.3
        const radius = halfSize * (0.15 + random() * 0.3)
        const x = Math.cos(angle) * dist
        const y = Math.sin(angle) * dist
        const grad = mapCtx.createRadialGradient(x, y, 0, x, y, radius)
        grad.addColorStop(0, 'rgba(8,8,8,0.4)')
        grad.addColorStop(1, 'rgba(8,8,8,0)')
        mapCtx.fillStyle = grad
        mapCtx.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize)
      }
      polygon(mapCtx, halfSize * 0.1, 0.4, 12)
      mapCtx.fillStyle = 'rgba(0,0,0,0.9)'
      mapCtx.fill()
    })
  }

  // Bullet hole in glass: bright radial cracks and concentric rings.
  for (const index of DECAL_FRAMES.bullet_glass) {
    frame(index, (halfSize) => {
      mapCtx.fillStyle = radial(mapCtx, 0, halfSize * 0.5, [
        [0, 'rgba(235,240,242,0.55)'],
        [1, 'rgba(235,240,242,0)'],
      ])
      mapCtx.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize)
      for (let i = 0; i < 13; i++) {
        const angle = ((i + random() * 0.6) / 13) * TAU
        crack(mapCtx, angle, halfSize * 0.07, halfSize * (0.5 + random() * 0.45), 0.12, 0.9 + random(), 'rgba(240,246,248,0.85)')
      }
      for (let i = 0; i < 3; i++) {
        const radius = halfSize * (0.2 + i * 0.17 + random() * 0.05)
        for (let j = 0; j < 9; j++) {
          if (random() < 0.45) continue
          const angle = (j / 9) * TAU
          mapCtx.beginPath()
          mapCtx.arc(0, 0, radius, angle, angle + 0.5)
          mapCtx.strokeStyle = 'rgba(240,246,248,0.6)'
          mapCtx.lineWidth = 1
          mapCtx.stroke()
        }
      }
      polygon(mapCtx, halfSize * 0.07, 0.3, 10)
      mapCtx.fillStyle = '#060606'
      mapCtx.fill()
    })
  }

  const map = canvasToRaw(mapCanvas)
  const orm = canvasToRaw(ormCanvas)

  let nrm: RawPixelSource
  try {
    const src = normalCtx.getImageData(0, 0, width, height)
    const data = src.data
    const out = new Uint8Array(width * height * 4)
    const scale = 5 / 255
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - 1) * width
      const y1 = Math.min(height - 1, y + 1) * width
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - 1)
        const x1 = Math.min(width - 1, x + 1)
        const dx = (data[(y * width + x1) * 4] - data[(y * width + x0) * 4]) * scale
        const dy = (data[(y1 + x) * 4] - data[(y0 + x) * 4]) * scale
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1)
        const o = (y * width + x) * 4
        out[o] = (-dx * inv * 0.5 + 0.5) * 255
        out[o + 1] = (dy * inv * 0.5 + 0.5) * 255
        out[o + 2] = (inv * 0.5 + 0.5) * 255
        out[o + 3] = 255
      }
    }
    nrm = { width, height, bytes: out }
  } catch {
    const flat = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      flat[i * 4] = 128
      flat[i * 4 + 1] = 128
      flat[i * 4 + 2] = 255
      flat[i * 4 + 3] = 255
    }
    nrm = { width, height, bytes: flat }
  }

  const inset = 2 / size
  // The original's CanvasTexture has flipY enabled; gfx uploads raw pixels
  // without flipping, so the V coordinates are inverted here to sample the
  // same canvas rows.
  const uv = (frameIndex: number): [number, number, number, number] => {
    const col = frameIndex % DECAL_ATLAS_COLS
    const row = Math.floor(frameIndex / DECAL_ATLAS_COLS)
    return [
      (col + inset) / DECAL_ATLAS_COLS,
      (row + 1 - inset) / DECAL_ATLAS_ROWS,
      (col + 1 - inset) / DECAL_ATLAS_COLS,
      (row + inset) / DECAL_ATLAS_ROWS,
    ]
  }

  return { map, orm, nrm, uv }
}

// ---------------------------------------------------------------------------
// Simple lit geometry batch (debris + shells)
// ---------------------------------------------------------------------------

/** Floats per simple-lit vertex: position(3) + normal(3) + colour(3). */
export const SIMPLE_LIT_STRIDE = 9

/** Vertex attributes of the simple-lit shader. */
export const SIMPLE_LIT_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_color', components: 3 },
] as const

/** Uniforms of the simple-lit shader. */
export const SIMPLE_LIT_UNIFORMS = [
  { name: 'uSun', type: 'vec3' as const },
  { name: 'uSunDir', type: 'vec3' as const },
  { name: 'uAmbLo', type: 'vec3' as const },
  { name: 'uAmbHi', type: 'vec3' as const },
  { name: 'uSpec', type: 'float' as const },
  { name: 'uExposure', type: 'float' as const },
  { name: 'uTonemap', type: 'float' as const },
]

/** GLSL ES 3.00 vertex shader for debris and shells. */
export const SIMPLE_LIT_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec3 a_color;
uniform mat4 u_viewProj;
out vec3 vNormal;
out vec3 vColor;
out vec3 vWorldPos;
void main() {
  vNormal = a_normal;
  vColor = a_color;
  vWorldPos = a_position;
  gl_Position = u_viewProj * vec4(a_position, 1.0);
}`

/** GLSL ES 3.00 fragment shader for debris and shells. */
export const SIMPLE_LIT_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vColor;
in vec3 vWorldPos;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uAmbLo;
uniform vec3 uAmbHi;
uniform vec3 u_cameraPos;
uniform float uSpec;
uniform float uExposure;
uniform float uTonemap;
out vec4 fragColor;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(u_cameraPos - vWorldPos);
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 amb = mix(uAmbLo, uAmbHi, N.y * 0.5 + 0.5);
  vec3 col = vColor * (amb + uSun * ndl);
  if (uSpec > 0.0) {
    vec3 H = normalize(uSunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * uSpec;
    col += uSun * spec * vColor;
  }
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, 1.0);
}`

/** WGSL twin of the simple-lit shader module. */
export const SIMPLE_LIT_WGSL = wgsl`
${sceneWgsl(wgsl`
  uSun: vec4<f32>,
  uSunDir: vec4<f32>,
  uAmbLo: vec4<f32>,
  uAmbHi: vec4<f32>,
  uSpec: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`)}

struct SimpleLitIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_color: vec3<f32>,
};

struct SimpleLitOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vColor: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

@vertex fn vertexMain(input: SimpleLitIn) -> SimpleLitOut {
  var out: SimpleLitOut;
  out.vNormal = input.a_normal;
  out.vColor = input.a_color;
  out.vWorldPos = input.a_position;
  out.position = u.u_viewProj * vec4<f32>(input.a_position, 1.0);
  return out;
}

struct SimpleLitFsIn {
  @location(0) vNormal: vec3<f32>,
  @location(1) vColor: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment fn fragmentMain(input: SimpleLitFsIn) -> @location(0) vec4<f32> {
  let N = normalize(input.vNormal);
  let V = normalize(u.u_cameraPos.xyz - input.vWorldPos);
  let ndl = max(dot(N, u.uSunDir.xyz), 0.0);
  let amb = mix(u.uAmbLo.xyz, u.uAmbHi.xyz, N.y * 0.5 + 0.5);
  var col = input.vColor * (amb + u.uSun.xyz * ndl);
  if (u.uSpec.x > 0.0) {
    let H = normalize(u.uSunDir.xyz + V);
    let spec = pow(max(dot(N, H), 0.0), 48.0) * u.uSpec.x;
    col = col + u.uSun.xyz * spec * input.vColor;
  }
  if (u.uTonemap.x > 0.5) {
    col = aces(col * u.uExposure.x);
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, 1.0);
}
`

/** Accumulates flat per-frame debris/shell vertices. */
export class SimpleLitBatch {
  readonly cap: number
  readonly data: Float32Array
  n = 0

  constructor(cap: number) {
    this.cap = cap
    this.data = new Float32Array(cap * SIMPLE_LIT_STRIDE)
  }

  /** Resets the batch for a new frame. */
  begin(): void {
    this.n = 0
  }

  /** Appends one lit vertex; returns false when the batch is full. */
  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number,
  ): boolean {
    if (this.n >= this.cap) return false
    const o = this.n * SIMPLE_LIT_STRIDE
    const d = this.data
    d[o] = px
    d[o + 1] = py
    d[o + 2] = pz
    d[o + 3] = nx
    d[o + 4] = ny
    d[o + 5] = nz
    d[o + 6] = r
    d[o + 7] = g
    d[o + 8] = b
    this.n++
    return true
  }

  /** Returns the populated subarray of vertex data. */
  end(): Float32Array {
    return this.data.subarray(0, this.n * SIMPLE_LIT_STRIDE)
  }
}

// ---------------------------------------------------------------------------
// Debris mesh (the original's `XR`)
// ---------------------------------------------------------------------------

interface SimpleMesh {
  positions: Float32Array
  normals: Float32Array
}

function createDebrisMesh(): SimpleMesh {
  const faces: Array<{
    o: [number, number, number]
    u: [number, number, number]
    v: [number, number, number]
    su: number
    sv: number
  }> = [
    { o: [0.5, -0.5, 0.5], u: [0, 0, -1], v: [0, 1, 0], su: 2, sv: 1 },
    { o: [-0.5, -0.5, -0.5], u: [0, 0, 1], v: [0, 1, 0], su: 2, sv: 1 },
    { o: [-0.5, 0.5, 0.5], u: [1, 0, 0], v: [0, 0, -1], su: 2, sv: 2 },
    { o: [-0.5, -0.5, -0.5], u: [1, 0, 0], v: [0, 0, 1], su: 2, sv: 2 },
    { o: [-0.5, -0.5, 0.5], u: [1, 0, 0], v: [0, 1, 0], su: 2, sv: 1 },
    { o: [0.5, -0.5, -0.5], u: [-1, 0, 0], v: [0, 1, 0], su: 2, sv: 1 },
  ]
  let seed = 1234.5
  const rnd = (): number => {
    seed = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
    seed -= Math.floor(seed)
    return seed
  }
  const cache = new Map<string, [number, number, number]>()
  const deform = (x: number, y: number, z: number): [number, number, number] => {
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`
    let out = cache.get(key)
    if (!out) {
      let l = x
      let c = y
      let u = z
      const f = Math.abs(l) > 0.49 && Math.abs(u) > 0.49 ? 0.72 + rnd() * 0.2 : 1
      l = l * f + (rnd() - 0.5) * 0.14
      u = u * f + (rnd() - 0.5) * 0.14
      c = c * (0.8 + rnd() * 0.3) + (rnd() - 0.5) * 0.1
      out = [l, c, u]
      cache.set(key, out)
    }
    return out
  }
  const positions: number[] = []
  for (const face of faces) {
    const grid: Array<[number, number, number]> = []
    for (let j = 0; j <= face.sv; j++) {
      for (let i = 0; i <= face.su; i++) {
        const fu = i / face.su
        const fv = j / face.sv
        const x = face.o[0] + face.u[0] * fu + face.v[0] * fv
        const y = face.o[1] + face.u[1] * fu + face.v[1] * fv
        const z = face.o[2] + face.u[2] * fu + face.v[2] * fv
        grid.push(deform(x, y, z))
      }
    }
    const at = (i: number, j: number): [number, number, number] => grid[j * (face.su + 1) + i]
    for (let j = 0; j < face.sv; j++) {
      for (let i = 0; i < face.su; i++) {
        const a = at(i, j)
        const b = at(i + 1, j)
        const c = at(i + 1, j + 1)
        const d = at(i, j + 1)
        positions.push(...a, ...b, ...c, ...a, ...c, ...d)
      }
    }
  }
  const count = positions.length / 3
  const pos = new Float32Array(positions)
  const nor = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 3) {
    const ax = pos[i * 3]
    const ay = pos[i * 3 + 1]
    const az = pos[i * 3 + 2]
    const bx = pos[(i + 1) * 3]
    const by = pos[(i + 1) * 3 + 1]
    const bz = pos[(i + 1) * 3 + 2]
    const cx = pos[(i + 2) * 3]
    const cy = pos[(i + 2) * 3 + 1]
    const cz = pos[(i + 2) * 3 + 2]
    const e1x = bx - ax
    const e1y = by - ay
    const e1z = bz - az
    const e2x = cx - ax
    const e2y = cy - ay
    const e2z = cz - az
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    for (let k = 0; k < 3; k++) {
      nor[(i + k) * 3] = nx
      nor[(i + k) * 3 + 1] = ny
      nor[(i + k) * 3 + 2] = nz
    }
  }
  return { positions: pos, normals: nor }
}

const DEBRIS_MESH = createDebrisMesh()

// ---------------------------------------------------------------------------
// Debris pool (the original's `$1`)
// ---------------------------------------------------------------------------

/** Pool of tumbling debris chunks (the original's `$1`). */
export class DebrisPool {
  readonly cap: number
  next = 0
  live = 0
  readonly px: Float32Array
  readonly py: Float32Array
  readonly pz: Float32Array
  readonly vx: Float32Array
  readonly vy: Float32Array
  readonly vz: Float32Array
  readonly ax: Float32Array
  readonly ay: Float32Array
  readonly az: Float32Array
  readonly ang: Float32Array
  readonly spin: Float32Array
  readonly sx: Float32Array
  readonly sy: Float32Array
  readonly sz: Float32Array
  readonly age: Float32Array
  readonly life: Float32Array
  readonly floor: Float32Array
  readonly cr: Float32Array
  readonly cg: Float32Array
  readonly cb: Float32Array
  readonly state: Uint8Array

  constructor(cap = 256) {
    this.cap = cap
    const f = (): Float32Array => new Float32Array(cap)
    this.px = f()
    this.py = f()
    this.pz = f()
    this.vx = f()
    this.vy = f()
    this.vz = f()
    this.ax = f()
    this.ay = f()
    this.az = f()
    this.ang = f()
    this.spin = f()
    this.sx = f()
    this.sy = f()
    this.sz = f()
    this.age = f()
    this.life = f()
    this.floor = f()
    this.cr = f()
    this.cg = f()
    this.cb = f()
    this.state = new Uint8Array(cap)
  }

  clear(): void {
    this.state.fill(0)
    this.live = 0
  }

  /** Spawns a debris chunk at `(px, py, pz)` with velocity and box scale `(sx, sy, sz)`. */
  add(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    life: number,
    floor: number,
  ): void {
    const v = this.next
    this.next = (v + 1) % this.cap
    this.px[v] = px
    this.py[v] = py
    this.pz[v] = pz
    this.vx[v] = vx
    this.vy[v] = vy
    this.vz[v] = vz
    const gx = Math.random() - 0.5
    const gy = Math.random() - 0.5
    const gz = Math.random() - 0.5
    const len = Math.hypot(gx, gy, gz) || 1
    this.ax[v] = gx / len
    this.ay[v] = gy / len
    this.az[v] = gz / len
    this.ang[v] = Math.random() * 6.28
    this.spin[v] = (Math.random() - 0.5) * 50
    this.sx[v] = sx
    this.sy[v] = sy
    this.sz[v] = sz
    this.age[v] = 0
    this.life[v] = life
    this.floor[v] = floor
    this.cr[v] = r
    this.cg[v] = g
    this.cb[v] = b
    this.state[v] = 1
  }

  /** Advances debris physics and appends all live chunks to `batch`. */
  update(dt: number, batch: SimpleLitBatch): void {
    const state = this.state
    let live = 0
    const pos = DEBRIS_MESH.positions
    const nor = DEBRIS_MESH.normals
    const count = pos.length / 3
    for (let i = 0; i < this.cap; i++) {
      const st = state[i]
      if (!st) continue
      this.age[i] += dt
      const remaining = this.life[i] - this.age[i]
      if (remaining <= 0) {
        state[i] = 0
        continue
      }
      live++
      if (st === 1) {
        this.vy[i] -= 9.81 * dt
        this.px[i] += this.vx[i] * dt
        this.py[i] += this.vy[i] * dt
        this.pz[i] += this.vz[i] * dt
        this.ang[i] += this.spin[i] * dt
        const floor = this.floor[i] + Math.min(this.sx[i], this.sy[i], this.sz[i]) * 0.5
        if (this.py[i] < floor && this.vy[i] < 0) {
          this.py[i] = floor
          if (this.vy[i] > -1.2) {
            state[i] = 2
            this.vx[i] = 0
            this.vy[i] = 0
            this.vz[i] = 0
          } else {
            this.vy[i] = -this.vy[i] * 0.32
            this.vx[i] *= 0.55
            this.vz[i] *= 0.55
            this.spin[i] *= 0.5
          }
        }
      }
      const scale = remaining < 0.5 ? remaining / 0.5 : 1
      const ax = this.ax[i]
      const ay = this.ay[i]
      const az = this.az[i]
      const ang = this.ang[i]
      const c = Math.cos(ang)
      const s = Math.sin(ang)
      const t = 1 - c
      const m00 = t * ax * ax + c
      const m01 = t * ax * ay - s * az
      const m02 = t * ax * az + s * ay
      const m10 = t * ax * ay + s * az
      const m11 = t * ay * ay + c
      const m12 = t * ay * az - s * ax
      const m20 = t * ax * az - s * ay
      const m21 = t * ay * az + s * ax
      const m22 = t * az * az + c
      const sx = this.sx[i] * scale
      const sy = this.sy[i] * scale
      const sz = this.sz[i] * scale
      const px = this.px[i]
      const py = this.py[i]
      const pz = this.pz[i]
      const cr = this.cr[i]
      const cg = this.cg[i]
      const cb = this.cb[i]
      for (let v = 0; v < count; v++) {
        const x = pos[v * 3] * sx
        const y = pos[v * 3 + 1] * sy
        const z = pos[v * 3 + 2] * sz
        const wx = m00 * x + m01 * y + m02 * z + px
        const wy = m10 * x + m11 * y + m12 * z + py
        const wz = m20 * x + m21 * y + m22 * z + pz
        const nx0 = nor[v * 3]
        const ny0 = nor[v * 3 + 1]
        const nz0 = nor[v * 3 + 2]
        let nx = m00 * nx0 + m01 * ny0 + m02 * nz0
        let ny = m10 * nx0 + m11 * ny0 + m12 * nz0
        let nz = m20 * nx0 + m21 * ny0 + m22 * nz0
        const nl = Math.hypot(nx, ny, nz) || 1
        nx /= nl
        ny /= nl
        nz /= nl
        if (!batch.pushVertex(wx, wy, wz, nx, ny, nz, cr, cg, cb)) break
      }
    }
    this.live = live
  }
}

// ---------------------------------------------------------------------------
// Shell casing mesh (the original's `$R`)
// ---------------------------------------------------------------------------

function createShellMesh(): SimpleMesh {
  const profile: Array<[number, number]> = [
    [0, 0],
    [0.0062, 0],
    [0.0062, 0.0046],
    [0.00589, 0.0364],
    [0.004092, 0.0416],
    [0.003968, 0.052],
    [0.0031, 0.04472],
  ]
  const segments = 8
  const yOffset = -0.052 / 2
  const positions: number[] = []
  const normals: number[] = []
  const point = (seg: number, j: number): [number, number, number] => {
    const phi = (seg / segments) * Math.PI * 2
    const [radius, y] = profile[j]
    return [radius * Math.sin(phi), y + yOffset, radius * Math.cos(phi)]
  }
  const emit = (a: [number, number, number], b: [number, number, number], c: [number, number, number]): void => {
    const e1x = b[0] - a[0]
    const e1y = b[1] - a[1]
    const e1z = b[2] - a[2]
    const e2x = c[0] - a[0]
    const e2y = c[1] - a[1]
    const e2z = c[2] - a[2]
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    const cx = (a[0] + b[0] + c[0]) / 3
    const cz = (a[2] + b[2] + c[2]) / 3
    if (nx * cx + nz * cz < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
      positions.push(...a, ...c, ...b)
    } else {
      positions.push(...a, ...b, ...c)
    }
    for (let k = 0; k < 3; k++) normals.push(nx, ny, nz)
  }
  for (let seg = 0; seg < segments; seg++) {
    for (let j = 0; j < profile.length - 1; j++) {
      const a = point(seg, j)
      const b = point(seg + 1, j)
      const c = point(seg + 1, j + 1)
      const d = point(seg, j + 1)
      emit(a, b, c)
      emit(a, c, d)
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals) }
}

const SHELL_MESH = createShellMesh()

// ---------------------------------------------------------------------------
// Shell pool (the original's `Z1`)
// ---------------------------------------------------------------------------

/** Floor hit result returned by the shell raycast callback. */
export interface ShellRaycastHit {
  point: { x: number; y: number; z: number }
  surface?: string
}

/** Pool of ejected brass shell casings with bounce physics. */
export class ShellPool {
  readonly cap: number
  next = 0
  readonly px: Float32Array
  readonly py: Float32Array
  readonly pz: Float32Array
  readonly vx: Float32Array
  readonly vy: Float32Array
  readonly vz: Float32Array
  readonly qx: Float32Array
  readonly qy: Float32Array
  readonly qz: Float32Array
  readonly qw: Float32Array
  readonly wx: Float32Array
  readonly wy: Float32Array
  readonly wz: Float32Array
  readonly age: Float32Array
  readonly rest: Float32Array
  readonly floor: Float32Array
  readonly state: Uint8Array
  readonly bounces: Uint8Array
  readonly surface: string[]
  readonly brass: [number, number, number]

  constructor(cap = 60, brass?: readonly [number, number, number]) {
    this.cap = cap
    this.brass = brass ? [brass[0], brass[1], brass[2]] : [0.43, 0.25, 0.045]
    const f = (): Float32Array => new Float32Array(cap)
    this.px = f()
    this.py = f()
    this.pz = f()
    this.vx = f()
    this.vy = f()
    this.vz = f()
    this.qx = f()
    this.qy = f()
    this.qz = f()
    this.qw = f().fill(1)
    this.wx = f()
    this.wy = f()
    this.wz = f()
    this.age = f()
    this.rest = f()
    this.floor = f()
    this.state = new Uint8Array(cap)
    this.bounces = new Uint8Array(cap)
    this.surface = new Array<string>(cap).fill('concrete')
  }

  clear(): void {
    this.state.fill(0)
  }

  private floorAt(
    i: number,
    raycast?: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number) => ShellRaycastHit | null,
  ): void {
    this.floor[i] = 0
    this.surface[i] = 'concrete'
    if (!raycast) return
    const hit = raycast(this.px[i], this.py[i] + 0.25, this.pz[i], 0, -1, 0, 6)
    if (hit) {
      this.floor[i] = hit.point.y
      this.surface[i] = hit.surface || 'concrete'
    } else {
      this.floor[i] = -50
    }
  }

  /** Spawns a shell casing with position `pos` and velocity `vel`. */
  add(
    pos: { x: number; y: number; z: number },
    vel: { x: number; y: number; z: number },
    raycast?: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number) => ShellRaycastHit | null,
  ): void {
    const n = this.next
    this.next = (n + 1) % this.cap
    this.px[n] = pos.x
    this.py[n] = pos.y
    this.pz[n] = pos.z
    this.vx[n] = vel.x
    this.vy[n] = vel.y
    this.vz[n] = vel.z
    const ex = Math.random() * 6.28
    const ey = Math.random() * 6.28
    const ez = Math.random() * 6.28
    const c1 = Math.cos(ex / 2)
    const s1 = Math.sin(ex / 2)
    const c2 = Math.cos(ey / 2)
    const s2 = Math.sin(ey / 2)
    const c3 = Math.cos(ez / 2)
    const s3 = Math.sin(ez / 2)
    this.qx[n] = s1 * c2 * c3 - c1 * s2 * s3
    this.qy[n] = c1 * s2 * c3 + s1 * c2 * s3
    this.qz[n] = c1 * c2 * s3 - s1 * s2 * c3
    this.qw[n] = c1 * c2 * c3 + s1 * s2 * s3
    this.wx[n] = (Math.random() - 0.5) * 40
    this.wy[n] = (Math.random() - 0.5) * 20
    this.wz[n] = (Math.random() - 0.5) * 40
    this.age[n] = 0
    this.rest[n] = 0
    this.state[n] = 1
    this.bounces[n] = 0
    this.floorAt(n, raycast)
  }

  /** Advances shell physics and appends all live casings to `batch`. */
  update(
    dt: number,
    batch: SimpleLitBatch,
    raycast?: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number) => ShellRaycastHit | null,
    onBounce?: (pos: { x: number; y: number; z: number }, surface: string) => void,
  ): void {
    const state = this.state
    const pos = SHELL_MESH.positions
    const nor = SHELL_MESH.normals
    const count = pos.length / 3
    const brass = this.brass
    for (let i = 0; i < this.cap; i++) {
      const st = state[i]
      if (!st) continue
      this.age[i] += dt
      let scale = 1
      if (st === 1) {
        this.vy[i] -= 9.81 * dt
        this.px[i] += this.vx[i] * dt
        this.py[i] += this.vy[i] * dt
        this.pz[i] += this.vz[i] * dt
        const wx = this.wx[i]
        const wy = this.wy[i]
        const wz = this.wz[i]
        const qx = this.qx[i]
        const qy = this.qy[i]
        const qz = this.qz[i]
        const qw = this.qw[i]
        const half = 0.5 * dt
        const nx = qx + half * (wx * qw + wy * qz - wz * qy)
        const ny = qy + half * (wy * qw + wz * qx - wx * qz)
        const nz = qz + half * (wz * qw + wx * qy - wy * qx)
        const nw = qw - half * (wx * qx + wy * qy + wz * qz)
        const inv = 1 / (Math.hypot(nx, ny, nz, nw) || 1)
        this.qx[i] = nx * inv
        this.qy[i] = ny * inv
        this.qz[i] = nz * inv
        this.qw[i] = nw * inv
        const floor = this.floor[i] + 0.0065
        if (this.py[i] < floor && this.vy[i] < 0) {
          this.py[i] = floor
          const bounces = this.bounces[i]++
          if (bounces < 2 && onBounce) {
            onBounce({ x: this.px[i], y: this.py[i], z: this.pz[i] }, this.surface[i])
          }
          if (this.vy[i] > -0.9 || bounces >= 4) {
            state[i] = 2
            this.vx[i] = 0
            this.vy[i] = 0
            this.vz[i] = 0
            const ex = Math.PI / 2
            const ez = Math.random() * 6.28
            const c1 = Math.cos(ex / 2)
            const s1 = Math.sin(ex / 2)
            const c3 = Math.cos(ez / 2)
            const s3 = Math.sin(ez / 2)
            this.qx[i] = s1 * c3
            this.qy[i] = s1 * s3
            this.qz[i] = c1 * s3
            this.qw[i] = c1 * c3
          } else {
            this.vy[i] = -this.vy[i] * (0.32 + Math.random() * 0.16)
            this.vx[i] = this.vx[i] * 0.6 + (Math.random() - 0.5) * 0.6
            this.vz[i] = this.vz[i] * 0.6 + (Math.random() - 0.5) * 0.6
            this.wx[i] = (Math.random() - 0.5) * 50
            this.wy[i] = (Math.random() - 0.5) * 30
            this.wz[i] = (Math.random() - 0.5) * 50
            if (bounces === 0) this.floorAt(i, raycast)
          }
        }
        if (this.age[i] > 8) state[i] = 2
      } else {
        this.rest[i] += dt
        if (this.rest[i] >= 4.7) {
          state[i] = 0
          continue
        }
        if (this.rest[i] >= 4) scale = 1 - (this.rest[i] - 4) / 0.7
      }
      const qx = this.qx[i]
      const qy = this.qy[i]
      const qz = this.qz[i]
      const qw = this.qw[i]
      const m00 = 1 - 2 * (qy * qy + qz * qz)
      const m01 = 2 * (qx * qy - qz * qw)
      const m02 = 2 * (qx * qz + qy * qw)
      const m10 = 2 * (qx * qy + qz * qw)
      const m11 = 1 - 2 * (qx * qx + qz * qz)
      const m12 = 2 * (qy * qz - qx * qw)
      const m20 = 2 * (qx * qz - qy * qw)
      const m21 = 2 * (qy * qz + qx * qw)
      const m22 = 1 - 2 * (qx * qx + qy * qy)
      const px = this.px[i]
      const py = this.py[i]
      const pz = this.pz[i]
      for (let v = 0; v < count; v++) {
        const x = pos[v * 3] * scale
        const y = pos[v * 3 + 1] * scale
        const z = pos[v * 3 + 2] * scale
        const wx = m00 * x + m01 * y + m02 * z + px
        const wy = m10 * x + m11 * y + m12 * z + py
        const wz = m20 * x + m21 * y + m22 * z + pz
        const nx0 = nor[v * 3]
        const ny0 = nor[v * 3 + 1]
        const nz0 = nor[v * 3 + 2]
        let nx = m00 * nx0 + m01 * ny0 + m02 * nz0
        let ny = m10 * nx0 + m11 * ny0 + m12 * nz0
        let nz = m20 * nx0 + m21 * ny0 + m22 * nz0
        const nl = Math.hypot(nx, ny, nz) || 1
        nx /= nl
        ny /= nl
        nz /= nl
        if (!batch.pushVertex(wx, wy, wz, nx, ny, nz, brass[0], brass[1], brass[2])) break
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Decal pool (the original's `j1`)
// ---------------------------------------------------------------------------

/** Floats per decal vertex: position(3) + normal(3) + uv(2) + tint(4). */
export const DECAL_STRIDE = 12

/** Vertex attributes of the decal shader. */
export const DECAL_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
  { name: 'a_color', components: 4 },
] as const

/** Uniforms of the decal shader. */
export const DECAL_UNIFORMS = [
  { name: 'uSun', type: 'vec3' as const },
  { name: 'uSunDir', type: 'vec3' as const },
  { name: 'uAmbLo', type: 'vec3' as const },
  { name: 'uAmbHi', type: 'vec3' as const },
  { name: 'uExposure', type: 'float' as const },
  { name: 'uTonemap', type: 'float' as const },
]

/** Samplers of the decal shader. */
export const DECAL_SAMPLERS = ['tMap', 'tOrm', 'tNrm'] as const

/** GLSL ES 3.00 vertex shader for decals. */
export const DECAL_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
in vec4 a_color;
uniform mat4 u_viewProj;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out vec4 vColor;
void main() {
  vWorldPos = a_position;
  vNormal = a_normal;
  vUv = a_uv;
  vColor = a_color;
  gl_Position = u_viewProj * vec4(a_position, 1.0);
}`

/** GLSL ES 3.00 fragment shader for decals (lit by sun + ambient). */
export const DECAL_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in vec4 vColor;
uniform sampler2D tMap;
uniform sampler2D tOrm;
uniform sampler2D tNrm;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uAmbLo;
uniform vec3 uAmbHi;
uniform vec3 u_cameraPos;
uniform float uExposure;
uniform float uTonemap;
out vec4 fragColor;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec4 tex = texture(tMap, vUv);
  float alpha = tex.a * vColor.a;
  if (alpha < 0.004) discard;
  vec3 N = normalize(vNormal);
  vec3 dp1 = dFdx(vWorldPos);
  vec3 dp2 = dFdy(vWorldPos);
  vec2 du1 = dFdx(vUv);
  vec2 du2 = dFdy(vUv);
  vec3 T = normalize(dp1 * du2.y - dp2 * du1.y + vec3(1e-6));
  vec3 B = normalize(cross(N, T));
  T = cross(B, N);
  vec3 mapN = texture(tNrm, vUv).xyz * 2.0 - 1.0;
  // The atlas V axis is inverted to compensate for gfx's unflipped upload, so
  // the tangent-space green channel points the opposite way.
  mapN.y = -mapN.y;
  N = normalize(T * mapN.x + B * mapN.y + N * mapN.z);
  float rough = texture(tOrm, vUv).g;
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 amb = mix(uAmbLo, uAmbHi, N.y * 0.5 + 0.5);
  vec3 col = tex.rgb * vColor.rgb * (amb + uSun * ndl);
  vec3 V = normalize(u_cameraPos - vWorldPos);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(N, H), 0.0), mix(64.0, 4.0, rough)) * (1.0 - rough) * 0.5;
  col += uSun * spec;
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, alpha);
}`

/** WGSL twin of the decal shader module. */
export const DECAL_WGSL = wgsl`
${sceneWgsl(wgsl`
  uSun: vec4<f32>,
  uSunDir: vec4<f32>,
  uAmbLo: vec4<f32>,
  uAmbHi: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`)}

@group(0) @binding(1) var tMap: texture_2d<f32>;
@group(0) @binding(2) var sMap: sampler;
@group(0) @binding(3) var tOrm: texture_2d<f32>;
@group(0) @binding(4) var sOrm: sampler;
@group(0) @binding(5) var tNrm: texture_2d<f32>;
@group(0) @binding(6) var sNrm: sampler;

struct DecalIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_color: vec4<f32>,
};

struct DecalOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vColor: vec4<f32>,
};

@vertex fn vertexMain(input: DecalIn) -> DecalOut {
  var out: DecalOut;
  out.vWorldPos = input.a_position;
  out.vNormal = input.a_normal;
  out.vUv = input.a_uv;
  out.vColor = input.a_color;
  out.position = u.u_viewProj * vec4<f32>(input.a_position, 1.0);
  return out;
}

struct DecalFsIn {
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vColor: vec4<f32>,
};

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment fn fragmentMain(input: DecalFsIn) -> @location(0) vec4<f32> {
  let tex = textureSample(tMap, sMap, input.vUv);
  let mapN0 = textureSample(tNrm, sNrm, input.vUv).xyz;
  let rough = textureSample(tOrm, sOrm, input.vUv).g;
  let alpha = tex.a * input.vColor.a;
  // Derivatives and samples first: WGSL needs them in uniform control flow.
  // WebGPU's dpdy points the opposite way to GL's dFdy (fragCoord.y runs
  // downwards), so the Y derivatives are negated to match the GLSL twin.
  let dp1 = dpdx(input.vWorldPos);
  let dp2 = -dpdy(input.vWorldPos);
  let du1 = dpdx(input.vUv);
  let du2 = -dpdy(input.vUv);
  if (alpha < 0.004) {
    discard;
  }
  let N0 = normalize(input.vNormal);
  var T = normalize(dp1 * du2.y - dp2 * du1.y + vec3<f32>(1e-6));
  let B = normalize(cross(N0, T));
  T = cross(B, N0);
  var mapN = mapN0 * 2.0 - vec3<f32>(1.0);
  mapN.y = -mapN.y;
  let N = normalize(T * mapN.x + B * mapN.y + N0 * mapN.z);
  let ndl = max(dot(N, u.uSunDir.xyz), 0.0);
  let amb = mix(u.uAmbLo.xyz, u.uAmbHi.xyz, N.y * 0.5 + 0.5);
  var col = tex.rgb * input.vColor.rgb * (amb + u.uSun.xyz * ndl);
  let V = normalize(u.u_cameraPos.xyz - input.vWorldPos);
  let H = normalize(u.uSunDir.xyz + V);
  let spec = pow(max(dot(N, H), 0.0), mix(64.0, 4.0, rough)) * (1.0 - rough) * 0.5;
  col = col + u.uSun.xyz * spec;
  if (u.uTonemap.x > 0.5) {
    col = aces(col * u.uExposure.x);
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, alpha);
}
`

/** Pool of surface decal quads (the original's decal pool). */
export class DecalPool {
  readonly cap: number
  next = 0
  count = 0
  readonly pos: Float32Array
  readonly nor: Float32Array
  readonly uv: Float32Array
  readonly col: Float32Array
  readonly baseA: Float32Array
  readonly uvs: Record<string, Array<[number, number, number, number]>>
  readonly buffer: Float32Array
  dirty = true
  private cached: Float32Array = new Float32Array(0)

  constructor(atlas: DecalAtlas, cap = 160) {
    this.cap = cap
    this.pos = new Float32Array(cap * 12)
    this.nor = new Float32Array(cap * 12)
    this.uv = new Float32Array(cap * 8)
    this.col = new Float32Array(cap * 16)
    this.baseA = new Float32Array(cap)
    this.buffer = new Float32Array(cap * 6 * DECAL_STRIDE)
    this.uvs = {}
    for (const key of Object.keys(DECAL_FRAMES)) {
      this.uvs[key] = DECAL_FRAMES[key].map((frame) => atlas.uv(frame))
    }
  }

  /** Clears all decals and marks the geometry dirty. */
  clear(): void {
    this.col.fill(0)
    this.pos.fill(0)
    this.next = 0
    this.count = 0
    this.dirty = true
    this.cached = new Float32Array(0)
  }

  /**
   * Adds a decal quad oriented to `normal` at `point`.
   *
   * @param point World-space hit point
   * @param normal Surface normal at the hit
   * @param type Decal kind (key into `DECAL_FRAMES` / `DECAL_SIZES`)
   * @param size Optional override for the world-space size (metres)
   * @param color Grayscale tint multiplier
   * @param alpha Opacity
   */
  add(
    point: { x: number; y: number; z: number },
    normal: { x: number; y: number; z: number },
    type: string,
    size?: number,
    color = 1,
    alpha = 1,
  ): void {
    const frames = this.uvs[type] || this.uvs.bullet_concrete
    const rect = frames[(Math.random() * frames.length) | 0]
    const halfSize = (size || DECAL_SIZES[type] || 0.25) * (0.85 + Math.random() * 0.3) * 0.5
    const slot = this.next
    this.next = (slot + 1) % this.cap
    if (this.count < this.cap) this.count++
    let nx = normal.x
    let ny = normal.y
    let nz = normal.z
    const nLen = Math.hypot(nx, ny, nz) || 1
    nx /= nLen
    ny /= nLen
    nz /= nLen
    // Build an orthonormal tangent frame around the surface normal.
    let tx: number
    let ty: number
    let tz: number
    if (Math.abs(ny) > 0.9) {
      tx = 1
      ty = 0
      tz = 0
    } else {
      tx = -nz
      ty = 0
      tz = nx
    }
    const dot = tx * nx + ty * ny + tz * nz
    tx -= nx * dot
    ty -= ny * dot
    tz -= nz * dot
    const tLen = Math.hypot(tx, ty, tz) || 1
    tx /= tLen
    ty /= tLen
    tz /= tLen
    // Bitangent = normal × tangent.
    const bx = ny * tz - nz * ty
    const by = nz * tx - nx * tz
    const bz = nx * ty - ny * tx
    // Wood decals get a small random rotation; the rest use a full turn.
    const angle = type === 'bullet_wood' ? (Math.random() - 0.5) * 0.3 : Math.random() * 6.283
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const axX = (tx * cos + bx * sin) * halfSize
    const axY = (ty * cos + by * sin) * halfSize
    const axZ = (tz * cos + bz * sin) * halfSize
    const ayX = (bx * cos - tx * sin) * halfSize
    const ayY = (by * cos - ty * sin) * halfSize
    const ayZ = (bz * cos - tz * sin) * halfSize
    // Offset slightly per slot to avoid z-fighting between stacked decals.
    const lift = 0.004 + (slot % 7) * 3e-4
    const cx = point.x + nx * lift
    const cy = point.y + ny * lift
    const cz = point.z + nz * lift
    const positions = this.pos
    const normals = this.nor
    const uvs = this.uv
    const colors = this.col
    const base = slot * 12
    positions[base] = cx - axX - ayX
    positions[base + 1] = cy - axY - ayY
    positions[base + 2] = cz - axZ - ayZ
    positions[base + 3] = cx + axX - ayX
    positions[base + 4] = cy + axY - ayY
    positions[base + 5] = cz + axZ - ayZ
    positions[base + 6] = cx + axX + ayX
    positions[base + 7] = cy + axY + ayY
    positions[base + 8] = cz + axZ + ayZ
    positions[base + 9] = cx - axX + ayX
    positions[base + 10] = cy - axY + ayY
    positions[base + 11] = cz - axZ + ayZ
    for (let i = 0; i < 4; i++) {
      normals[base + i * 3] = nx
      normals[base + i * 3 + 1] = ny
      normals[base + i * 3 + 2] = nz
    }
    const uvBase = slot * 8
    uvs[uvBase] = rect[0]
    uvs[uvBase + 1] = rect[1]
    uvs[uvBase + 2] = rect[2]
    uvs[uvBase + 3] = rect[1]
    uvs[uvBase + 4] = rect[2]
    uvs[uvBase + 5] = rect[3]
    uvs[uvBase + 6] = rect[0]
    uvs[uvBase + 7] = rect[3]
    const colBase = slot * 16
    this.baseA[slot] = alpha
    for (let i = 0; i < 4; i++) {
      colors[colBase + i * 4] = color
      colors[colBase + i * 4 + 1] = color
      colors[colBase + i * 4 + 2] = color
      colors[colBase + i * 4 + 3] = alpha
    }
    // When full, fade the oldest ring of slots so recycled decals blend in.
    if (this.count >= this.cap) {
      for (let i = 0; i < 14; i++) {
        const idx = (this.next + i) % this.cap
        const fade = (this.baseA[idx] * (i + 1)) / 15
        const o = idx * 16
        colors[o + 3] = fade
        colors[o + 7] = fade
        colors[o + 11] = fade
        colors[o + 15] = fade
      }
    }
    this.dirty = true
  }

  /** Rebuilds the flat vertex buffer if any decal changed. */
  buildGeometry(): Float32Array {
    if (!this.dirty) return this.cached
    const out = this.buffer
    let n = 0
    const order = [0, 1, 2, 0, 2, 3]
    for (let u = 0; u < this.cap; u++) {
      const colOff = u * 16
      if (this.col[colOff + 3] <= 0.001) continue
      for (let k = 0; k < 6; k++) {
        const v = order[k]
        const o = n * DECAL_STRIDE
        const p = u * 12 + v * 3
        const t = u * 8 + v * 2
        const c = colOff + v * 4
        out[o] = this.pos[p]
        out[o + 1] = this.pos[p + 1]
        out[o + 2] = this.pos[p + 2]
        out[o + 3] = this.nor[p]
        out[o + 4] = this.nor[p + 1]
        out[o + 5] = this.nor[p + 2]
        out[o + 6] = this.uv[t]
        out[o + 7] = this.uv[t + 1]
        out[o + 8] = this.col[c]
        out[o + 9] = this.col[c + 1]
        out[o + 10] = this.col[c + 2]
        out[o + 11] = this.col[c + 3]
        n++
      }
    }
    this.dirty = false
    this.cached = out.subarray(0, n * DECAL_STRIDE)
    return this.cached
  }
}
