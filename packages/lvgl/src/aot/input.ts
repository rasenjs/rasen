/**
 * @file input.ts
 * @brief The board's input channel.
 *
 * The runtime does not name the board's inputs. A three-button ADC ladder, a
 * touchscreen and a rotary encoder are all "input", and which one a board has
 * is the board's business — so this carries the platform's own `(code, event)`
 * pair and the app decides what they mean.
 *
 * ```ts
 * import { bindInput } from '@rasenjs/lvgl/input'
 *
 * const BUTTON_OK = 2
 * const EVENT_PRESS = 0
 *
 * bindInput(function (code: number, event: number) {
 *   if (code === BUTTON_OK && event === EVENT_PRESS) flap()
 * })
 * ```
 *
 * While a handler is installed the buttons belong to the app: the focus ring
 * does not also navigate, because a game wants UP to flap, not to tab to the
 * next widget.
 *
 * This is not a canvas concern. A canvas is a drawing surface; putting input on
 * it would make every canvas restate the device's capabilities, and a board
 * with no canvas would have no input at all.
 */

declare function rasen_input_set_handler(
  handler: ((code: number, event: number) => void) | undefined
): void

/** The app's handler, if it subscribed. */
export let inputHandler: ((code: number, event: number) => void) | undefined = undefined

/**
 * The exact closure object handed to C.
 *
 * The C side holds it in a static the collector cannot see, so it has to be
 * reachable from a root — and it must be the *same* object C holds, not a fresh
 * thunk per reference.
 */
export let inputHandle: ((code: number, event: number) => void) | undefined = undefined

/**
 * Subscribe to the board's input.
 *
 * One slot, not a list: one board, one app. Installing a handler also takes the
 * buttons away from the focus ring.
 */
export function bindInput(cb: (code: number, event: number) => void): void {
  inputHandler = cb
  inputHandle = inputDispatch
  rasen_input_set_handler(inputHandle)
}

/** The C side's entry point. */
export function inputDispatch(code: number, event: number): void {
  const handler = inputHandler
  if (handler !== undefined) handler(code, event)
}
