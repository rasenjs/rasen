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
        if (!bsp_lvgl_lock(1000)) {
            ESP_LOGW(TAG, "LVGL lock timeout, dropping event");
            continue;
        }
        // A widget that took the keys (a canvas) gets them raw: a game wants
        // UP to flap, not to tab to the next widget.
        uint32_t key = 0;
        switch (msg.btn) {
            case BSP_BTN_UP: key = LV_KEY_UP; break;
            case BSP_BTN_DOWN: key = LV_KEY_DOWN; break;
            case BSP_BTN_OK: key = LV_KEY_ENTER; break;
        }
        // A key sink is a game, and a game reacts to the press. It must not also
        // see the CLICK that the same physical press produces on release: that
        // dispatched the key twice and every tap flapped twice, which read as
        // the bird jumping on its own.
        //
        // Focus navigation is the mirror image. It wants the CLICK only —
        // acting on PRESS would move the ring on the way down and again on the
        // way up.
        const bool is_press = msg.ev == BSP_BTN_PRESS;
        const bool sink = rasen_focus_is_key_sink(rasen_focus_focused());
        if (sink) {
            // `rasen_focus_key_sink` dispatches the key as a side effect, so it
            // is only called for the event that should reach the game.
            if (is_press) (void)rasen_focus_key_sink(rasen_focus_focused(), key);
        } else {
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
    ESP_LOGI(TAG, "ready: UP/DOWN move focus, OK activates");
}
