---
title: "Wi-Fi"
---

## Network slots

The Wi-Fi station list is sized at build time: one slot per network in the YAML, at least one. A component that adds
networks of its own with `add_sta()` must reserve slots for them, or `add_sta()` drops every network past the list's
size without an error.

### Python

Reserve the slots in `to_code`:

```python
import esphome.codegen as cg
from esphome.components import wifi
from esphome.const import CONF_ID

DEPENDENCIES = ["wifi"]

# The most networks this component adds with add_sta()
MAX_NETWORKS = 5


async def to_code(config):
    var = await cg.new_component(config)
    wifi.request_wifi_network_slots(MAX_NETWORKS)
```

Requests from several components add up. The count must be at least 1, the request must come from `to_code` (the
list's size is written at `FINAL` priority, and a request after that raises), and the YAML networks plus all requests
can be at most 127.

### C++

```cpp
#include "esphome/core/component.h"
#include "esphome/components/wifi/wifi_component.h"

namespace esphome::my_component {

class MyComponent : public Component {
 public:
  // Wi-Fi's own setup replaces the list with saved credentials, so add networks after it
  float get_setup_priority() const override { return setup_priority::AFTER_WIFI; }

  void setup() override {
    wifi::WiFiAP ap;
    ap.set_ssid("guest");
    ap.set_password("guest-password");
    // Goes after the YAML networks, in one of the requested slots
    wifi::global_wifi_component->add_sta(ap);
  }
};

}  // namespace esphome::my_component
```

`set_sta()` replaces the whole list with one network, so it needs no request. That also removes the networks added
with `add_sta()`, for example when new credentials come in through Improv over serial or BLE, the captive portal, DPP
or `wifi.configure`. Nothing tells the component when that happens, so it has to call `add_sta()` again to get its
networks back.
`WIFI_NETWORK_COUNT` is the size of the list: the YAML networks plus every request, at least one.

## State callbacks

A component can be told when the IP address, the connection, the scan results or the power save mode changes. Each
callback list is sized at build time, so request one slot per callback the component registers.

### Python

Request the slot in `to_code`:

```python
import esphome.codegen as cg
from esphome.components import wifi

DEPENDENCIES = ["wifi"]


async def to_code(config):
    var = await cg.new_component(config)
    wifi.request_connect_state_listener()
```

Without a request, `add_*_callback()` is not compiled in and the build fails. A callback registered past the requested
slots is dropped without an error.

Each request goes with one registration method, whose handler takes these arguments:

- `wifi.request_ip_state_listener()` and `add_ip_state_callback()`:
  `const network::IPAddresses &ips, const network::IPAddress &dns1, const network::IPAddress &dns2`
- `wifi.request_scan_results_listener()` and `add_scan_results_callback()`:
  `const wifi::wifi_scan_vector_t<wifi::WiFiScanResult> &results`
- `wifi.request_connect_state_listener()` and `add_connect_state_callback()`:
  `StringRef ssid, std::span<const uint8_t, 6> bssid`
- `wifi.request_power_save_listener()` and `add_power_save_callback()`: `wifi::WiFiPowerSaveMode mode`

### C++

Register a method in `setup()` with `bind_method`:

```cpp
#include "esphome/core/component.h"
#include "esphome/components/wifi/wifi_component.h"

namespace esphome::my_component {

class MyComponent : public Component {
 public:
  void setup() override {
    wifi::global_wifi_component->add_connect_state_callback(bind_method<&MyComponent::on_connect_>(this));
  }

 protected:
  // The SSID is empty after a disconnect
  void on_connect_(StringRef ssid, std::span<const uint8_t, 6> bssid) { /* ... */ }
};

}  // namespace esphome::my_component
```

The callbacks are available in ESPHome 2027.1.0 and later (esphome/esphome#24452, esphome/esphome#24458). They replace
the `add_*_listener()` methods, the `WiFi*Listener` interfaces and the `wifi.request_wifi_*_listener()` names, which are
removed in ESPHome 2027.7.0.

## Connection attempts

A component that provisions new credentials with `set_sta()` (Improv, for example) can tell early that they do not
work by counting the connection attempts made with them:

```cpp
uint8_t WiFiComponent::get_connect_attempts() const;
```

It returns the number of connection attempts started since `set_sta()` last replaced the networks. `set_sta()` resets
it to 0, each attempt adds one, and the count stops at 255. `add_sta()` and `clear_sta()` do not reset it. An attempt
the platform refuses to start is not counted: a connected Realtek device refuses the first one at once.

It counts attempts, not failures: the retry logic also runs its failure path on passes that start no attempt, so a
failure count would go up without a new try at the credentials. When a third attempt starts, the first two have
failed. This is what `improv_serial` does while it provisions, checking for a connection first so that one made in
the same loop pass wins:

```cpp
// One failed attempt can be a busy access point or the first try at a hidden network
static constexpr uint8_t WIFI_CONNECT_ATTEMPT_LIMIT = 2;

void MyProvisioner::loop() {
  auto *wifi = wifi::global_wifi_component;
  if (wifi == nullptr || !this->provisioning_)
    return;
  // A device that was already online can still be on its old network, so check the SSID too
  char ssid_buf[wifi::SSID_BUFFER_SIZE];
  if (wifi->is_connected() && strcmp(wifi->wifi_ssid_to(ssid_buf), this->requested_ssid_) == 0) {
    this->report_success_();  // clears provisioning_
    return;
  }
  if (wifi->get_connect_attempts() > WIFI_CONNECT_ATTEMPT_LIMIT) {
    this->report_failure_();  // clears provisioning_
    // Stop retrying the credentials that did not work
    wifi->clear_sta();
  }
}
```

Keep a timeout as well, in case an attempt never ends.
`get_connect_attempts()` is available in ESPHome 2026.12.0 and later (esphome/esphome#23702).

## Roaming suppression

With `post_connect_roaming` enabled (the default), the `wifi` component scans for a better access point from time to
time while it is connected. A scan takes the radio off the current channel for a moment, and when a scan finds a
better access point the device leaves the current one and joins the new one, which closes every open TCP connection.

Most components never notice, but a component that streams (audio playback, for example) can stall during a scan or
lose its stream to a roam. On ESP32, such a component can pause roaming scans while it is streaming.

### Python

During validation or code generation, ask the `wifi` component for the runtime API:

```python
from esphome.components import wifi
import esphome.config_validation as cv
from esphome.types import ConfigType


def _request_roaming_suppression(config: ConfigType) -> ConfigType:
    wifi.enable_runtime_roaming_suppression()
    return config


CONFIG_SCHEMA = cv.All(
    cv.Schema({...}).extend(cv.COMPONENT_SCHEMA),
    _request_roaming_suppression,
)
```

`enable_runtime_roaming_suppression()` only records the request; the `wifi` component adds the
`USE_WIFI_RUNTIME_ROAMING_SUPPRESSION` define in its final code generation step. Calling it from a component's
`to_code` works as well. It is safe to call when `wifi` is not in the configuration (for example on an Ethernet-only
device): nothing is defined then.

### C++

The method exists only on ESP32 and only with the define. The define itself is added on any platform that asks for
it, so the guard must also check `USE_ESP32`. Guard the include and every call:

```cpp
#if defined(USE_ESP32) && defined(USE_WIFI) && defined(USE_WIFI_RUNTIME_ROAMING_SUPPRESSION)
#include "esphome/components/wifi/wifi_component.h"
#endif
```

The method is:

```cpp
void WiFiComponent::set_roaming_suppressed(bool suppressed);
```

Passing `true` adds one request to suppress roaming scans and passing `false` releases one. Requests from several
components are counted, and roaming scans resume once every request has been released. Pair each `true` with exactly
one `false`: an extra `false` releases a request that another component still holds. The count saturates instead of
wrapping, and a `false` with no outstanding request is ignored, so an unmatched call cannot leave roaming suppressed
for good. A scan that is already running is allowed to finish. The method may be called from any task.

The usual pattern is to follow the component's own state and call the method only when it crosses into or out of the
state that needs protection. This is what `audio_http` does with its stream:

```cpp
void MySource::update_state_(media_source::MediaSourceState state) {
#if defined(USE_ESP32) && defined(USE_WIFI) && defined(USE_WIFI_RUNTIME_ROAMING_SUPPRESSION)
  auto streaming = [](media_source::MediaSourceState s) {
    return s == media_source::MediaSourceState::PLAYING || s == media_source::MediaSourceState::PAUSED;
  };
  const bool now_streaming = streaming(state);
  if (now_streaming != streaming(this->get_state()) && wifi::global_wifi_component != nullptr) {
    wifi::global_wifi_component->set_roaming_suppressed(now_streaming);
  }
#endif
  this->set_state_(state);
}
```

Calling it only on a change keeps the requests and releases paired, however often the state is reported again.

`request_roaming_suppression()` and `release_roaming_suppression()` are the same as `set_roaming_suppressed(true)` and
`set_roaming_suppressed(false)`; they are available in ESPHome 2026.7.0 and later (esphome/esphome#17012).
`set_roaming_suppressed()` is available in ESPHome 2026.12.0 and later (esphome/esphome#23601).
