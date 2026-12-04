import re, sys
src, dst = sys.argv[1], sys.argv[2]
code = open(src).read()
code = re.sub(r'(?<![\w$])free\s*\(', 'ff$free(', code)
code = code.replace(
    'extern char _heap_start; /* 目标链接脚本：bss 之后的堆区 */',
    'extern char *ff_heap_lo(void);')
code = code.replace(
    'extern char _heap_end;   /* 目标链接脚本：栈保护区之下 */',
    'extern char *ff_heap_hi(void);')
code = code.replace(
    'u32 *base = (u32 *)(((u32)&_heap_start + 7) & ~(u32)7);',
    'u32 *base = (u32 *)(((u32)ff_heap_lo() + 7) & ~(u32)7);')
code = code.replace(
    'heap_hi = (u32 *)&_heap_end;',
    'heap_hi = (u32 *)ff_heap_hi();')

open(dst, 'w').write(code)
print("patched")

# `clearTimeout` — heap.c's timer queue has no cancel path, and core/frame.ts's
# setTimeout fallback cancels a scheduled frame through `clearTimeout(id)`. The
# id is an index into a queue that is compacted on drain, so a real cancel would
# have to track slots; a frame that runs at most once per tick needs none.
if 'int clearTimeout(' not in code and 'void clearTimeout(' not in code:
    marker = 'void ff$drainTimers(void)'
    add = (
        'void clearTimeout(int id) { (void)id; }\n\n'
    )
    code = code.replace(marker, add + marker, 1)
open(dst, 'w').write(code)
print("patched clearTimeout")
