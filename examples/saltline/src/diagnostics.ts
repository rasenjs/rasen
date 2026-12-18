/**
 * Error capture and fatal-error presentation — the original's
 * `src/app/diagnostics.js`.
 *
 * The debug/test modes read `window.__frames`, `window.__ready`,
 * `window.__errors` and `window.__fatal`; the benchmark overlay prints the
 * error list.
 */

declare global {
  interface Window {
    __frames: number
    __ready: boolean
    __fatal: string | null
    __errors: string[]
  }
}

window.__frames = 0
window.__ready = false
window.__fatal = null
window.__errors = []

/** Display a fatal error banner and record it for the screenshot harness. */
export function showFatalError(message: unknown): void {
  window.__fatal = String(message)
  console.error('[fatal] ' + message)
  let el = document.getElementById('fatal')
  if (!el) {
    el = document.createElement('div')
    el.id = 'fatal'
    document.getElementById('app')?.appendChild(el)
  }
  el.textContent = 'Saltline could not start: ' + message
}

window.addEventListener('error', (event) => {
  window.__errors.push(String(event.message))
})

{
  const original = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    try {
      window.__errors.push(
        args
          .map((arg) => (arg && (arg as Error).stack) || String(arg))
          .join(' ')
          .slice(0, 400)
      )
    } catch {
      // ignore
    }
    original(...args)
  }
}
