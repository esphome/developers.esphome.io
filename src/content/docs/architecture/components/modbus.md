---
title: "Modbus hub queries"
---

A component that is the UART of a `modbus` hub can ask the `modbus` component about the hubs on it instead of reading
the `modbus` config itself. The functions are plain functions in `esphome.components.modbus`, not coroutines. Each
takes the full config; `hub_roles()` and `server_addresses()` also take the UART's id as a string.

- `hub_roles(full, uart_id)` returns the roles (`"client"` or `"server"`) of the hubs on that UART, for final
  validation.
- `server_addresses(full, uart_id)` returns the sorted addresses of the server devices on those hubs. Server devices
  record their address in `final_validate_modbus_device(..., role="server")`, so call it from `to_code`, after final
  validation.
- `longest_client_wait_ms(full, skip_uart_ids)` returns `turnaround_time` plus `send_wait_time` of the slowest client
  hub whose UART is not in `skip_uart_ids`, or 0 without one.

These functions are available in ESPHome 2027.1.0 and later (esphome/esphome#23984).
