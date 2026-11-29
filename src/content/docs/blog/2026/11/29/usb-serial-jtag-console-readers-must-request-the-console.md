---
title: "USB Serial/JTAG Console Readers Must Request the Console"
date: 2026-11-29
authors: bdraco
---

On ESP32 boards that log over USB Serial/JTAG, the logger now keeps only a 65-byte receive buffer, down from 512 bytes, unless a component asks for the console with `logger.request_console()`. A component that reads input from the console port and does not ask for it loses anything the host sends faster than the component reads it, beyond one 64-byte USB packet.

This is a **developer breaking change** for external components in **ESPHome 2026.12.0 and later**.

<!-- excerpt -->

## Background

**[PR #23171](https://github.com/esphome/esphome/pull/23171): Use the minimum USB Serial/JTAG RX buffer when nothing reads it**

The logger installs the ESP-IDF USB Serial/JTAG driver with a receive buffer that is allocated on the heap at boot. Most configurations never read that port, so 512 bytes were held for nothing. The buffer is now the 65-byte minimum that ESP-IDF accepts, which frees about 447 bytes of heap, unless a component calls `logger.request_console()`.

`request_console()` was added in [PR #22597](https://github.com/esphome/esphome/pull/22597), and improv_serial already calls it.

The UART console path is unchanged: it has used its minimum receive buffer since [PR #14168](https://github.com/esphome/esphome/pull/14168).

## Who This Affects

**External components** that read the console port on ESP32 chips logging over USB Serial/JTAG (`hardware_uart: USB_SERIAL_JTAG`, the default on the C3, C5, C6, H2 and other chips that have it) through either of:

- `stdin` (`getchar()`, `fgets()`, `read()` on file descriptor 0)
- `usb_serial_jtag_read_bytes()`

Typing by hand still works, because each key press is a small packet. Pasted text, scripts and other programs that send more than 64 bytes at once are cut off.

**Lambdas in YAML configurations** cannot call `request_console()`. Ask in the #devs channel if a lambda of yours reads the console port.

## Migration Guide

Call `request_console()` from the component's `to_code`:

```python
from esphome.components.logger import request_console


async def to_code(config):
    ...
    request_console()
```

This restores the 512-byte buffer and also compiles in `Logger::console_read()` and `Logger::console_write()`, which read and write raw bytes on whichever port the logger uses:

```cpp
uint8_t byte;
while (logger::global_logger->console_read(byte)) {
  this->handle_byte_(byte);
}
```

## Supporting Multiple ESPHome Versions

`request_console()` does not exist before 2026.12.0, and older versions keep the 512-byte buffer, so skip the call when it is missing:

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

- **ESPHome 2026.12.0 (December 2026):** the USB Serial/JTAG receive buffer drops to 65 bytes unless a component calls `logger.request_console()`

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)

## Related Documentation

- [PR #23171: Use the minimum USB Serial/JTAG RX buffer when nothing reads it](https://github.com/esphome/esphome/pull/23171)
- [PR #22597: Use the logger console API in improv_serial](https://github.com/esphome/esphome/pull/22597)
