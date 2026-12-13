---
title: "LibreTiny"
---

## Family components

Each LibreTiny chip family (`bk72xx`, `rtl87xx`, `ln882x`) is its own target platform component. Its `__init__.py`
and `boards.py` are written by `esphome/components/libretiny/generate_components.py` from the boards that ltchiptool
knows; do not edit them by hand. Code that all families share goes in the `libretiny` component.

What is special to one family goes in two optional files next to the generated ones. The generator looks for these
names, defined at module level, and adds the matching imports and calls to the generated `__init__.py`:

- `gpio.py`:
  - `validate_pin(value)`: an extra check for a pin number of the family.
  - `validate_usage(value)`: an extra check for a whole pin configuration, for example a mode the pin cannot use.
- `schema.py`:
  - `COMPONENT_SCHEMA`: a dict of options added to the family's platform schema.
  - `COMPONENT_PIN_SCHEMA`: a dict added to the family's pin schema.
  - `FINAL_VALIDATE_SCHEMA`: final validation for the family's options, for example a check against the board.
  - `component_extra_to_code(config)`: a coroutine that the generated `to_code()` awaits after
    `libretiny.component_to_code()`, for the code or build options that the family's options select.

A name that only appears in a comment or a docstring is not picked up. Run the generator again after adding or
removing one of these names.

```python
# esphome/components/<family>/schema.py
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.const import CONF_BOARD
from esphome.types import ConfigType

CONF_FAST_BOOT = "fast_boot"
SLOW_BOOT_BOARDS = ("board-a",)

COMPONENT_SCHEMA = {
    cv.Optional(CONF_FAST_BOOT, default=False): cv.boolean,
}


def _final_validate(config: ConfigType) -> ConfigType:
    if config[CONF_FAST_BOOT] and config[CONF_BOARD] in SLOW_BOOT_BOARDS:
        raise cv.Invalid(f"{config[CONF_BOARD]} cannot boot fast", path=[CONF_FAST_BOOT])
    return config


FINAL_VALIDATE_SCHEMA = _final_validate


async def component_extra_to_code(config: ConfigType) -> None:
    if config[CONF_FAST_BOOT]:
        cg.add_build_flag("-DFAMILY_FAST_BOOT")
```

`FINAL_VALIDATE_SCHEMA`, `component_extra_to_code()` and `validate_usage()` are available in ESPHome 2027.1.0 and
later (esphome/esphome#24206).
