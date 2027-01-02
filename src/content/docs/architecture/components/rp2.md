---
title: "RP2"
---

## Checking for PSRAM support

Use `rp2.board_id_has_psram(board_id)` to check whether Arduino-Pico supports PSRAM on a board.
For example, an RP2 display driver that needs PSRAM for its framebuffer can check the selected board during validation.

```python
from esphome.components import rp2
import esphome.config_validation as cv
from esphome.types import ConfigType


def _validate_psram(config: ConfigType) -> ConfigType:
    board = rp2.get_board()
    if not rp2.board_id_has_psram(board):
        raise cv.Invalid(f"{board} lacks the PSRAM support required by this display")
    return config


FINAL_VALIDATE_SCHEMA = _validate_psram
```

For known boards, the helper returns `True` if the RP2350 variant header defines `RP2350_PSRAM_CS`.
For example, it returns `True` for `pimoroni_pico_plus_2w` and `False` for `rpipico2w`.
It also returns `True` for unknown board IDs so custom boards can pass validation.

Always check that allocation succeeds at runtime. The board may lack a PSRAM chip or have too little free memory.

`rp2.board_id_has_psram()` is available in ESPHome 2027.1.0 and later
([esphome/esphome#25199](https://github.com/esphome/esphome/pull/25199)).
