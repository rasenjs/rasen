/**
 * `?show=enemies` — the enemy showcase, aligned with the original
 * `showcaseEnemies()` in `src/enemies/enemies.js`.
 *
 * URL params:
 *   ?eshow=both|gull|hound|fight|dead   which layout to show (default both)
 *   ?epre=<seconds>                     pre-roll time (default per layout)
 *   ?efreeze                            freeze the simulation after pre-roll
 *   ?eseed=<n>                          RNG seed (default 9001)
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { createRandom } from '../tools/random.ts'
import type { ShowcaseModule } from './types'
import { getGullRig, getHoundRig } from '../enemies/index.ts'
import {
  activateEnemy,
  createEnemy,
  createEnemyManager,
  damageEnemy,
  Gull,
  Hound,
  updateEnemy,
  type EnemyManager,
  type EnemyState,
  type Vec3,
} from '../enemies/index.ts'

interface ShowcaseState {
  manager: EnemyManager
  enemies: EnemyState[]
  cam: [number, number, number]
  target: [number, number, number]
  frozen: boolean
  update(dt: number): void
}

let active: ShowcaseState | null = null

function createShowcaseState(): ShowcaseState {
  const params = new URLSearchParams(location.search)
  const seed = +(params.get('eseed') || 9001)
  const rng = createRandom(seed)
  const manager = createEnemyManager({
    rng,
    autoTick: false,
    player: {
      pos: { x: 0, y: 0, z: 4 },
      eye: { x: 0, y: 1.68, z: 4 },
      vel: { x: 0, y: 0, z: 0 },
      speed: 0,
      alive: true,
      crouching: false,
    },
  })
  const enemies: EnemyState[] = []
  const t = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
  const spawn = (
    kind: 'gull' | 'hound',
    pos: Vec3,
    options: Parameters<typeof activateEnemy>[2] = {}
  ): EnemyState => {
    const enemy = createEnemy(kind, { manager })
    activateEnemy(enemy, pos, options)
    enemies.push(enemy)
    return enemy
  }

  const show = params.get('eshow') || 'both'
  let cam: [number, number, number] = [3, 1.45, 3.9]
  let target: [number, number, number] = [0.5, 0.95, 0]
  let pre = 2.6

  if (show === 'gull') {
    spawn('gull', t(0, 1.6, 0), {
      passive: true,
      hover: 1.6,
      patrolRadius: 0.02,
      yaw: 0.7,
    })
    cam = [1.25, 1.95, 1.45]
    target = [0, 1.52, 0]
    pre = 1.2
  } else if (show === 'hound') {
    spawn('hound', t(0, 0, 0), {
      passive: true,
      yaw: 0.9,
      patrolLine: [t(1.6, 0, 1.3), t(-1.6, 0, -1.3)],
    })
    cam = [2.1, 1, 2.3]
    target = [0.5, 0.62, 0.4]
    pre = 1.25
  } else if (show === 'fight') {
    spawn('hound', t(-7, 0, -9), { state: 'alert' })
    spawn('hound', t(8, 0, -7), { state: 'alert' })
    spawn('hound', t(0, 0, -14), { state: 'alert' })
    spawn('gull', t(-5, 6, -13), { state: 'alert' })
    spawn('gull', t(9, 6, -11), { state: 'alert' })
    cam = [5, 2.6, 10]
    target = [0, 2.2, -5]
    pre = 7
  } else if (show === 'dead') {
    const hound = spawn('hound', t(0, 0, 0), { passive: true, yaw: 0.8 })
    const gull = spawn('gull', t(-1.6, 3.4, -0.5), {
      passive: true,
      hover: 3.4,
      patrolRadius: 0.02,
    })
    spawn('hound', t(2.2, 0, -1.6), {
      passive: true,
      yaw: -0.6,
      patrolLine: [t(2.2, 0, -1.6), t(3.4, 0, -3)],
    })
    for (let i = 0; i < 30; i++) {
      manager.tick(1 / 60)
      for (let j = enemies.length - 1; j >= 0; j--) updateEnemy(enemies[j], 1 / 60)
    }
    damageEnemy(hound, 999, hound.pos, t(0.6, 0, -0.8), 'body')
    for (let i = 0; i < 110; i++) {
      manager.tick(1 / 60)
      for (let j = enemies.length - 1; j >= 0; j--) updateEnemy(enemies[j], 1 / 60)
    }
    damageEnemy(gull, 999, gull.pos, t(0, 0, 1), 'body')
    cam = [2.6, 1.3, 3.2]
    target = [0, 0.5, 0]
    pre = 0.42
  } else {
    spawn('gull', t(-0.9, 2.2, -0.2), {
      passive: true,
      hover: 2.2,
      patrolRadius: 0.25,
      yaw: 0.5,
    })
    spawn('hound', t(0.2, 0, 0.6), {
      passive: true,
      yaw: 1.2,
      patrolLine: [t(2.6, 0, 1.2), t(-1.8, 0, 0.2)],
    })
  }

  const epre = params.get('epre')
  if (epre != null) pre = +epre
  const steps = Math.round(pre * 60)
  for (let i = 0; i < steps; i++) {
    manager.tick(1 / 60)
    for (let j = enemies.length - 1; j >= 0; j--) updateEnemy(enemies[j], 1 / 60)
  }
  const frozen = !!params.get('efreeze')

  return {
    manager,
    enemies,
    cam,
    target,
    frozen,
    update(dt: number) {
      if (frozen) return
      const step = Math.min(dt, 0.05)
      manager.tick(step)
      for (let i = enemies.length - 1; i >= 0; i--) updateEnemy(enemies[i], step)
    },
  }
}

/** Showcase registration for `?show=enemies`. */
export const enemiesShowcase: ShowcaseModule = {
  Scene: com((): Mountable<GfxNode> => {
    const state = active ?? (active = createShowcaseState())
    const enemies = state.enemies
    return (
      <group>
        {enemies.map((enemy) =>
          enemy.kind === 'gull' ? (
            <Gull state={enemy} />
          ) : (
            <Hound state={enemy} />
          )
        )}
      </group>
    )
  }),
  view: () => {
    const state = active ?? (active = createShowcaseState())
    ;(window as unknown as { __enemiesShowcase?: ShowcaseState }).__enemiesShowcase = state
    ;(window as unknown as { __enemyRigs?: unknown }).__enemyRigs = { hound: getHoundRig(), gull: getGullRig() }
    return {
      cam: state.cam,
      target: state.target,
      update: (dt: number) => state.update(dt),
    }
  },
}
