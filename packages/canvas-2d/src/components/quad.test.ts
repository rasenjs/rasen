/**
 * quad 组件测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setReactiveRuntime } from '@rasenjs/core'

import {
  createMockContext,
  createMockReactiveRuntime,
  waitForAsync
} from '../test-utils'
import { createRoot } from '../node'
import type { CanvasNode, Context2D } from '../node'
import { quad } from './quad'

describe('quad', () => {
  let ctx: Context2D
  let root: CanvasNode
  let cleanupFns: Array<(() => void) | undefined>

  beforeEach(() => {
    setReactiveRuntime(createMockReactiveRuntime())
    ctx = createMockContext()
    root = createRoot(ctx)
    cleanupFns = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      setTimeout(() => cb(performance.now()), 0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => {
    cleanupFns.forEach((fn) => fn?.())
    vi.unstubAllGlobals()
  })

  it('应该按给定顺序把四个点连成闭合路径', async () => {
    const mountable = quad({
      x0: 10,
      y0: 100,
      x1: 90,
      y1: 100,
      x2: 70,
      y2: 20,
      x3: 30,
      y3: 20,
      fill: 'red'
    })

    cleanupFns.push(mountable(root, undefined))
    await waitForAsync()

    const moveTo = (ctx.moveTo as ReturnType<typeof vi.fn>).mock.calls
    const lineTo = (ctx.lineTo as ReturnType<typeof vi.fn>).mock.calls
    expect(moveTo[0]).toEqual([10, 100])
    expect(lineTo[0]).toEqual([90, 100])
    expect(lineTo[1]).toEqual([70, 20])
    expect(lineTo[2]).toEqual([30, 20])
    expect(
      (ctx.closePath as ReturnType<typeof vi.fn>).mock.calls.length
    ).toBeGreaterThan(0)
    expect((ctx.fill as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0)
  })

  it('应该用八个坐标的包围盒作为边界', async () => {
    const mountable = quad({
      x0: 10,
      y0: 100,
      x1: 90,
      y1: 100,
      x2: 70,
      y2: 20,
      x3: 30,
      y3: 20,
      fill: 'red'
    })

    cleanupFns.push(mountable(root, undefined))
    await waitForAsync()

    const bounds = (root as any).children?.[0]?.bounds?.()
    // The quad's extreme x is the near-right corner, and its extreme y the near row.
    expect(bounds).toMatchObject({ x: 10, y: 20, width: 80, height: 80 })
  })

  it('应该接受 getter 形式的分量', async () => {
    // A prop the AOT compiler wraps in a getter has to be unwrapped here, or the
    // scene would draw with a function where it expects a coordinate.
    const dy = 40
    const mountable = quad({
      x0: 0,
      y0: () => dy,
      x1: 20,
      y1: () => dy,
      x2: 20,
      y2: 0,
      x3: 0,
      y3: 0,
      fill: 'red'
    })

    cleanupFns.push(mountable(root, undefined))
    await waitForAsync()

    const moveTo = (ctx.moveTo as ReturnType<typeof vi.fn>).mock.calls
    expect(moveTo[0]).toEqual([0, 40])
  })
})
