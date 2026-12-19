---
title: "Modbus"
---

## Hub queries

A component that is the UART of a `modbus` hub can ask the `modbus` component about the hubs on it instead of reading
the `modbus` config itself. The functions are plain functions in `esphome.components.modbus`, not coroutines. Each
takes the full config; `hub_roles()` and `server_addresses()` also take the UART's id as a string.

- `hub_roles(full, uart_id)` returns the roles (`"client"` or `"server"`) of the hubs on that UART. It reads only the
  configuration, so it works in final validation and in `to_code`.
- `server_addresses(full, uart_id)` returns the sorted addresses of the server devices on those hubs. Server devices
  record their address in `final_validate_modbus_device(..., role="server")`, so call it from `to_code`, after final
  validation.
- `longest_client_wait_ms(full, skip_uart_ids)` returns `turnaround_time` plus `send_wait_time` of the slowest client
  hub whose UART is not in `skip_uart_ids`, or 0 if there is no such hub. `skip_uart_ids` is a set of UART ids as
  strings.

`full` is the whole configuration: `fv.full_config.get()` in final validation, `CORE.config` in `to_code`.

```python
from esphome.components import modbus
from esphome.const import CONF_ID
from esphome.core import CORE
from esphome.types import ConfigType


async def to_code(config: ConfigType) -> None:
    full = CORE.config
    uart_id = str(config[CONF_ID])  # this component is the hub's UART
    if "server" in modbus.hub_roles(full, uart_id):
        for address in modbus.server_addresses(full, uart_id):
            ...
```

These functions are available in ESPHome 2027.1.0 and later (esphome/esphome#23984).
