import { describe, it, expect } from 'vitest'
import ts from 'typescript'
import { resolve } from 'node:path'

const REPO_ROOT = resolve(__dirname, '../../../../..')

const CANVAS_DEVICE = resolve(REPO_ROOT, 'packages/lvgl/src/aot/canvas.ts')
const CANVAS_CORE = resolve(REPO_ROOT, 'packages/canvas-2d/src/types-core.ts')

/** Ordered member names of an interface declaration, as the compiler lays them out. */
function membersOf(file: string, iface: string): string[] {
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noEmit: true,
    skipLibCheck: true
  })
  const checker = program.getTypeChecker()
  let found: string[] | undefined
  for (const sf of program.getSourceFiles()) {
    if (!sf.fileName.endsWith(file.slice(file.lastIndexOf('/') + 1))) continue
    ts.forEachChild(sf, (node) => {
      if (ts.isInterfaceDeclaration(node) && node.name.text === iface) {
        found = checker.getPropertiesOfType(checker.getTypeAtLocation(node)).map((p) => p.name)
      }
    })
  }
  if (found === undefined) throw new Error(`interface ${iface} not found in ${file}`)
  return found
}

describe('DeviceContext2D layout', () => {
  // The context object is built as the device type and read as `Context2D`, and
  // both reach their fields by index. A member the device declaration omits is
  // not "undefined" — the slot is simply absent, so a write to it lands on the
  // next heap block. `miterLimit` at index 42 against a 37-slot object cleared
  // a block header and turned the next allocation into a load fault. A member
  // in the wrong position reads as its neighbour instead.
  it('matches Context2D member for member, in the same order', () => {
    const core = membersOf(CANVAS_CORE, 'Context2D')
    const device = membersOf(CANVAS_DEVICE, 'DeviceContext2D')

    expect(core.length).toBeGreaterThan(0)

    // Every member the renderer reads has to exist at the same index. Compared
    // as a prefix so `handle`, which only the device context carries, is allowed
    // to trail; anything else diverging is a bug.
    for (let i = 0; i < core.length; i++) {
      expect(`${i}: ${device[i]}`, `member ${i} of DeviceContext2D`).toBe(`${i}: ${core[i]}`)
    }

    // `handle` is the sole addition, and it must stay last so the shared members
    // keep the positions `Context2D` gives them.
    expect(device.slice(core.length)).toEqual(['handle'])
  })
})
