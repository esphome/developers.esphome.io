---
title: "LVGL"
---

## Finding the colours used by a display

Call `get_display_colors(display_id)` during code generation to find the static colours LVGL uses on a display.
For example, an indexed display driver can count how often each RGB value occurs before allocating palette entries.

```python
from collections import Counter

from esphome.components.lvgl.colors import get_display_colors
from esphome.const import CONF_ID

colors = get_display_colors(config[CONF_ID])
counts = Counter(color.rgb for color in colors)
backgrounds = Counter(color.rgb for color in colors if color.is_background)
```

Each result has an `rgb` tuple of red, green and blue channel values and an `is_background` flag for background fills.
Counts include repeated values and validated defaults. They describe configuration occurrences, not pixel coverage.

The helper includes meter colours, both endpoints of colour animations and colours set by actions outside `lvgl:`.
An update follows its target widget, even if a button on another display triggers it. Mirrored displays share colours.
The driver still needs to handle intermediate animation shades and colours computed by lambdas.
The transparency key is excluded.

An empty list can also mean that LVGL does not use the display. If a driver option requires LVGL, check
`has_display(full_config.get(), config[CONF_ID])` during final validation. Import `has_display` from
`esphome.components.lvgl.colors` and `full_config` from `esphome.final_validate`.

These helpers are proposed in [esphome/esphome#25283](https://github.com/esphome/esphome/pull/25283).
