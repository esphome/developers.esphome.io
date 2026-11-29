---
title: "Console Readers Must Request the Console"
date: 2026-11-29
authors: bdraco
---

The logger now sets up only what it needs to write logs on its serial port. Receiving on that port gets the smallest buffer the platform allows, or is turned off, unless a component asks for the console with `logger.request_console()`. A component that reads input from the logger's port without asking for it gets nothing, or loses anything the host sends faster than the component reads it.

This is a **developer breaking change** for external components in **ESPHome 2026.12.0 and later**.

<!-- excerpt -->

## Background

Most configurations never read the logger's serial port, but the logger kept a receive buffer on the heap for it anyway. These changes free that memory unless a component calls `logger.request_console()`:

| Platform and port | Without `request_console()` | With it | Change |
| -------- | ------------ | -------- | -------- |
| ESP32, USB Serial/JTAG | 65-byte receive buffer (was 512) | 512 bytes | [PR #23171](https://github.com/esphome/esphome/pull/23171) |
| ESP8266, UART0 and UART0_SWAP | transmit only, nothing is received (was a 256-byte buffer) | 256 bytes, as before | [PR #23174](https://github.com/esphome/esphome/pull/23174) |

`request_console()` was added in [PR #22597](https://github.com/esphome/esphome/pull/22597), and improv_serial already calls it.

USB Serial/JTAG is the default `hardware_uart` on the ESP32-C3, C5, C6, H2 and other chips that have it. The ESP32 UART ports already use their minimum receive buffer since 2026.10.0 ([PR #14168](https://github.com/esphome/esphome/pull/14168)) and are unchanged.

## Who This Affects

**External components** that read the logger's serial port directly, for example through:

- `stdin` (`getchar()`, `fgets()`, `read()` on file descriptor 0) or `usb_serial_jtag_read_bytes()` on ESP32
- `Serial.read()` on ESP8266

On ESP8266 these reads now return nothing. On ESP32 with USB Serial/JTAG, typing by hand still works, because each key press is a small packet, but pasted text, scripts and other programs that send more than 64 bytes at once are cut off.

**Lambdas in YAML configurations** cannot call `request_console()`. On ESP8266, a `uart:` bus on the logger's pins (GPIO1 and GPIO3) opens the port for receiving again. For USB Serial/JTAG, ask in the #devs channel if a lambda of yours reads the console.

## Migration Guide

Call `request_console()` from the component's `to_code`:

```python
from esphome.components.logger import request_console


async def to_code(config):
    ...
    request_console()
```

This restores the receive buffer and also compiles in `Logger::console_read()` and `Logger::console_write()`, which read and write raw bytes on whichever port the logger uses, so the component does not need code for each platform:

```cpp
uint8_t byte;
while (logger::global_logger->console_read(byte)) {
  this->handle_byte_(byte);
}
```

## Supporting Multiple ESPHome Versions

`request_console()` does not exist before 2026.12.0, and older versions keep the receive buffer, so skip the call when it is missing:

```python
try:
    from esphome.components.logger import request_console
except ImportError:  # before 2026.12.0
    request_console = None


async def to_code(config):
    ...
    if request_console is not None:
        request_console()
```

## Timeline

- **ESPHome 2026.12.0 (December 2026):** the logger's port receives with a minimal buffer, or not at all on ESP8266, unless a component calls `logger.request_console()`

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)

## Related Documentation

- [PR #23171: Use the minimum USB Serial/JTAG RX buffer when nothing reads it](https://github.com/esphome/esphome/pull/23171)
- [PR #23174: Open the ESP8266 logger UART transmit only when nothing reads it](https://github.com/esphome/esphome/pull/23174)
- [PR #22597: Use the logger console API in improv_serial](https://github.com/esphome/esphome/pull/22597)
