---
title: "Serial proxy"
---

`serial_proxy` lets an API client, such as Home Assistant, use a UART on the device as if it were a local serial
port. The component is experimental; the interface below may change.

## Tapping the port

A tap (`SerialProxyTap`) is a component that sees the bytes going through a proxy's port in both directions. It
cannot change or block them, but it can send bytes of its own to the device with `write_from_tap()`, for example to
acknowledge frames sooner than a client could over the network. A proxy has one tap: `set_tap()` keeps only the tap set
last.

### Python

Reserve the proxy's tap in final validation with `claim_tap()`:

```python
from esphome.components import serial_proxy
from esphome.const import CONF_ID
from esphome.types import ConfigType

DOMAIN = "my_tap"
CONF_SERIAL_PROXY_ID = "serial_proxy_id"  # cv.use_id(serial_proxy.SerialProxy) in CONFIG_SCHEMA

def _final_validate(config: ConfigType) -> None:
    serial_proxy.claim_tap(config[CONF_SERIAL_PROXY_ID], f"{DOMAIN} {config[CONF_ID]}")

FINAL_VALIDATE_SCHEMA = _final_validate
```

The configuration is refused when a second component claims the same proxy. The second argument names your
component in that error. `serial_proxy` compiles the tap interface in (`USE_SERIAL_PROXY_TAP`) when a proxy is
tapped, so your component does not add the define.

### C++

Derive from `serial_proxy::SerialProxyTap` and from `Component`, and attach with `set_tap(this)` in `setup()`. The
callbacks and the rules for writing are described in `serial_proxy.h`.

`claim_tap()` is available in ESPHome 2027.1.0 and later (esphome/esphome#25062).

## Holding the port

A component on the device that needs the UART for a while, for example to flash firmware to the device behind it, can
hold the proxy's port. While the hold lasts:

- an API client cannot subscribe: the request is answered with `SERIAL_PROXY_STATUS_PORT_IN_USE`, which Home
  Assistant reports as a busy port, and a warning names the holder;
- the proxy does not read the UART, and a tap (`SerialProxyTap`) is neither shown the traffic nor allowed to write;
- `dump_config()` shows the holder, and a warning is logged every 5 minutes, since a hold that is never released
  keeps clients out until reboot.

A hold is refused while an API client is subscribed: it is never taken away from a live client. A client whose
connection is already gone or closing is dropped first, so it does not block the hold.

### Python

The hold is compiled in only when a component asks for it. In `to_code`, find the proxy configured on your UART with
`proxy_on_uart()` and request the feature with `request_hold()`:

```python
import esphome.codegen as cg
from esphome.components import serial_proxy, uart
from esphome.const import CONF_UART_ID
from esphome.core import CORE
from esphome.types import ConfigType

async def to_code(config: ConfigType) -> None:
    var = await uart.new_uart_component(config)
    if (proxy_id := serial_proxy.proxy_on_uart(config[CONF_UART_ID], CORE.config)) is not None:
        serial_proxy.request_hold()
        cg.add(var.set_serial_proxy(await cg.get_variable(proxy_id)))
```

`proxy_on_uart()` returns `None` when no proxy is configured on that UART. There is never more than one: the
configuration is refused when two proxies share a `uart_id`. `set_serial_proxy()` is your component's own setter,
which stores the `serial_proxy::SerialProxy *` in the `proxy_` member that the C++ below uses.

### C++

`SerialProxy::try_hold(holder)` returns a `serial_proxy::SerialProxyHold`. It is empty (`false`) when the hold was
refused: before the proxy's `setup()`, which sets up the modem lines, while a client is subscribed, or while another
hold lasts. The hold ends when the object is released with `release()` or destroyed. A hold in a local variable is
therefore freed on an early return; a hold kept in a member, as below, must be released on every exit path. It can be
moved but not copied. `holder` names the holder in the log and in `dump_config()`; it must not be null and is kept for
the whole hold, so pass a string literal.

```cpp
#ifdef USE_SERIAL_PROXY_HOLD
  if (this->proxy_ != nullptr) {
    this->hold_ = this->proxy_->try_hold("my_flasher");
    if (!this->hold_) {
      // The port is in use: report it to the user and try again later
      return;
    }
  }
#endif
  // ... use the UART ...
#ifdef USE_SERIAL_PROXY_HOLD
  this->hold_.release();
#endif
```

`is_held()` and `holder()` tell whether, and by whom, the port is held.

Put the `serial_proxy.h` include, the `set_serial_proxy()` setter and the `proxy_` and `hold_` members behind
`#ifdef USE_SERIAL_PROXY_HOLD` too: without a configured proxy, the `serial_proxy` sources are not in the build.

Take and release the hold on the main loop only. If the work runs in a task, take the hold before starting the task
and release it from the main loop once the task has ended. Only a UART that may be used from a task allows this;
`usb_uart` does not, so a holder on a USB UART does all its work on the main loop.

The previous user's bytes may still be in the TX and RX buffers. Call `flush()` before changing a UART setting, and
`discard_available()` before your first exchange, so you do not read a reply meant for the previous user.

Before releasing, flush and restore any UART setting you changed (baud rate, framing, modem lines): the next client
would inherit it. Also wait until the device has stopped answering. On release, the proxy drains the bytes waiting in
the receive buffer, so the next client does not start with what the device sent to the holder, but it cannot drop
bytes that are still on their way.

`try_hold()` and the Python helpers are available in ESPHome 2027.1.0 and later (esphome/esphome#24669).
