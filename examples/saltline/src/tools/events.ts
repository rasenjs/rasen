/**
 * Tiny event bus — the original's `createEventBus`.
 */

export interface EventBus {
  on(event: string, handler: (payload: unknown) => void): () => void
  off(event: string, handler: (payload: unknown) => void): void
  emit(event: string, payload?: unknown): void
}

/** Create a simple typed event bus (`on`, `off`, `emit`). */
export function createEventBus(): EventBus {
  const handlers = new Map<string, Array<(payload: unknown) => void>>()
  return {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event)!.push(handler)
      return () => this.off(event, handler)
    },
    off(event, handler) {
      const list = handlers.get(event)
      if (!list) return
      const index = list.indexOf(handler)
      if (index >= 0) list.splice(index, 1)
    },
    emit(event, payload) {
      const list = handlers.get(event)
      if (!list) return
      for (const handler of list) {
        try {
          handler(payload)
        } catch (error) {
          console.error(`[events] handler for "${event}" threw`, error)
        }
      }
    },
  }
}
