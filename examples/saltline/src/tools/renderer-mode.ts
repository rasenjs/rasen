/**
 * Render backend selection — WebGL2 (default) or WebGPU.
 *
 * The backend is chosen before the scene mounts: the WebGPU device request is
 * async and `packages/dom`'s canvas bridge needs the device in hand when it
 * mounts synchronously. Switching therefore reloads the page with the new
 * `?renderer=` value (the same contract the original uses for its own
 * renderer switch).
 *
 *   ?renderer=webgl2 | webgpu      explicit choice (also persisted)
 *   ?renderer=auto                 WebGPU when the browser offers it, else WebGL2
 *
 * A machine without WebGPU falls back to WebGL2 and records why.
 */

export type RendererBackend = 'webgl2' | 'webgpu'

const STORAGE_KEY = 'saltline:renderer'

/** The URL param value, or null when the URL does not name one. */
function paramValue(): string | null {
  if (typeof location === 'undefined') return null
  const value = new URLSearchParams(location.search).get('renderer')
  return value ? value.toLowerCase() : null
}

function storedValue(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

/** The backend the user asked for, before checking availability. */
export function requestedBackend(): RendererBackend | 'auto' {
  const fromUrl = paramValue()
  if (fromUrl === 'webgpu' || fromUrl === 'gpu') return 'webgpu'
  if (fromUrl === 'webgl2' || fromUrl === 'webgl') return 'webgl2'
  if (fromUrl === 'auto') return 'auto'
  const stored = storedValue()
  if (stored === 'webgpu') return 'webgpu'
  return 'webgl2'
}

/** Persist the choice and reload into it. */
export function switchBackend(backend: RendererBackend): void {
  try {
    localStorage.setItem(STORAGE_KEY, backend)
  } catch {
    // Private mode: the URL param below still carries the choice for this load.
  }
  if (typeof location === 'undefined') return
  const url = new URL(location.href)
  url.searchParams.set('renderer', backend)
  location.replace(url.toString())
}

/** True when the browser exposes a WebGPU adapter. */
export async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) !== null
  } catch {
    return false
  }
}

let cachedDevice: GPUDevice | null = null

/**
 * Acquire the WebGPU device once. Returns null when WebGPU is unavailable or
 * the request is rejected — the caller then falls back to WebGL2.
 */
export async function acquireWebGpuDevice(): Promise<GPUDevice | null> {
  if (cachedDevice) return cachedDevice
  const gpu = (navigator as Navigator & {
    gpu?: {
      requestAdapter(options?: unknown): Promise<{
        requestDevice(descriptor?: unknown): Promise<GPUDevice>
      } | null>
    }
  }).gpu
  if (!gpu) return null
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return null
    cachedDevice = await adapter.requestDevice()
    return cachedDevice
  } catch (error) {
    console.warn('[saltline] WebGPU unavailable, falling back to WebGL2:', error)
    return null
  }
}

/** The device acquired by {@link acquireWebGpuDevice}, for the canvas bridge. */
export function webGpuDevice(): GPUDevice | null {
  return cachedDevice
}

/** The backend resolved at startup (after the availability check). */
let active: RendererBackend = 'webgl2'

/** Return the active rendering backend (from URL override or platform default). */
export function activeBackend(): RendererBackend {
  return active
}

/** Override the active rendering backend. */
export function setActiveBackend(backend: RendererBackend): void {
  active = backend
}

/** True when the active backend is WebGPU. */
export function isWebGpu(): boolean {
  return active === 'webgpu'
}
