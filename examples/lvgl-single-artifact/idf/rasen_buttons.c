/**
 * @file rasen_buttons.c
 * @brief Bridge the board's three ADC-ladder buttons to focus navigation.
 *
 * The board has no touchscreen. Three buttons — UP, DOWN, OK — are the only
 * input, so the UI is driven the way a keyboard-driven one is:
 *
 *   | button | action |
 *   |---|---|
 *   | UP     | focus previous widget |
 *   | DOWN   | focus next widget |
 *   | OK     | activate the focused widget |
 *
 * LVGL's group machinery owns the ring and the wrap; this file only maps the
 * physical buttons onto it. That keeps the mapping in one place and means a
 * handler written for a touchscreen tap works unchanged, because activation
 * sends the same `LV_EVENT_CLICKED`.
 *
 * The BSP delivers button events on its shared esp_timer task, which must not
 * touch LVGL. Events are therefore queued and applied from a task that holds
 * the LVGL lock, which is the same discipline the stock firmware uses.
 */

#include "bsp_button.h"
#include "bsp_display.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "lvgl.h"
#include "rasen_aot.h"

#include <stdbool.h>
#include <stdint.h>

/**
 * The app's input callback, if it defined one.
 *
 * FireflyTS's platform-callback convention: the compiler emits the symbol
 * unmangled for any `on*` function the app defines, and the platform probes it
 * here. `onInput` is registered in `src/platforms/builtins.ts` (feature
 * `input`), so the signature is checked at compile time — `(i32, i32): void`.
 *
 * Weak, so an app that does not define it still links: the buttons then drive
 * the focus ring, which is what makes a paged UI usable with three buttons.
 */
extern void onInput(int32_t code, int32_t event) __attribute__((weak));

static const char *TAG = "rasen_btn";

typedef struct {
    bsp_btn_t btn;
    bsp_btn_ev_t ev;
} btn_msg_t;

static QueueHandle_t s_queue;

static void on_button(bsp_btn_t btn, bsp_btn_ev_t ev, void *user) {
    (void)user;
    // PRESS and CLICK, for two different consumers.
    //
    // A widget that took the keys (a canvas) is a game, and a game has to react
    // to the press, not to the release: CLICK is only reported when the button
    // comes back up inside BSP_BTN_SHORT_PRESS_MS (180 ms), so holding it
    // produces a LONG instead and no CLICK at all. Forwarding only CLICK made
    // UP feel dead — a tap shorter than 180 ms worked, anything longer did
    // nothing.
    //
    // Focus navigation still wants CLICK: PRESS would move the ring on the way
    // down and CLICK would move it again on the way up.
    if (ev != BSP_BTN_PRESS && ev != BSP_BTN_CLICK) return;
    const btn_msg_t msg = {.btn = btn, .ev = ev};
    (void)xQueueSend(s_queue, &msg, 0);
}

static void button_task(void *arg) {
    (void)arg;
    btn_msg_t msg;
    for (;;) {
        if (xQueueReceive(s_queue, &msg, portMAX_DELAY) != pdTRUE) continue;
        // An app that defines `onInput` owns the buttons.
        //
        // That path takes no lock: it sets a ref and asks for a frame, and the
        // request only sets a flag the LVGL frame timer reads. Taking the lock
        // here was dropping every press, because the input task waits on a
        // mutex the render task holds while it draws a whole frame.
        //
        // The platform does not know what the board's inputs are, so it forwards
        // its own `(code, event)` pair and the app decides. Both PRESS and CLICK
        // are forwarded: a game reacts to the press, a menu to the click, and
        // only the app knows which it is.
        if (onInput) {
            if (msg.ev == BSP_BTN_PRESS || msg.ev == BSP_BTN_CLICK) {
                onInput((int32_t)msg.btn, (int32_t)msg.ev);
            }
            continue;
        }
        if (!bsp_lvgl_lock(1000)) {
            ESP_LOGW(TAG, "LVGL lock timeout, dropping event");
            continue;
        }
        {
            // No subscriber: the buttons drive the focus ring, which is what
            // makes a paged UI usable with three buttons and no touchscreen.
            // CLICK only — acting on PRESS would move the ring on the way down
            // and again on the way up.
            if (msg.ev != BSP_BTN_CLICK) {
                bsp_lvgl_unlock();
                continue;
            }
            switch (msg.btn) {
                case BSP_BTN_UP:
                    rasen_focus_prev();
                    break;
                case BSP_BTN_DOWN:
                    rasen_focus_next();
                    break;
                case BSP_BTN_OK:
                    rasen_focus_activate();
                    break;
            }
        }
        bsp_lvgl_unlock();
    }
}

void rasen_buttons_start(void) {
    s_queue = xQueueCreate(8, sizeof(btn_msg_t));
    if (!s_queue) {
        ESP_LOGE(TAG, "queue alloc failed");
        return;
    }
    if (bsp_button_init(on_button, NULL) != ESP_OK) {
        ESP_LOGE(TAG, "bsp_button_init failed");
        return;
    }
    if (xTaskCreate(button_task, "rasen_btn", 4096, NULL, 5, NULL) != pdPASS) {
        ESP_LOGE(TAG, "task create failed");
        return;
    }
    ESP_LOGI(TAG, "ready: UP/DOWN move focus, OK activates; onInput=%d", onInput != NULL);
}
