/**
 * HUD state and per-frame logic — port of the original `src/ui/hud.js`.
 *
 * The original mutates DOM nodes directly. Here every value the HUD shows is a
 * reactive ref; `<Hud>` renders the same DOM structure and class names so
 * `ui.css` applies unchanged.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import type { EventBus } from '../tools/events.ts'
import type { InputState } from '../player/input.ts'
import type { CameraState, PlayerState } from '../player/player.ts'
import type { WeaponRig } from '../rifle/rig.ts'
import type { Vec3 } from '../port/physics.ts'

/** Compass pixels per degree of heading. */
export const HUD_TX = 4
/** Compass heading offset at the left edge (degrees). */
export const HUD_NX = -90
/** World marker scale factor for screen projection. */
export const HUD_WC = 450
/** Circumference of the 19 px hit-marker ring. */
export const HUD_RING = 2 * Math.PI * 19

/** Cardinal direction labels keyed by heading in degrees. */
export const HUD_CARDINALS: Record<number, string> = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW',
}

/** Systems the HUD reads from. */
export interface HudContext {
  events: EventBus
  player: PlayerState
  weapon: WeaponRig
  camera: CameraState
  input: InputState
  time: { frame: number }
}

/** Description of one world/compass marker. */
export interface MarkerSpec {
  id: string
  short?: string
  label?: string
  pos: Vec3
  kind?: string
}

/** Reactive and cached state for one rendered marker. */
export interface MarkerView {
  id: string
  short: string
  kind: string
  pos: Vec3
  compassX: SignalRef<number>
  compassEdge: SignalRef<boolean>
  worldX: SignalRef<number>
  worldY: SignalRef<number>
  worldOffscreen: SignalRef<boolean>
  worldNear: SignalRef<boolean>
  worldDim: SignalRef<boolean>
  dist: SignalRef<string>
  // non-reactive caches
  lastDist: number
  lastCompassX: number
  lastWorldKey: string
}

/** One kill-feed entry. */
export interface FeedItem {
  id: number
  type: string
  weak: SignalRef<boolean>
  out: SignalRef<boolean>
  life: number
}

/** Rotating directional damage arc. */
export interface ArcView {
  opacity: SignalRef<number>
  rotation: SignalRef<number>
  life: number
  src: Vec3
  lastOpacity: number
  lastRotation: number
}

/** Reactive HUD state and update controls. */
export interface HudState {
  visible: SignalRef<boolean>
  objective: SignalRef<string>
  objectiveShown: SignalRef<number>
  objectiveSeq: SignalRef<number>
  relaysDone: SignalRef<number>
  relaysTotal: SignalRef<number>
  relayPips: SignalRef<Array<{ i: number }>>
  heading: SignalRef<number>
  tapeX: SignalRef<number>
  markers: SignalRef<MarkerView[]>
  marksOn: SignalRef<boolean>
  crossOn: SignalRef<boolean>
  crossGap: SignalRef<number>
  hitKind: SignalRef<string>
  hitSeq: SignalRef<number>
  promptOn: SignalRef<boolean>
  promptBusy: SignalRef<boolean>
  promptKey: SignalRef<string>
  promptText: SignalRef<string>
  promptT: SignalRef<number>
  feed: SignalRef<FeedItem[]>
  messageText: SignalRef<string>
  messageOn: SignalRef<boolean>
  warnText: SignalRef<string>
  warnOn: SignalRef<boolean>
  warnSeq: SignalRef<number>
  radioOn: SignalRef<boolean>
  radioText: SignalRef<string>
  hp: SignalRef<number>
  hpSeg: SignalRef<number>
  hurt: SignalRef<boolean>
  crit: SignalRef<boolean>
  ammo: SignalRef<number>
  reserve: SignalRef<number>
  magSize: SignalRef<number>
  weaponName: SignalRef<string>
  cue: SignalRef<string>
  cueUrgent: SignalRef<boolean>
  lowAmmo: SignalRef<boolean>
  pips: SignalRef<Array<{ i: number }>>
  arcs: ArcView[]
  show(on: boolean): void
  isShown(): boolean
  setObjective(text: string): void
  setRelays(done: number, total: number): void
  setMarkers(list: MarkerSpec[]): void
  setPrompt(label: string | null, t?: number): void
  radio(text: string, secs?: number): void
  clearRadio(): void
  warn(text: string, secs?: number): void
  message(text: string, secs?: number): void
  feedItem(type: string): FeedItem
  hitmarker(kind?: string): void
  reset(): void
  update(dt: number): void
}

function rotateByQuatConj(
  q: { x: number; y: number; z: number; w: number },
  vx: number,
  vy: number,
  vz: number
): Vec3 {
  const qx = -q.x
  const qy = -q.y
  const qz = -q.z
  const qw = q.w
  const ix = qw * vx + qy * vz - qz * vy
  const iy = qw * vy + qz * vx - qx * vz
  const iz = qw * vz + qx * vy - qy * vx
  const iw = -qx * vx - qy * vy - qz * vz
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  }
}

/** Result of projecting a world point to screen space. */
export interface ProjectedPoint {
  x: number
  y: number
  behind: boolean
}

/** Project a world point through the camera into screen pixels. */
export function projectPoint(
  camera: CameraState,
  point: Vec3,
  width: number,
  height: number,
  out?: ProjectedPoint
): ProjectedPoint {
  const relX = point.x - camera.eye.x
  const relY = point.y - camera.eye.y
  const relZ = point.z - camera.eye.z
  const local = rotateByQuatConj(camera.quaternion, relX, relY, relZ)
  const tanY = Math.tan((camera.fov * Math.PI) / 360)
  const tanX = tanY * (width / Math.max(1, height))
  const denom = -local.z
  const safe = Math.abs(denom) < 1e-4 ? (denom < 0 ? -1e-4 : 1e-4) : denom
  const result = out ?? { x: 0, y: 0, behind: false }
  result.x = local.x / (safe * tanX)
  result.y = local.y / (safe * tanY)
  result.behind = local.z > 0
  return result
}

const projectedScratch: ProjectedPoint = { x: 0, y: 0, behind: false }
const markerPointScratch: Vec3 = { x: 0, y: 0, z: 0 }

/** Create the reactive HUD state and updater. */
export function createHUD(context: HudContext): HudState {
  const visible = ref(false)
  const objective = ref('')
  const objectiveShown = ref(0)
  const objectiveSeq = ref(0)
  const relaysDone = ref(0)
  const relaysTotal = ref(3)
  const relayPips = ref<Array<{ i: number }>>([{ i: 0 }, { i: 1 }, { i: 2 }])
  const heading = ref(0)
  const tapeX = ref(1e9)
  const markers = ref<MarkerView[]>([])
  const marksOn = ref(true)
  const crossOn = ref(true)
  const crossGap = ref(4)
  const hitKind = ref('')
  const hitSeq = ref(0)
  const promptOn = ref(false)
  const promptBusy = ref(false)
  const promptKey = ref('E')
  const promptText = ref('')
  const promptT = ref(-1)
  const feed = ref<FeedItem[]>([])
  const messageText = ref('')
  const messageOn = ref(false)
  const warnText = ref('')
  const warnOn = ref(false)
  const warnSeq = ref(0)
  const radioOn = ref(false)
  const radioText = ref('')
  const hp = ref(100)
  const hpSeg = ref(10)
  const hurt = ref(false)
  const crit = ref(false)
  const ammo = ref(30)
  const reserve = ref(120)
  const magSize = ref(30)
  const weaponName = ref('')
  const cue = ref('')
  const cueUrgent = ref(false)
  const lowAmmo = ref(false)
  const pips = ref<Array<{ i: number }>>([])

  const arcs: ArcView[] = []
  for (let i = 0; i < 4; i++) {
    arcs.push({
      opacity: ref(0),
      rotation: ref(1e9),
      life: 0,
      src: { x: 0, y: 0, z: 0 },
      lastOpacity: -1,
      lastRotation: 1e9,
    })
  }

  let compassWidth = 420
  let viewW = typeof window !== 'undefined' ? window.innerWidth : 1280
  let viewH = typeof window !== 'undefined' ? window.innerHeight : 720
  let lastAmmo = -1
  let lastMag = -1
  let lastReserve = -1
  let lastName: string | null = null
  let lastCue: string | null = null
  let lastLow: boolean | null = null
  let lastHp = -1
  let lastHpSeg = -1
  let lastHurt: boolean | null = null
  let lastHead = -1
  let lastTapeX = 1e9
  let lastGap = -1
  let lastCrossOn: boolean | null = null
  let lastPromptText: string | null = null
  let lastPromptT = -1
  let lastPromptKey: string | null = null
  let lastMarksOn: boolean | null = null
  let lastDone = -1
  let lastTotal = -1

  let objectiveText = ''
  let objectiveTyping = 0
  let objectiveShownCount = 0

  let warnTimer = 0
  let messageTimer = 0

  let nextFeedId = 1
  let lastFeedItem: FeedItem | null = null
  let lastKillFrame = -1

  const radioQueue: Array<{ text: string; secs: number }> = []
  let radioCurrent: { text: string; secs: number } | null = null
  let radioShown = 0
  let radioTyped = 0
  let radioHold = 0

  function resize(): void {
    viewW = window.innerWidth
    viewH = window.innerHeight
    const compass =
      typeof document !== 'undefined'
        ? document.querySelector<HTMLElement>('.h-compass')
        : null
    compassWidth = (compass && compass.clientWidth) || Math.min(420, viewW * 0.6)
    lastTapeX = 1e9
    lastGap = -1
    for (const marker of markers.value) {
      marker.lastCompassX = 1e9
      marker.lastWorldKey = ''
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', resize)
  }

  context.events.on('player:hitEnemy', (payload) => {
    const p = payload as { killed?: boolean; weak?: boolean; part?: string } | undefined
    const kind = p && p.killed ? 'kill' : p && (p.weak || p.part === 'weak') ? 'weak' : 'hit'
    hud.hitmarker(kind)
    if (
      p &&
      p.killed &&
      p.weak &&
      lastFeedItem &&
      lastKillFrame === context.time.frame &&
      !lastFeedItem.weak.value
    ) {
      lastFeedItem.weak.value = true
    }
  })

  context.events.on('enemy:killed', (payload) => {
    const p = payload as { type?: string; enemy?: { type?: string } } | undefined
    const type = String((p && (p.type || (p.enemy && p.enemy.type))) || 'machine').toUpperCase()
    lastFeedItem = hud.feedItem(type)
    lastKillFrame = context.time.frame
  })

  context.events.on('player:hit', (payload) => {
    const p = payload as { fromPos?: Vec3 } | undefined
    if (!p || !p.fromPos) return
    let target = arcs[0]
    for (const arc of arcs) {
      if (arc.life <= 0) {
        target = arc
        break
      }
      if (arc.life < target.life) target = arc
    }
    target.src.x = p.fromPos.x
    target.src.y = p.fromPos.y
    target.src.z = p.fromPos.z
    target.life = 1.5
  })

  const hud: HudState = {
    visible,
    objective,
    objectiveShown,
    objectiveSeq,
    relaysDone,
    relaysTotal,
    relayPips,
    heading,
    tapeX,
    markers,
    marksOn,
    crossOn,
    crossGap,
    hitKind,
    hitSeq,
    promptOn,
    promptBusy,
    promptKey,
    promptText,
    promptT,
    feed,
    messageText,
    messageOn,
    warnText,
    warnOn,
    warnSeq,
    radioOn,
    radioText,
    hp,
    hpSeg,
    hurt,
    crit,
    ammo,
    reserve,
    magSize,
    weaponName,
    cue,
    cueUrgent,
    lowAmmo,
    pips,
    arcs,
    show(on) {
      const next = !!on
      if (next === visible.value) return
      visible.value = next
      if (next) resize()
    },
    isShown() {
      return visible.value
    },
    setObjective(text) {
      const next = text || ''
      if (next === objectiveText) return
      objectiveText = next
      objectiveShownCount = 0
      objectiveTyping = 0
      objective.value = next
      objectiveShown.value = 0
      objectiveSeq.value++
    },
    setRelays(done, total) {
      if (done === lastDone && total === lastTotal) return
      if (total !== lastTotal) {
        relayPips.value = Array.from({ length: total }, (_, i) => ({ i }))
      }
      lastDone = done
      lastTotal = total
      relaysDone.value = done
      relaysTotal.value = total
    },
    setMarkers(list) {
      markers.value = (list || []).map((spec) => ({
        id: spec.id,
        short: spec.short || '',
        kind: spec.kind || 'relay',
        pos: spec.pos,
        compassX: ref(0),
        compassEdge: ref(false),
        worldX: ref(0),
        worldY: ref(0),
        worldOffscreen: ref(false),
        worldNear: ref(false),
        worldDim: ref(false),
        dist: ref(''),
        lastDist: -1,
        lastCompassX: 1e9,
        lastWorldKey: '',
      }))
    },
    setPrompt(label, t = 0) {
      const on = !!label
      if (on !== promptOn.value) {
        promptOn.value = on
        context.input.setPrompt(on)
      }
      if (!on) return
      const key = context.input.touch
        ? 'USE'
        : context.input.gamepad && !context.input.locked
          ? 'Y'
          : 'E'
      if (key !== lastPromptKey) {
        lastPromptKey = key
        promptKey.value = key
      }
      const text = `Hold ${key} \u2014 ${label}`
      if (text !== lastPromptText) {
        lastPromptText = text
        promptText.value = text
      }
      const rounded = Math.round(t * 200) / 200
      if (rounded !== lastPromptT) {
        lastPromptT = rounded
        promptT.value = rounded
        promptBusy.value = rounded > 0
      }
    },
    radio(text, secs = 4.5) {
      if (text) radioQueue.push({ text, secs })
    },
    clearRadio() {
      radioQueue.length = 0
      radioCurrent = null
      radioOn.value = false
    },
    warn(text, secs = 3) {
      warnText.value = text
      warnTimer = secs
      warnOn.value = true
      warnSeq.value++
    },
    message(text, secs = 3) {
      messageText.value = text || ''
      messageTimer = text ? secs : 0
      messageOn.value = !!text
    },
    feedItem(type) {
      const item: FeedItem = {
        id: nextFeedId++,
        type,
        weak: ref(false),
        out: ref(false),
        life: 4.2,
      }
      const next = [...feed.value, item]
      while (next.length > 4) next.shift()
      feed.value = next
      return item
    },
    hitmarker(kind = 'hit') {
      hitKind.value = kind
      hitSeq.value++
    },
    reset() {
      radioQueue.length = 0
      radioCurrent = null
      radioOn.value = false
      feed.value = []
      for (const arc of arcs) arc.life = 0
      warnTimer = 0
      warnOn.value = false
      hud.message('')
      hud.setPrompt(null)
      hud.setObjective('')
      lastHp = -1
    },
    update(dt) {
      updateRadio(dt)
      if (!visible.value) return
      const player = context.player
      const weapon = context.weapon
      const camera = context.camera
      const ads = player.ads || 0
      let headingDeg = ((-player.yaw * 180) / Math.PI) % 360
      if (headingDeg < 0) headingDeg += 360

      const nextTapeX = Math.round((compassWidth / 2 - (headingDeg - HUD_NX) * HUD_TX) * 2) / 2
      if (nextTapeX !== lastTapeX) {
        lastTapeX = nextTapeX
        tapeX.value = nextTapeX
      }
      const roundedHeading = Math.round(headingDeg) % 360
      if (roundedHeading !== lastHead) {
        lastHead = roundedHeading
        heading.value = roundedHeading
      }

      const showMarks = ads < 0.5
      if (showMarks !== lastMarksOn) {
        lastMarksOn = showMarks
        marksOn.value = showMarks
      }

      const markerList = markers.value
      if (markerList.length) {
        const edgeLimit = compassWidth / 2 - 14
        for (const marker of markerList) {
          const dx = marker.pos.x - player.pos.x
          const dz = marker.pos.z - player.pos.z
          const dist = Math.round(Math.hypot(dx, dz))
          if (dist !== marker.lastDist) {
            marker.lastDist = dist
            marker.dist.value = `${dist}m`
          }
          let angle = (Math.atan2(dx, -dz) * 180) / Math.PI - headingDeg
          angle = ((angle + 540) % 360) - 180
          const compassX = Math.round(Math.max(-edgeLimit, Math.min(edgeLimit, angle * HUD_TX)))
          if (compassX !== marker.lastCompassX) {
            marker.lastCompassX = compassX
            marker.compassX.value = compassX
            marker.compassEdge.value = Math.abs(compassX) >= edgeLimit
          }
          markerPointScratch.x = marker.pos.x
          markerPointScratch.y = marker.pos.y + (marker.kind === 'extract' ? 1.2 : 1.9)
          markerPointScratch.z = marker.pos.z
          const projected = projectPoint(
            camera,
            markerPointScratch,
            viewW,
            viewH,
            projectedScratch
          )
          let ndcX = projected.x
          let ndcY = projected.y
          let offscreen = false
          if (projected.behind) {
            offscreen = true
            ndcX = -ndcX
            ndcY = -ndcY
          }
          if (offscreen || Math.abs(ndcX) > 0.9 || Math.abs(ndcY) > 0.82) {
            offscreen = true
            const scale = Math.max(Math.abs(ndcX) / 0.9, Math.abs(ndcY) / 0.82, 0.001)
            ndcX /= scale
            ndcY /= scale
            if (projected.behind) {
              const scale2 = Math.max(Math.abs(ndcX) / 0.9, Math.abs(ndcY) / 0.82)
              if (scale2 < 0.999) {
                ndcX /= scale2
                ndcY /= scale2
              }
            }
          }
          const screenX = Math.round((ndcX * 0.5 + 0.5) * viewW)
          const screenY = Math.round((-ndcY * 0.5 + 0.5) * viewH)
          const dim = !offscreen && Math.hypot(ndcX, ndcY * 0.6) < 0.16
          const key = `${screenX},${screenY}${offscreen ? 'o' : ''}${dist < 3 ? 'n' : ''}${dim ? 'd' : ''}`
          if (key !== marker.lastWorldKey) {
            marker.lastWorldKey = key
            marker.worldX.value = screenX
            marker.worldY.value = screenY
            marker.worldOffscreen.value = offscreen
            marker.worldNear.value = dist < 3
            marker.worldDim.value = dim
          }
        }
      }

      const showCross = ads <= 0.6 && player.alive && weapon.state !== 'reloading_hidden'
      if (showCross !== lastCrossOn) {
        lastCrossOn = showCross
        crossOn.value = showCross
      }
      if (showCross) {
        const spread = typeof weapon.spread === 'number' ? weapon.spread : 0.012
        const halfFov = (camera.fov * Math.PI) / 360
        let gap = (Math.tan(spread) / Math.tan(halfFov)) * (viewH / 2) + 4 + (player.sprinting ? 10 : 0)
        gap = Math.round(Math.max(4, Math.min(70, gap)) * 2) / 2
        if (gap !== lastGap) {
          lastGap = gap
          crossGap.value = gap
        }
      }

      const nextMag = Math.max(1, Math.min(60, (weapon.magSize | 0) || 30))
      const nextAmmo = Math.max(0, weapon.ammo | 0)
      const nextReserve = Math.max(0, weapon.reserve | 0)
      if (nextMag !== lastMag) {
        lastMag = nextMag
        magSize.value = nextMag
        pips.value = Array.from({ length: nextMag }, (_, i) => ({ i }))
        lastAmmo = -1
      }
      if (nextAmmo !== lastAmmo) {
        lastAmmo = nextAmmo
        ammo.value = nextAmmo
      }
      if (nextReserve !== lastReserve) {
        lastReserve = nextReserve
        reserve.value = nextReserve
      }
      if (weapon.name !== lastName) {
        lastName = weapon.name
        weaponName.value = weapon.name || ''
      }
      const low = nextAmmo <= Math.ceil(nextMag * 0.27)
      const nextCue =
        weapon.state === 'reloading'
          ? 'Reloading'
          : nextAmmo === 0
            ? nextReserve > 0
              ? context.input.touch
                ? 'Reload'
                : 'R \u2014 Reload'
              : 'Empty'
            : low
              ? 'Low ammo'
              : ''
      if (nextCue !== lastCue) {
        lastCue = nextCue
        cue.value = nextCue
        cueUrgent.value = nextAmmo === 0 && weapon.state !== 'reloading'
      }
      if (low !== lastLow) {
        lastLow = low
        lowAmmo.value = low
      }

      const nextHp = Math.max(0, Math.ceil(player.health))
      const nextHurt = player.health < player.maxHealth - 0.5
      if (nextHp !== lastHp) {
        lastHp = nextHp
        hp.value = nextHp
        const seg = Math.ceil((nextHp / player.maxHealth) * 10)
        if (seg !== lastHpSeg) {
          lastHpSeg = seg
          hpSeg.value = seg
          crit.value = seg <= 3
        }
      }
      if (nextHurt !== lastHurt) {
        lastHurt = nextHurt
        hurt.value = nextHurt
      }

      for (const arc of arcs) {
        if (arc.life <= 0) {
          if (arc.lastOpacity !== 0) {
            arc.lastOpacity = 0
            arc.opacity.value = 0
          }
          continue
        }
        arc.life -= dt
        const angle =
          Math.atan2(arc.src.x - player.pos.x, -(arc.src.z - player.pos.z)) + player.yaw
        const rotation = Math.round((angle * 180) / Math.PI)
        if (rotation !== arc.lastRotation) {
          arc.lastRotation = rotation
          arc.rotation.value = rotation
        }
        const opacity = Math.round(Math.min(1, Math.max(0, arc.life / 0.6)) * 20) / 20
        if (opacity !== arc.lastOpacity) {
          arc.lastOpacity = opacity
          arc.opacity.value = opacity
        }
      }

      if (objectiveShownCount < objectiveText.length) {
        objectiveTyping += dt * 46
        const shown = Math.min(objectiveText.length, Math.floor(objectiveTyping))
        if (shown !== objectiveShownCount) {
          objectiveShownCount = shown
          objectiveShown.value = shown
        }
      }

      if (warnTimer > 0) {
        warnTimer -= dt
        if (warnTimer <= 0) warnOn.value = false
      }
      if (messageTimer > 0) {
        messageTimer -= dt
        if (messageTimer <= 0) messageOn.value = false
      }

      const items = feed.value
      let changed = false
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]
        item.life -= dt
        if (item.life <= 0) {
          items.splice(i, 1)
          changed = true
        } else if (item.life < 0.6 && !item.out.value) {
          item.out.value = true
        }
      }
      if (changed) feed.value = items.slice()
    },
  }

  function updateRadio(dt: number): void {
    if (!radioCurrent) {
      if (!radioQueue.length) return
      radioCurrent = radioQueue.shift()!
      radioShown = 0
      radioTyped = 0
      radioHold = radioCurrent.secs
      radioText.value = ''
      radioOn.value = true
      context.events.emit('radio:line', { text: radioCurrent.text })
    }
    const text = radioCurrent.text
    if (radioShown < text.length) {
      radioTyped += dt * 58
      const shown = Math.min(text.length, Math.floor(radioTyped))
      if (shown !== radioShown) {
        radioShown = shown
        radioText.value = text.slice(0, shown)
      }
    } else {
      radioHold -= dt
      if (radioHold <= 0) {
        radioCurrent = null
        if (!radioQueue.length) radioOn.value = false
      }
    }
  }

  resize()
  return hud
}
