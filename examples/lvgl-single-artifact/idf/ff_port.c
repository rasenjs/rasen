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

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_private/freertos_debug.h"
#include "esp_cpu.h"

/**
 * Conservative stack scan range: from the current frame to the real end of the
 * running task's stack.
 *
 * The scan is conservative, so roots above the live frames only cost time; what
 * it must never do is read *past* the end. A fixed offset above the frame did
 * exactly that: small enough to stay inside the stack leaves roots unmarked,
 * large enough to cover the deepest frame reads into whatever happens to be
 * mapped above it. Neither is knowable from inside the function — the stack a
 * collection runs on depends on which task called in (the GC also steps from
 * the LVGL task's timer callback), so ask FreeRTOS for that task's end.
 *
 * The handle must be the *current* task's, spelled out. `vTaskGetSnapshot`
 * validates its argument with `portVALID_TCB_MEM`, which is
 * `esp_ptr_internal(ptr) && esp_ptr_byte_accessible(ptr)` — both false for
 * NULL — so passing NULL does not mean "me", it means "invalid" and returns
 * pdFALSE. The fallback below then sets `top = sp`, the scan covers nothing,
 * and the collector sees only the globals and the recent-allocation ring. A
 * list array that lives solely in a caller's frame is then freed while the
 * loop that owns it is still walking it: `items.length` reads the undefined
 * sentinel out of the block's reused first word.
 */
void ff_gc_stack_range(uint32_t **sp, uint32_t **top) {
    void *frame = __builtin_frame_address(0);
    *sp = (uint32_t *)frame;

    TaskSnapshot_t snap;
    if (vTaskGetSnapshot(xTaskGetCurrentTaskHandle(), &snap) == pdTRUE &&
        snap.pxEndOfStack != NULL) {
        /* `pxEndOfStack` is the highest valid address of the stack (FreeRTOS
         * documents it that way and sets it to `pxStack + depth - 1` for the
         * downward-growing RISC-V port), which is the upper bound a scan from
         * the current frame needs. */
        *top = (uint32_t *)snap.pxEndOfStack;
        return;
    }
    /* No TCB access: fall back to the frame, which scans nothing extra. */
    *top = (uint32_t *)frame;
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


/**
 * CPU cycle counter.
 *
 * The runtime's `cycles()` builtin reads the platform's free-running counter;
 * the bare-metal ESP32-C3 port reads the `mcycle` CSR, but under ESP-IDF the
 * symbol is left for the application to provide.
 *
 * Not a bare `csrr %0, mcycle`: the C3 does not implement that CSR, and the
 * instruction faults (`Illegal instruction`, MTVAL 0xb0002573). The portable
 * counter is `esp_cpu_get_cycle_count`, which the architecture layer maps onto
 * whatever the part actually has.
 */
unsigned int cycles(void)
{
    return (unsigned int)esp_cpu_get_cycle_count();
}

/** UART number printing, for profiling probes.
 *
 * The bare-metal port writes through its own console; the IDF port leaves the
 * symbol to the application, so probes in a device build need it here.
 */
void printNum(int v)
{
    printf("%d\n", (int)v);
}
