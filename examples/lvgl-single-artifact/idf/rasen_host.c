/**
 * @file rasen_host.c
 * @brief Host-side symbols the generated code calls but cannot define.
 *
 * The lowering emits calls to these; each is declared in the `.tsx` with
 * `declare function`, so the TypeScript side has a signature and the linker
 * resolves the symbol here. That is the whole FFI: no binding layer, no
 * generated glue, just a symbol the linker finds.
 */

#include "bsp_battery.h"
#include "lvgl.h"
#include "esp_log.h"
#include "esp_timer.h"

#include <stdint.h>

/** The screen the generated `main` mounts into. */
lv_obj_t *rasen_screen(void) { return lv_screen_active(); }

/**
 * Battery state of charge, 0–100.
 *
 * The BSP reads the fuel gauge over I2C; a board without one returns a fixed
 * value, so the UI still has something to show.
 */
int32_t battery_soc(void) {
    int soc = bsp_battery_soc();
    return soc < 0 ? 0 : soc;
}

/** Battery voltage in millivolts. */
int32_t battery_mv(void) {
    int mv = bsp_battery_mv();
    return mv < 0 ? 0 : mv;
}

/**
 * A stand-in for a real sensor read.
 *
 * The point of the example is that this function is *not* visible to the
 * lowering: `app.tsx` only declares its signature, and the call survives into
 * the generated closure unchanged.
 */
int32_t sensor_crc16(int32_t data, int32_t len) {
    uint32_t crc = 0xFFFFu;
    for (int32_t i = 0; i < len; i++) {
        crc ^= (uint32_t)(data + i) & 0xFFu;
        for (int bit = 0; bit < 8; bit++) {
            crc = (crc & 1u) ? (crc >> 1) ^ 0xA001u : crc >> 1;
        }
    }
    return (int32_t)(crc & 0x7FFFu);
}

/** Milliseconds since boot. */
int32_t uptime_ms(void) {
    return (int32_t)(esp_timer_get_time() / 1000);
}
