/**
 * @file ff_port.c
 * @brief Platform hooks the FireflyTS runtime expects.
 *
 * `runtime/gc/heap.c` is written for a bare-metal target: it asks the platform
 * for the current stack range (to scan it conservatively) and for a `print`
 * that writes to a console. Under ESP-IDF both have obvious answers.
 */

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

/**
 * Conservative stack scan range: from the current frame to the stack top.
 *
 * The scan is conservative, so a range that is too large only costs time. The
 * bounds come from the running task rather than a local's address, which the
 * compiler rightly rejects as dangling.
 */
void ff_gc_stack_range(uint32_t **sp, uint32_t **top) {
    void *frame = __builtin_frame_address(0);
    *sp = (uint32_t *)frame;
    *top = (uint32_t *)((uintptr_t)frame + 0x4000); // 16 KB above the frame
}

/** Console output for the runtime's diagnostics. */
void print(const char *s) { fputs(s, stdout); }

/**
 * Milliseconds since boot, for the runtime's timer queue (`heap.c`'s
 * `setTimeout`/`ff$drainTimers`). `esp_timer_get_time` is monotonic
 * microseconds, which is what the bare-metal `platform.c` builds its `millis`
 * from; a 64-bit microsecond count wrapped to 32 bits of milliseconds loops
 * about every 49.7 days.
 */
#include "esp_timer.h"
long millis(void) { return (long)(esp_timer_get_time() / 1000); }


/**
 * The GC heap.
 *
 * `runtime/gc/heap.c` expects the linker script to export `_heap_start` and
 * `_heap_end` — a contiguous region it can carve into objects. ESP-IDF has no
 * such symbols, and without them the runtime writes to address 0, which is the
 * `Store access fault` seen on the first allocation.
 *
 * Rather than hand it a fixed region, the runtime is pointed at a block from
 * the ESP-IDF allocator. 64 KB is enough for this UI (a handful of closures
 * and signals) and leaves the rest of the heap to LVGL and the WiFi stack.
 *
 */
#define FF_HEAP_BYTES (64 * 1024)

// The runtime asks for the range through these two functions rather than
// through linker symbols. Two independent symbols can be ordered either way by
// the linker, and `heapInit` computes `heap_hi - base` — a negative size if
// the end lands first, which corrupts the whole heap. One array with a
// computed end cannot be reordered.
//
// Static on purpose: taking it from the allocator was tried, to merge the hole
// it cuts with the rest of the heap and make room for a full-frame RGB565
// canvas. The largest contiguous block came out identical (114,688 B), because
// the region is fragmented by the BLE/WiFi allocations made before `app_main`
// rather than by this array. So the array stays simple and the canvas uses
// bands.
static char s_ff_heap[FF_HEAP_BYTES] __attribute__((aligned(8)));

char *ff_heap_lo(void) { return s_ff_heap; }
char *ff_heap_hi(void) { return s_ff_heap + FF_HEAP_BYTES; }

