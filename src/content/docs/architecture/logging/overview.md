---
title: "Logging Overview"
---

Logging is an important function for both ESPHome developers and users alike.
This functionality is enabled when the
[logger component](https://esphome.io/components/logger/) is added to an
ESPHome device configuration:

```yaml
# Example: changing default log level for all components
logger:
  level: VERBOSE
```

```yaml
# Example: VERBOSE for just `bmp581_base`; other components stay at DEBUG
logger:
  level: VERBOSE
  initial_level: DEBUG
  logs:
    bmp581_base: VERBOSE
```

Log messages can be retrieved over the device's hardware serial port or UART interface (if configured), over the network API (if network is configured), and MQTT (if both network and MQTT are configured).

## `ESP_LOG` Macro

The `ESP_LOG` macro is available to perform all of the necessary log functions in a space- and processing-efficient manner. The macro has the following signature (using the `DEBUG` log level):

`ESP_LOGD(TAG, format, ...)`

`TAG` is declared once per source file with `ESPHOME_LOG_TAG` (see [declaring the log tag](/architecture/logging/best_practices/#declaring-the-log-tag)). `format` is a `printf`-style format string, and any values used to format the string are passed as the subsequent variadic arguments.

A full example of a `VERBOSE` log message:

```cpp
// At namespace scope in the component's .cpp file
ESPHOME_LOG_TAG(TAG, "component_name");
// ...
ESP_LOGV(TAG, "Received data: %d", recv_data);
```

If logging over multiple lines, combine into a single log message (see [best practices](/architecture/logging/best_practices/) for more information):

```cpp
ESP_LOGV(TAG,
         "Device properties updated:\n"
         "  Address: 0x%02X\n"
         "  Update Interval: %ums\n"
         "  Samples: %d\n"
         "  Mode: %s",
         this->address_,
         this->update_interval_,
         this->samples_,
         this->get_mode_str());
```

## Log Levels

ESPHome has six runtime log levels, from `ERROR` to `VERY_VERBOSE`.
In increasing order of verbosity, the levels are:

- `ERROR` (`ESP_LOGE()`): Indicates problems that prevent the ESPHome device from working correctly.
- `WARN` (`ESP_LOGW()`): Warnings are recoverable issues like invalid sensor readings.
- `INFO` (`ESP_LOGI()`): Informational messages that may be useful to a non-technically savvy user, such as detected serial numbers.
- `DEBUG` (`ESP_LOGD()`): Diagnostic detail useful when developing or troubleshooting a component; this is the default level.
- `VERBOSE` (`ESP_LOGV()`): Messages that don't normally need to be seen but may add value when troubleshooting or preparing/commissioning a new device/configuration.
- `VERY_VERBOSE` (`ESP_LOGVV()`): Detailed technical information, such as the content of data packets/messages being processed and/or processing state/status.

In addition, ESPHome also has a configuration logging macro, `ESP_LOGCONFIG()`,
which logs at the `CONFIG` level (between `INFO` and `DEBUG`) and is typically
only used in a component's `dump_config()` function. When
developing your own component, remember to implement `dump_config()` and output
relevant configuration options.

By default (`DEBUG`), `ERROR`, `WARN`, `INFO`, `CONFIG` (`ESP_LOGCONFIG`), and `DEBUG` level messages are logged. To see more verbose messages, set the `logger` component's `level` to `VERBOSE` or `VERY_VERBOSE`; per-tag levels under `logs` cannot be more verbose than this global level. Messages above the configured level are compiled out, so you must recompile and reflash the firmware onto the device before the change takes effect.

## Obtaining Log Data

Use `esphome logs` with the device's configuration file to stream real-time logs
from a running ESPHome device over serial, the ESPHome network API, or MQTT:

```bash
esphome logs path/to/configuration.yaml
```

If both network and serial connections for a single device are available, or if multiple devices are connected over serial, `esphome` will give you a choice of connection. You can automatically select the correct device using the `--device` flag:

```bash
esphome logs --device 192.168.1.111 path/to/configuration.yaml
esphome logs --device /dev/ttyACM1 path/to/configuration.yaml
esphome logs --device COM3 path/to/configuration.yaml
```

To publish ESPHome log messages to MQTT, you must
[configure MQTT](https://esphome.io/components/mqtt/) with a `log_topic`
configuration option:

```yaml
mqtt:
  log_topic: my-device/logs
```

> [!IMPORTANT]
> **Missing Logs over the Network API or MQTT**
>
> Some problems may be difficult to troubleshoot when using the Network API or MQTT logs, either due to the errors occurring well before the device network stack is initialized, or if the network stack itself is causing an issue. If you are unable to retrieve relevant logs due to network startup, you may need to use hardware serial to obtain logs.

To retrieve logs over serial, you can either configure your hardware's USB CDC if it has such hardware, or configure your device to use specific UART pins, which you
can then connect to your computer using:

- A dedicated USB to UART adapter, such as one based on a CP2102, CH340 or FTDI chip, or an ESP-PROG for ESP32, or
- An [RP2040 Debug Probe](https://www.raspberrypi.com/products/debug-probe/) or another RP2040 device such as a Raspberry Pi Pico loaded with [debug probe firmware](https://github.com/raspberrypi/debugprobe). This will work for any UART-capable ESPHome device, not just RP2040 devices.

If your logs look garbled when using a serial connection, make sure that your
PC UART interface baud rate is the same baud rate as your ESPHome device UART
(default is 115200), and that both your interface and device have a shared
ground connection.

## Sharing the Logger's Serial Port

A component that talks a raw protocol over the port the logger prints to (Improv serial does this) asks
for the console API from `to_code`:

```python
from esphome.components.logger import request_console


async def to_code(config):
    ...
    # Bytes that may arrive before the component reads them; the largest request wins
    request_console(128)
```

That compiles in two methods on `logger::global_logger`, which bypass log formatting:

```cpp
// Returns the bytes written, which can be fewer than len on a USB port
size_t written = logger::global_logger->console_write(data, len);

// Non-blocking; false when no byte is waiting
uint8_t byte;
while (logger::global_logger->console_read(byte)) {
  this->handle_byte_(byte);
}
```

They exist on ESP32 (UART, USB CDC and USB Serial JTAG), ESP8266, RP2040 and LibreTiny, not on nRF52 or
the host. The port is the one chosen by the logger's `hardware_uart`, fixed at build time; the logger
must have a non-zero `baud_rate`, so validate that in your component's `FINAL_VALIDATE_SCHEMA`.
`logger.serial_hardware_uart()` returns the hardware UART the log is written to, or `None` when there is no logger,
serial logging is off or the platform has no `hardware_uart`, such as host (ESPHome 2026.12.0 and later,
esphome/esphome#23466):

```python
from esphome.components import logger
import esphome.config_validation as cv
from esphome.types import ConfigType

DEPENDENCIES = ["logger"]


def _validate_logger(config: ConfigType) -> None:
    if logger.serial_hardware_uart() is None:
        raise cv.Invalid("my_component needs the logger to write to a serial port")


FINAL_VALIDATE_SCHEMA = _validate_logger
```

The same call tells a component that needs a UART to itself whether the log is already using it:

```python
if logger.serial_hardware_uart() == logger.UART1:
    raise cv.Invalid("my_component needs UART1, which the logger uses")
```

`logger.configured_hardware_uart()` returns `hardware_uart` even when serial logging is off, for a check that
does not depend on the baud rate: on ESP32 a `USB_CDC` console takes the USB peripheral whatever the baud rate.
Do not read the logger's keys from `fv.full_config` yourself; the helpers follow the logger's defaults and any
change to its options.

Log lines keep going to the same port, so the protocol on the other end must skip text it does not expect.

A UART write blocks until every byte is queued. A USB write can stop short when the host is not reading
(USB Serial JTAG gives up after 20 ms), so a protocol that sends frames either checks the returned count
or relies on the other end resending. On ESP32 targets without USB OTG, such as the C3, C6 and H2, the
logger accepts `hardware_uart: USB_CDC` but ESP-IDF has no CDC console there, so both methods do nothing.

## Logging Best Practices

[Review the logging best practices guide](/architecture/logging/best_practices/). In general, keep log messages short and to the point in order to avoid using too much processing power and network resources, and also to avoid overwhelming users and developers. Also remember to output your component's configuration using `ESP_LOGCONFIG()` in your component's `dump_config()` function.
