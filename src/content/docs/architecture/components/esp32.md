---
title: "ESP32"
---

## Reading the ESP32 configuration

A component that depends on an `esp32:` setting asks the `esp32` platform for it instead of reading the esp32 config
itself, so it keeps working when esp32 changes how it stores that setting.

- `esp32.execute_from_psram()`: whether `execute_from_psram` is on under `esp32: framework: advanced:`. It works in
  final validation and in `to_code`.
- `esp32.user_sdkconfig_bool(name)`: a yes/no option from the user's `esp32: framework: sdkconfig_options:`.
  It returns `True` for `y`, `False` for `n` (in any case) and `None` when the user did not set it or set something
  else, so a check can tell "off" from "left at the ESP-IDF default".

```python
from esphome.components import esp32
import esphome.config_validation as cv
from esphome.types import ConfigType

CONF_TASK_CORE = "task_core"


def _final_validate(config: ConfigType) -> ConfigType:
    if config[CONF_TASK_CORE] == 1 and esp32.user_sdkconfig_bool("CONFIG_FREERTOS_UNICORE"):
        raise cv.Invalid("task_core: 1 requires FreeRTOS dual-core mode")
    return config


FINAL_VALIDATE_SCHEMA = _final_validate
```

`esp32.user_sdkconfig_bool()` reads the full configuration, so it only works during final validation, not in
`to_code`.

`esp32.execute_from_psram()` is recorded while the esp32 config is validated, so `to_code` can use it to generate
different code when the firmware runs from PSRAM:

```python
from esphome.components import esp32
from esphome.types import ConfigType


async def to_code(config: ConfigType) -> None:
    # Code run from flash waits while flash is written, so the interrupt must not depend on it
    if not esp32.execute_from_psram():
        esp32.add_idf_sdkconfig_option("CONFIG_LCD_DSI_ISR_CACHE_SAFE", True)
```

Both helpers are available in ESPHome 2026.12.0 and later (esphome/esphome#23524, esphome/esphome#23575).
`esp32.execute_from_psram()` works in `to_code` in ESPHome 2027.1.0 and later (esphome/esphome#23816).

## Receiving on a UART while the flash is written

While the ESP32 erases or writes its own flash, code that runs from flash waits, interrupt handlers included. The
UART interrupt handler runs from flash by default, so the receive FIFO of the UART (128 bytes) overflows within
milliseconds at usual baud rates, and the component reading the UART gets a line with bytes missing.

A component that reads a UART while it writes the flash, for example while it stages a download in an OTA
partition, may ask the `esp32` platform to keep the handler running:

```python
from esphome.components import esp32
from esphome.types import ConfigType


async def to_code(config: ConfigType) -> None:
    # The download is written to the flash while the device on the UART keeps sending
    esp32.require_uart_isr_iram()
```

`esp32.require_uart_isr_iram()` sets `CONFIG_UART_ISR_IN_IRAM` and keeps the interrupt functions of the ring buffer
in IRAM, which that option depends on. Never write either flag from a component. The option is for the whole build:
it applies to every UART of the device and costs about 2 KB of RAM, so only ask for it when the component really
writes the flash while it receives.

Call it from `to_code` at the default priority; the `esp32` platform applies the requests after all components have
run. It is available in ESPHome 2027.1.0 and later (esphome/esphome#25206).
