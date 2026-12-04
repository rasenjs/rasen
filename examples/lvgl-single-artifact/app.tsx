/**
 * Rasen on the FoloToy AI Passport — a paged device UI.
 *
 * The board is a 240×320 portrait wearable with three ADC-ladder buttons, a
 * battery gauge and an ES8311 codec. Portrait matters: 240px wide and 320px
 * tall is not much room, so the UI is **paged** rather than scrolled. One page
 * is visible at a time and the Page button cycles through them.
 *
 *   - **Three pages** (Status / Sensors / Settings), one visible at a time.
 *   - **Live sensor values** read through `declare function` FFI, so the
 *     lowering never sees the implementation.
 *   - **A derived value** (`batteryPct`) that reads two signals, which is the
 *     case the hoisted `bindInt` path cannot take — it needs a closure.
 *   - **Focus navigation**: no touchscreen, so every interactive widget joins a
 *     focus ring and the three buttons move through it.
 *
 * Everything here is one file. There is no "logic module" and "view module":
 * `sensor_crc16` is a pure function compiled by FireflyTS alongside the view,
 * and the component body is the only place the tree is described.
 *
 * ## What the lowering does with each shape
 *
 * | source | emitted |
 * |---|---|
 * | `{battery.value}` | `bindInt(w, battery, "%d")` — one observer, no closure |
 * | `{batteryPct()}` | a closure + `bindText` — reads two signals |
 * | `class="..."` | one `const lv_style_t` per distinct class string |
 * | `onClick={...}` | a closure handle, dispatched through `ff$callA` |
 * | `<button>` / `<slider>` | `focusAdd(w)` — joins the focus ring |
 */
import { com } from '@rasenjs/core'
import { ref } from '@rasenjs/reactive-signals'
import { run } from '@rasenjs/lvgl'

// ─── Host functions ────────────────────────────────────────────────────────
//
// Declared, not defined: the C side owns them. `declare function` gives the
// call a signature and the linker resolves the symbol, which is how a `.tsx`
// reaches the board's own drivers without a binding layer.

/** Battery state of charge, 0–100. */
declare function battery_soc(): number
/** Battery voltage in millivolts. */
declare function battery_mv(): number
/** A cheap checksum over the last N samples, standing in for a sensor read. */
declare function sensor_crc16(data: number, len: number): number
/** Milliseconds since boot. */
declare function uptime_ms(): number

const App = com(() => {
  const page = ref(0)
  const battery = ref(0)
  const voltage = ref(0)
  const ticks = ref(0)
  const brightness = ref(80)

  /**
   * A derived value over two signals.
   *
   * Deliberately not a single-cell binding: it reads `battery` and `voltage`,
   * so the hoisted `bindInt` path cannot take it and the lowering emits a
   * closure instead. That is the interesting case — it shows the un-hoisted
   * path is not a fallback for broken input but the correct answer for a
   * computation.
   */
  const batteryPct = () => {
    const soc = battery.value
    // Voltage sags under load, so the gauge is the average of the two.
    const fromMv = (voltage.value - 3300) / 9
    return (soc + fromMv) / 2
  }

  /** A checksum over the tick counter, so the value moves every second. */
  const checksum = () => sensor_crc16(ticks.value, 4)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800 p-4">
      {/* ── Header ───────────────────────────────────────────────────── */}
      <div class="flex flex-row w-full h-7 items-center justify-center">
        <label class="text-xl text-white">AI Passport</label>
      </div>

      {/* ── Page 0: Status ───────────────────────────────────────────── */}
      <div class="flex flex-col w-full h-56 gap-2" show={page.value === 0}>
        <label class="text-white">Charge: {battery.value}%</label>
        <label class="text-white">Voltage: {voltage.value} mV</label>
        <label class="text-white">Gauge: {batteryPct()}</label>
        <bar class="w-full" value={battery} />
      </div>

      {/* ── Page 1: Sensors ──────────────────────────────────────────── */}
      <div class="flex flex-col w-full h-56 gap-2" show={page.value === 1}>
        <label class="text-white">Ticks: {ticks.value}</label>
        <label class="text-white">CRC16: {checksum()}</label>
        <label class="text-white">Uptime: {uptime_ms()} ms</label>
      </div>

      {/* ── Page 2: Settings ─────────────────────────────────────────── */}
      <div class="flex flex-col w-full h-56 gap-2" show={page.value === 2}>
        <label class="text-white">Brightness: {brightness.value}%</label>
        <slider class="w-full" value={brightness} />
      </div>

      {/* ── Footer: the three physical buttons ───────────────────────── */}
      <div class="flex flex-row w-full h-8 gap-2 items-center justify-center">
        <button class="bg-blue-500 w-16 h-8 rounded-lg" onClick={() => (page.value = (page.value + 1) % 3)}>
          <label class="text-white">Page</label>
        </button>
        <button
          class="bg-green-500 w-16 h-8 rounded-lg"
          onClick={() => (brightness.value = brightness.value >= 100 ? 20 : brightness.value + 20)}
        >
          <label class="text-white">Light</label>
        </button>
        <button
          class="bg-red-500 w-16 h-8 rounded-lg"
          onClick={() => {
            battery.value = battery_soc()
            voltage.value = battery_mv()
          }}
        >
          <label class="text-white">Read</label>
        </button>
      </div>
    </div>
  )
})

run(App)
