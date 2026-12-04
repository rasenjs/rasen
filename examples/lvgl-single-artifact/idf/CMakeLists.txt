# Rasen single-artifact demo, built as an ESP-IDF component.
#
# The display, SPI bus, and LVGL port come from `bsp` — the vendor's code, the
# same code the stock firmware runs. Rasen contributes the UI: `app.S` is
# FireflyTS output, `app_styles.c` is the static style tables, and
# `rasen_aot.c` is the runtime.
idf_component_register(
    SRCS "aot_main.c"
         "rasen_host.c"
         "app.S"
         "app_styles.c"
         "rasen_aot.c"
    INCLUDE_DIRS "."
    REQUIRES bsp
)
