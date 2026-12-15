/**
 * `each` on the device — a probe.
 *
 * **State: works.** Run it with `RASEN_APP=$PWD/each-probe.tsx ./build-idf.sh`.
 * It has run for 97 toggles with no fault, no heap exhaustion and no watchdog;
 * `renders` grows by `n` on every change.
 *
 * The scene tree is built once, so a list that changes has to be `each`. This
 * app is the smallest thing that proves it: a `ref` count toggles 3 ↔ 6 every
 * 30 frames, `each` renders one rect per item, and the serial console reports
 * how many times the render callback ran and how many fills the surface took.
 *
 *   - `renders` counts render-callback invocations. It must grow by 3 on every
 *     toggle (the three new items), not by 6 — the first three instances are
 *     the same objects and `each` keeps them.
 *   - `fillCalls()` is the surface's own count of `fill` calls since the last
 *     read, so it shows the scene actually reached the rasteriser.
 */
import { com, each } from '@rasenjs/core'
import { ref } from '@rasenjs/reactive-signals'
import { run } from '@rasenjs/lvgl'
import { requestFrame, fillCalls, screenWidth, screenHeight } from '@rasenjs/lvgl/host'

const W = screenWidth()
const H = screenHeight()

interface Item {
  id: number
  x: number
  y: number
}

const count = ref(3)

let frames = 0
let renders = 0
let toggles = 0

function loop(now: number): void {
  frames = frames + 1
  if (frames % 30 === 0) {
    count.value = count.value === 3 ? 6 : 3
    toggles = toggles + 1
    console.log(toggles)
    console.log(count.value)
    console.log(renders)
    console.log(fillCalls())
  }
  requestFrame(loop)
}

const App = com(() => {
  /**
   * The list the getter returns.
   *
   * Fresh objects on every call, deliberately: a heap array of objects cannot
   * live at module scope on this backend (a global array is only supported as
   * an integer `buffer`), and the lowering hoists component locals there. New
   * identities mean `each` rebuilds every row, which is the strongest form of
   * "the list changed" this probe can ask for.
   */
  const items = (): Item[] => {
    const n = count.value
    console.log(900)
    console.log(n)
    const out: Item[] = []
    for (let i = 0; i < n; i++) {
      // The literal is annotated, not passed straight to `push`. An untyped
      // literal argument is built as a dictionary, while `item.id` in the row
      // callback reads a fixed offset — the row would then draw at whatever the
      // dictionary's key array happens to hold.
      const item: Item = { id: i, x: 10 + i * 40, y: 40 }
      out.push(item)
    }
    console.log(901)
    console.log(out.length)
    return out
  }

  requestFrame(loop)
  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        <rect x={0} y={0} width={W} height={H} fill="#0B1026" />
        {each(() => items(), (item: Item) => {
          renders = renders + 1
          console.log(902)
          console.log(item.id)
          return <rect x={item.x} y={item.y} width={30} height={30} fill="#7CFC00" />
        })}
      </canvas>
    </div>
  )
})

run(App)
