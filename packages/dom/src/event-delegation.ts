/**
 * Global event delegation subsystem (opt-in).
 *
 * When enabled via {@link configureEventDelegation}, `on()` (bindings.ts
 * facade) stops attaching per-element listeners and instead stores the
 * handler in a per-element bag under a symbol key. One listener per event
 * type on the delegation root dispatches to the nearest registered ancestor
 * of `event.target` — O(N·listeners) becomes O(1) listeners.
 *
 * Handlers live ON the element (same design as Svelte 5's `delegated()` /
 * Solid's `$$click`): when a subtree is discarded, its handlers are collected
 * by the GC together with the elements — no central registry to prune, no
 * removeEventListener teardown for dead nodes. The per-element remover only
 * detaches the handler while the element is still alive.
 *
 * Only known-bubbling event types delegate; anything else (focus/blur/
 * scroll/mouseenter…) silently never reaches a root listener, so those fall
 * back to direct attachment even while delegation is enabled.
 */

// ---------------------------------------------------------------------------
// Event delegation (P4 opt-in)
//
// When enabled, on() stops attaching per-element listeners and instead stores
// the handler in a per-element bag under a symbol key. One listener per event
// type on the delegation root dispatches to the nearest registered ancestor
// of event.target. Turns O(N·listeners) into O(1) listeners + zero teardown
// bookkeeping for discarded subtrees.
// ---------------------------------------------------------------------------

/** Per-element handler bag: element[EVENTS][type] -> handler. Symbol key so
 *  it never collides with DOM attributes or framework expandos, and never
 *  serializes into markup. */
const EVENTS: unique symbol = Symbol('rasen-events')

type HandlerBag = Record<string, EventListenerOrEventListenerObject>

let delegateRoot: Document | Element | null = null
const attachedRootEvents = new Set<string>()

/**
 * Depth of an in-progress structural discard (see
 * {@link enterDiscardListeners}). While non-zero, listener removers are
 * no-ops: the subtree they belong to is being dropped wholesale, so every
 * `removeEventListener` would be a native call against a node that no longer
 * has a dispatch path.
 */
let discardDepth = 0

/**
 * Open a structural-discard window; returns its closer. Listener removers
 * become no-ops until the closer runs — see {@link attachEvent} for the
 * contract and why the window exists.
 */
export function enterDiscardListeners(): () => void {
  discardDepth++
  let closed = false
  return () => {
    if (closed) return
    closed = true
    discardDepth--
  }
}

function rootDispatch(event: Event): void {
  let node = event.target as Element | null
  while (node && node.nodeType === 1) {
    const bag = (node as unknown as Record<symbol, HandlerBag | undefined>)[
      EVENTS
    ]
    const handler = bag?.[event.type]
    if (handler !== undefined) {
      ;(handler as (e: Event) => void).call(node, event)
      return
    }
    node = node.parentElement
  }
}

function ensureRootListener(event: string): void {
  if (!delegateRoot || attachedRootEvents.has(event)) return
  delegateRoot.addEventListener(event, rootDispatch)
  attachedRootEvents.add(event)
}

/** Delegation-aware attach used by the bindings `on()` facade:
 *  bubbling event types store the handler on the element itself (no
 *  per-element listener, no central registry); non-delegatable types attach
 *  directly. Returns its remover. */
export function attachEvent(
  el: Element,
  event: string,
  handler: EventListenerOrEventListenerObject
): () => void {
  if (delegateRoot === null || !DELEGATABLE_EVENTS.has(event)) {
    el.addEventListener(event, handler)
    return () => {
      // Inside a structural discard (`each()` clear removes the whole row
      // region from the document before running per-row teardown) the element
      // is already detached: it has no dispatch path left, and its listener is
      // collected together with the node. Detaching then is unobservable work —
      // and for a 1,000-row Clear it was 2,000 native calls, the entire DOM-op
      // budget of the phase (2,005 ops vs Vue Vapor's 2). Outside that window
      // the removal is unconditional, so `off()` on a detached-but-alive
      // element still behaves exactly as before.
      if (discardDepth > 0) return
      el.removeEventListener(event, handler)
    }
  }

  const host = el as unknown as Record<symbol, HandlerBag | undefined>
  let bag = host[EVENTS]
  if (!bag) {
    bag = host[EVENTS] = {}
  }
  bag[event] = handler
  ensureRootListener(event)
  // Detach only matters while the element is alive; discarded subtrees take
  // their bags with them to the GC.
  return () => {
    if (bag && bag[event] === handler) {
      delete bag[event]
    }
  }
}

export function configureEventDelegation(enabled: boolean): void {
  if (enabled && delegateRoot === null) {
    delegateRoot = document
  }
  if (!enabled) {
    // Remove root listeners; dispatch paths disappear with them. Handler bags
    // left on still-alive elements are inert (no dispatch path) and are
    // reclaimed by the GC once those elements become unreachable.
    if (delegateRoot) {
      for (const evt of attachedRootEvents) {
        delegateRoot.removeEventListener(evt, rootDispatch)
      }
      attachedRootEvents.clear()
    }
    delegateRoot = null
  }
}

/** Event types safe for delegation — they bubble to the root in every
 *  browser. Anything else (focus/blur/scroll/mouseenter/load…) silently
 *  never reaches a root listener, so on() falls back to direct attachment
 *  for those even while delegation is enabled. */
const DELEGATABLE_EVENTS = new Set([
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'mousedown',
  'mouseup',
  'mousemove',
  'mouseover',
  'mouseout',
  'wheel',
  'keydown',
  'keyup',
  'input',
  'change',
  'submit',
  'pointerdown',
  'pointerup',
  'pointermove',
  'pointerover',
  'pointerout',
  'touchstart',
  'touchend',
  'touchmove',
  'touchcancel',
])
