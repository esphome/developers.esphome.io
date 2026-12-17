---
title: "Ethernet Connection State"
---

A component can be told when the Ethernet interface connects or disconnects, instead of polling `is_connected()`.
The listeners are a [`SLOT_LIST`](/contributing/code/#stl-container-guidelines): with none registered, they take no
space.

## Python

Register the component in `to_code`:

```python
import esphome.codegen as cg
from esphome.components import ethernet
from esphome.const import CONF_ID

DEPENDENCIES = ["ethernet"]


async def to_code(config):
    var = await cg.new_component(config)
    await ethernet.register_connect_state_listener(var)
```

## C++

```cpp
#include "esphome/components/ethernet/ethernet_component.h"

class MyComponent : public Component, public ethernet::EthernetConnectStateListener {
 public:
  void on_ethernet_connect_state(bool connected) override {
    // On the main loop; is_connected() already returns the new state
  }
};
```

`on_ethernet_connect_state()` is called with the `on_connect` and `on_disconnect` triggers: `true` once the link is up
with an address, `false` when it is lost or, on ESP32, `ethernet.disable` stops it. On RP2040 `ethernet.disable` has no
effect, so it sends no callback.

## Boot-time IPv4 configuration

A component can supply Ethernet's IPv4 configuration at boot. For example, a component that saves an installer's
network settings can restore them during setup and supply either a static address or DHCP.

Choose either `ethernet.manual_ip` or one IP configuration provider. A provider requires IPv4.
Ethernet stores one `InstanceCallback` slot only in builds that register a provider.

### Register a provider from Python

Declare the `ethernet` dependency and pass an `ethernet::IPConfigProvider` callback expression to
`register_ip_config_provider()` in `to_code()`. The helper uses the configured Ethernet component by default.
If your component exposes an Ethernet ID, pass it as the second argument.

```python
import esphome.codegen as cg
from esphome.components import ethernet
from esphome.components.network import require_ipv4
import esphome.config_validation as cv
from esphome.const import CONF_ID
from esphome.types import ConfigType

DEPENDENCIES = ["ethernet"]

boot_ip_provider_ns = cg.esphome_ns.namespace("boot_ip_provider")
BootIPProvider = boot_ip_provider_ns.class_("BootIPProvider", cg.Component)

CONFIG_SCHEMA = cv.All(
    cv.Schema(
        {
            cv.GenerateID(): cv.declare_id(BootIPProvider),
            cv.Optional("use_static_ip", default=False): cv.boolean,
        }
    ).extend(cv.COMPONENT_SCHEMA),
    require_ipv4("boot_ip_provider"),
)


async def to_code(config: ConfigType) -> None:
    var = await cg.new_component(config, config["use_static_ip"])
    await ethernet.register_ip_config_provider(var.get_ip_config_callback())
```

### Implement the provider in C++

Bind the callback to your component instance. Return `true` after filling in the static IPv4 settings or
`false` to select DHCP. Use `0.0.0.0` for an unspecified DNS server.

```cpp
#include "esphome/components/ethernet/ethernet_component.h"

namespace esphome::boot_ip_provider {

class BootIPProvider final : public Component {
 public:
  explicit BootIPProvider(bool use_static_ip) : use_static_ip_(use_static_ip) {}

  float get_setup_priority() const override { return setup_priority::ETHERNET + 1.0f; }

  ethernet::IPConfigProvider get_ip_config_callback() {
    return {this, [](void *instance, ethernet::ManualIP &ip) {
              return static_cast<BootIPProvider *>(instance)->get_manual_ip_(ip);
            }};
  }

 protected:
  bool get_manual_ip_(ethernet::ManualIP &ip) const {
    if (!this->use_static_ip_)
      return false;

    ip = {
        .static_ip = network::IPAddress(192, 0, 2, 10),
        .gateway = network::IPAddress(192, 0, 2, 1),
        .subnet = network::IPAddress(255, 255, 255, 0),
        .dns1 = network::IPAddress(0, 0, 0, 0),
        .dns2 = network::IPAddress(0, 0, 0, 0),
    };
    return true;
  }

  bool use_static_ip_;
};

}  // namespace esphome::boot_ip_provider
```

For settings loaded from storage, restore them in `setup()` at a priority higher than `setup_priority::ETHERNET`.
Keep the callback non-blocking and allocation-free by reading from the restored state.

The bound instance must outlive Ethernet. Ethernet can query it more than once, including on reconnect, so keep the
effective settings fixed until reboot. To apply a change, save the new settings and reboot. If Safe Mode skips
the provider registration, Ethernet uses DHCP.

This API is introduced in [esphome/esphome#24499](https://github.com/esphome/esphome/pull/24499).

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
