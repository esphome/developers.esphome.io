---
title: "Console Readers Must Request the Console"
date: 2026-11-29
authors: bdraco
---

The logger now sets up its serial port for writing logs only. Receiving on that port gets the smallest buffer the platform allows, or is turned off, unless a component asks for the console with `logger.request_console(rx_buffer_size)`. A component that reads input from the logger's port without asking for it gets nothing, or loses anything the host sends faster than the component reads it.

This is a **developer breaking change** for external components in **ESPHome 2026.12.0 and later**.

<!-- excerpt -->

## Background

Almost every device writes logs to its serial port and never reads from it. The logger still kept a receive buffer for that port on the heap, sized for a reader that in most configurations does not exist. That was hundreds of bytes of memory held for the life of every such device:

- **ESP32 with USB Serial/JTAG:** 512 bytes. USB Serial/JTAG is the default port on the ESP32-C3, C5, C6, H2 and other chips that have it.
- **ESP8266:** 256 bytes plus a 16-byte structure, and a receive interrupt, on UART0.
- **ESP32 UART ports:** 512 bytes, reduced to the ESP-IDF minimum in 2026.10.0 ([PR #14168](https://github.com/esphome/esphome/pull/14168)).

On a device with a few kilobytes of free heap, that is memory taken from the API, the web server and everything else, for nothing. Now only configurations that read the console pay for it, and they ask for the size they need, which can be smaller than the old fixed buffer: improv_serial asks for 128 bytes, the largest frame it receives plus margin.

## What's Changing

| Platform and port | Without `request_console()` | With `request_console(n)` |
| -------- | ------------ | -------- |
| ESP32, USB Serial/JTAG | 65 bytes, the minimum (was 512) | `n`, at least 65 |
| ESP32, UART | 129 bytes, the minimum (since 2026.10.0) | `n`, at least 129 |
| ESP8266, UART0 and UART0_SWAP | transmit only, nothing is received (was 256 bytes) | `n` |
| RP2040/RP2350, UART | the core's 32-byte queue | `n` |
| LibreTiny, RP2040/RP2350 USB CDC | the framework's own buffer | unchanged |

When several components call `request_console()`, the port gets the largest size requested.

### Changes

- [PR #23171](https://github.com/esphome/esphome/pull/23171): minimum USB Serial/JTAG receive buffer on ESP32 when nothing reads the console
- [PR #23174](https://github.com/esphome/esphome/pull/23174): ESP8266 logger UART opened transmit only when nothing reads the console
- [PR #23364](https://github.com/esphome/esphome/pull/23364): `request_console()` takes the receive buffer size
- [PR #22596](https://github.com/esphome/esphome/pull/22596) and [PR #22597](https://github.com/esphome/esphome/pull/22597): added `request_console()` and moved improv_serial onto it

## Who This Affects

**External components** that read the logger's serial port directly, for example through:

- `stdin` (`getchar()`, `fgets()`, `read()` on file descriptor 0) or `usb_serial_jtag_read_bytes()` on ESP32
- `Serial.read()` on ESP8266

On ESP8266 these reads now return nothing. On ESP32 with USB Serial/JTAG, typing by hand still works, because each key press is a small packet, but pasted text, scripts and other programs that send more than 64 bytes at once are cut off.

**Lambdas in YAML configurations** cannot call `request_console()`. On ESP8266, a `uart:` bus on the logger's pins (GPIO1 and GPIO3) opens the port for receiving again. For USB Serial/JTAG, ask in the #devs channel if a lambda of yours reads the console.

## Migration Guide

Call `request_console(rx_buffer_size)` from the component's `to_code` with the most bytes the host can send before the component reads them:

```python
from esphome.components.logger import request_console

# The longest command the host sends, plus margin
CONSOLE_RX_BUFFER_SIZE = 128


async def to_code(config):
    ...
    request_console(CONSOLE_RX_BUFFER_SIZE)
```

This sets the receive buffer and also compiles in `Logger::console_read()` and `Logger::console_write()`, which read and write raw bytes on whichever port the logger uses, so the component does not need code for each platform:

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
        request_console(CONSOLE_RX_BUFFER_SIZE)
```

## Timeline

- **ESPHome 2026.12.0 (December 2026):** the logger's port receives with a minimal buffer, or not at all on ESP8266, unless a component calls `logger.request_console(rx_buffer_size)`

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)

## Related Documentation

- [PR #23171: Use the minimum USB Serial/JTAG RX buffer when nothing reads it](https://github.com/esphome/esphome/pull/23171)
- [PR #23174: Open the ESP8266 logger UART transmit only when nothing reads it](https://github.com/esphome/esphome/pull/23174)
- [PR #23364: Size the console receive buffer from the components that read it](https://github.com/esphome/esphome/pull/23364)
