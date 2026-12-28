---
title: "Ethernet"
---

## Connection State

A component can be told when the Ethernet interface connects or disconnects, instead of polling `is_connected()`.
Each callback takes one slot of a list sized at build time, so request one slot per callback the component registers.

### Python

Request the slot in `to_code`:

```python
import esphome.codegen as cg
from esphome.components import ethernet

DEPENDENCIES = ["ethernet"]


async def to_code(config):
    var = await cg.new_component(config)
    ethernet.request_connect_state_listener()
```

`add_connect_state_callback()` is compiled in once any component in the configuration requests a slot. So a
component that skips the request fails to build only when no other component requested one; otherwise it builds, and
its callback, registered past the requested slots, is dropped without an error.
`ethernet.request_ip_state_listener()` and `add_ip_state_callback()` work the same way for address changes; the
handler takes `const network::IPAddresses &ips, const network::IPAddress &dns1, const network::IPAddress &dns2`.

### C++

Register a method in `setup()` with `bind_method`:

```cpp
#include "esphome/core/component.h"
#include "esphome/components/ethernet/ethernet_component.h"

namespace esphome::my_component {

class MyComponent : public Component {
 public:
  void setup() override {
    ethernet::global_eth_component->add_connect_state_callback(bind_method<&MyComponent::on_connect_>(this));
  }

 protected:
  // On the main loop; is_connected() already returns the new state
  void on_connect_(bool connected) { /* ... */ }
};

}  // namespace esphome::my_component
```

The callback is called with the `on_connect` and `on_disconnect` triggers: `true` once the link is up with an address,
`false` when it is lost or, on ESP32, `ethernet.disable` stops it. On RP2040 `ethernet.disable` has no effect, so it
sends no callback.

The callbacks are available in ESPHome 2027.1.0 and later (esphome/esphome#24456, esphome/esphome#24458). They replace
`ethernet.register_connect_state_listener()`, the `add_*_listener()` methods and the `Ethernet*Listener` interfaces,
which are removed in ESPHome 2027.7.0. `ethernet.request_ethernet_ip_state_listener()` is now
`ethernet.request_ip_state_listener()`; the old name is a deprecated alias, also removed in 2027.7.0.

## Static IPv4 Address at Run Time

A component that chooses the IPv4 settings at run time, such as one that restores an installer's saved choice of DHCP
or a static address, sets them with `set_manual_ip()`. It is compiled in only when the component calls
`ethernet.request_manual_ip_setter()` from `to_code()`, which fails the build if `ethernet.manual_ip` is set or IPv4
is disabled.

```python
import esphome.codegen as cg
from esphome.components import ethernet

DEPENDENCIES = ["ethernet"]


async def to_code(config):
    await cg.new_component(config)
    ethernet.request_manual_ip_setter()
```

```cpp
#include "esphome/components/ethernet/ethernet_component.h"

class MyComponent : public Component {
 public:
  // Before Ethernet setup reads the address
  float get_setup_priority() const override { return setup_priority::ETHERNET + 1.0f; }

  void setup() override {
    ethernet::ManualIP ip{};  // an unset static_ip means DHCP
    if (this->use_static_ip_) {
      ip.static_ip = network::IPAddress(192, 0, 2, 10);
      ip.gateway = network::IPAddress(192, 0, 2, 1);
      ip.subnet = network::IPAddress(255, 255, 255, 0);
    }
    ethernet::global_eth_component->set_manual_ip(ip);
  }

 protected:
  bool use_static_ip_{false};
};
```

Ethernet keeps a copy. On ESP32 it reads the copy on every connect, so a later call takes effect at the next reconnect.
On RP2040 the address is applied once, at setup, so call it before Ethernet setup; a later call changes only the DNS
servers, at the next reconnect. Unset DNS servers are left as they are. Safe mode skips the component, so the device
then uses DHCP. It is available in ESPHome 2027.1.0 and later (esphome/esphome#24499).

## Driver Lifecycle (ESP32)

`ethernet::EthernetComponent` provides `enable()`, `disable()`, `is_enabled()`, `is_disabled()` and
`is_connected()`. Include `esphome/components/ethernet/ethernet_component.h` to use these methods.
The stop acknowledgement described below, including `is_driver_stopped()`, is specific to
`USE_ESP32` and depends on the implementation in [esphome#19734](https://github.com/esphome/esphome/pull/19734).

Call lifecycle methods and inspect their status from the ESPHome main loop. The driver's event task
publishes the STOP acknowledgement through an atomic release/acquire operation; this does not make
all component methods or state safe to access from arbitrary tasks or interrupts.

### Disabled Versus Stopped

`disable()` requests a driver stop. On ESP32, if `esp_eth_stop()` succeeds, `is_disabled()` becomes
`true` immediately. Delivery of `ETHERNET_EVENT_STOP` is asynchronous, so this does not yet confirm
that the event handler has completed the stop transition.

`is_driver_stopped()` returns `true` only when the component is disabled and either the driver has
never started or its STOP event has been delivered. Starting the driver clears the acknowledgement
before calling `esp_eth_start()`. Use this method when a component must wait before changing PHY
configuration, powering down the PHY or performing another operation that requires a stopped driver.
`is_connected()` reports `false` while the component is disabled, even if the connection state machine
has not yet processed the stop.

Check that Ethernet setup succeeded and the driver is available before using this boundary.
Initialization errors mark the component failed, so `eth->is_failed()` must return `false`. With
`enable_on_boot: false`, the driver is not installed until `enable()` is first called, and
`eth->get_esp_netif()` returns `nullptr` until that installation has run, so check it as well. A
never-started driver is not evidence that initialization succeeded. Keep ownership of stop, PHY
operations and restart in one main-loop state machine so another caller cannot restart the driver
between checking the boundary and performing the operation.

For example, a component can call this helper from successive `loop()` iterations after successful
Ethernet setup:

```cpp
#ifdef USE_ESP32
bool stop_for_phy_operation(ethernet::EthernetComponent *eth) {
  eth->disable();
  return eth->is_driver_stopped();
}
#endif
```

If the helper returns `false`, defer the PHY operation and retry on a later iteration. Do not busy-wait
for the STOP event. Once it returns `true`, complete the PHY operation before requesting `enable()`.
Stop calling the helper after advancing to the next phase; each `disable()` cancels a pending enable.

### Deferred Enable

Calling `enable()` while a successful stop is waiting for STOP delivery records a pending enable.
The main loop performs the restart after the acknowledgement arrives. The event handler does not
start the driver. Calling `disable()` again cancels that pending request.

A sequence of `disable(); enable();` therefore schedules a restart, but `is_enabled()` and the YAML
`ethernet.enabled` condition remain `false` until the driver start succeeds. An immediate status check
after `enable()` is not proof that the restart has completed. Connectivity requires a separate check
of `is_connected()`.

### Failure Handling

If `esp_eth_stop()` fails, `disable()` leaves the component's enabled/disabled status unchanged and
does not claim a confirmed stop. Do not infer that the driver is safe for PHY operations from an
error code alone: ESP-IDF can change its internal state before later timer, MAC or event-posting steps
fail, without rolling that state back. In particular, `ESP_ERR_INVALID_STATE` on a retry is not a
replacement for the stop acknowledgement.

If a driver start fails, the component attempts stop cleanup. Another start requires a delivered STOP
acknowledgement. Partial driver failures or a missing STOP event can therefore prevent further
restart until reboot. Treat this as an unavailable interface and allow other interfaces or recovery
logic to continue; do not bypass the stop boundary to force a retry.
