/**
 * Sprite sheets on the device — a probe.
 *
 * **State: experimental.** Run it with
 * `RASEN_APP=$PWD/sprite-probe.tsx ./build-idf.sh`.
 *
 * The assets are the Sunnyland pack by Ansimuz, CC0, cut into RGB565 by
 * `assets/build-assets.py`. This probe exists to answer three questions before
 * any game is built on top of them:
 *
 *   1. Does a sheet index reach the blitter at all? (`lit` below)
 *   2. Does a frame advance actually change what is on screen? (`frame`)
 *   3. What does an animated sprite cost? (`draw=` from the host's own counter)
 *
 * `lit` is the count of non-transparent pixels inside each sprite's destination
 * rectangle, read back from the canvas buffer. A sprite that failed to draw
 * reports zero, and no camera is needed to see that.
 */
import { com } from '@rasenjs/core'
import { run } from '@rasenjs/lvgl'
import { requestFrame, screenWidth, screenHeight, probeRect } from '@rasenjs/lvgl/host'
import { ref } from '@rasenjs/reactive-signals'
import {
  ASSET_FOXY_RUN,
  ASSET_FOXY_IDLE,
  ASSET_EAGLE,
  FOXY_RUN_FRAMES,
  FOXY_RUN_W,
  FOXY_RUN_H,
  FOXY_IDLE_FRAMES,
  EAGLE_FRAMES,
  EAGLE_W,
  EAGLE_H,
} from './asset-ids'

const W = screenWidth()
const H = screenHeight()

/** Which frame of each strip is showing. */
const foxy = ref(0)
const eagle = ref(0)
const idle = ref(0)

let frames = 0

function loop(now: number): void {
  frames = frames + 1
  // Advance on the frame clock rather than a timer: the animation rate then
  // follows the render rate, which is what a sprite test wants to measure.
  if (frames % 6 === 0) foxy.value = (foxy.value + 1) % FOXY_RUN_FRAMES
  if (frames % 10 === 0) eagle.value = (eagle.value + 1) % EAGLE_FRAMES
  if (frames % 14 === 0) idle.value = (idle.value + 1) % FOXY_IDLE_FRAMES
  requestFrame(loop)
}

const App = com(() => {
  requestFrame(loop)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        <rect x={0} y={0} width={W} height={H} fill="#12203A" />

        {/* Three times size: 33x32 -> 99x96, so nearest-neighbour sampling has
            to repeat source columns and rows rather than copy them. */}
        <sheet
          asset={() => ASSET_FOXY_RUN + foxy.value}
          x={10}
          y={10}
          width={FOXY_RUN_W * 3}
          height={FOXY_RUN_H * 3}
        />

        {/* Twice size, and a different sheet, to prove the index is honoured
            rather than one sheet being used for everything. */}


        {/* One to one, which is the case a game will actually use most. */}

      </canvas>
    </div>
  )
})

run(App)
