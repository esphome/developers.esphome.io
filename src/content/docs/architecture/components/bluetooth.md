---
title: "Interfacing via Bluetooth LE"
---

ESPHome's Bluetooth LE support is built in three layers:

- **`ble_device_base`** — the platform-neutral layer. It owns the shared advertisement types
  (`ESPBTDevice`, `ESPBTUUID`, `ServiceData`, `ESPBLEiBeacon`), the listener interface
  (`ESPBTDeviceListener`) and the tracker contract (`BLEHub`). These types are owned here on every
  platform, with no chip-SDK types in their *neutral* surface; a small esp32-only compat surface
  is kept under `#ifdef USE_ESP32` for backward compatibility (detailed in the migration section).
- **Trackers** — one component per chip family that drives the chip's BLE controller and implements
  `BLEHub` (for example `esp32_ble_tracker`). Outside the esp32 compat carve-out above, trackers
  are the only place where chip SDK types appear.
- **Consumers** — the BLE advertisement sensors and `bluetooth_proxy`. Every in-tree advertisement
  sensor platform depends only on `ble_device_base` and binds to *whichever* tracker the user
  configured; `bluetooth_proxy` does the same on the neutral platforms, and keeps its historical
  `esp32_ble_tracker` binding on esp32.

Consumers resolve their tracker with `cv.use_id(BLEHub)`, which matches any component whose codegen
class declares `BLEHub` as a parent. There is no platform registry in either direction: supporting a
new BLE chip means writing one new tracker component plus a few mechanical registrations
(see [Implementing a tracker for a new chip](#implementing-a-tracker-for-a-new-chip)) — no sensor
or proxy changes. Out-of-tree hubs are unsupported.

## Writing a BLE advertisement sensor

A BLE sensor is a passive listener: the tracker parses each advertisement into an `ESPBTDevice` and
offers it to every registered listener.

### Python

```python
import esphome.codegen as cg
from esphome.components import ble_device_base, sensor
import esphome.config_validation as cv
from esphome.types import ConfigType

AUTO_LOAD = ["ble_device_base"]

my_ns = cg.esphome_ns.namespace("my_ble_sensor")
MyBLESensor = my_ns.class_(
    "MyBLESensor", cg.Component, sensor.Sensor, ble_device_base.ESPBTDeviceListener
)

CONFIG_SCHEMA = (
    sensor.sensor_schema(MyBLESensor)
    .extend(ble_device_base.BLE_DEVICE_SCHEMA)
    .extend(cv.COMPONENT_SCHEMA)
)

async def to_code(config: ConfigType) -> None:
    var = await sensor.new_sensor(config)
    await cg.register_component(var, config)
    await ble_device_base.register_ble_device(var, config)
```

- `AUTO_LOAD = ["ble_device_base"]` pulls in the neutral layer.
- `ble_device_base.BLE_DEVICE_SCHEMA` declares the `ble_hub_id` option and resolves it against the
  configured tracker. Extending the schema (rather than appending a validator through `cv.All`)
  keeps `ble_hub_id:` a declared key on `PREVENT_EXTRA` schemas, so the explicit form validates.
  A missing tracker fails with an error naming the trackers for the target platform; an explicit
  `ble_hub_id:` defers to ID resolution (the multi-hub disambiguation case).
- `ble_device_base.register_ble_device(var, config)` registers the variable as a listener on the
  resolved hub and maintains the listener count used for compile-time trimming.
- `ble_device_base.add_service_uuid(var, service_uuid)` emits the width-matched
  `set_service_uuid16/32/128` setter call (16/32-bit as hex literals, 128-bit as a reversed byte
  array in BLE wire order) — use it instead of dispatching on UUID length in the platform.
- Platforms migrated from the esp32-only API prepend
  `ble_device_base.rename_legacy_hub_id("<component>")` to their `CONFIG_SCHEMA`: it warns on and
  auto-migrates an explicit legacy `esp32_ble_id:` until its removal in 2027.2.0.

A listener that is a plain component rather than an entity (for example a hub whose sensors are platforms) is
created, registered as a component and attached to the hub in one call with
`ble_device_base.new_ble_device_component()`:

```python
var = await ble_device_base.new_ble_device_component(config)
```

Arguments after `config` go to the constructor. This helper and `ble_client.new_ble_node_component()` below are
available in ESPHome 2026.11.0 and later (esphome/esphome#21025).

Helpers previously imported from `esp32_ble_tracker` live in the base: `bt_uuid` (plus the
`BT_UUID16_FORMAT` / `BT_UUID32_FORMAT` / `BT_UUID128_FORMAT` length templates), `as_hex`,
`as_hex_array` and `as_reversed_hex_array`. The historical lowercase constant names remain
available as aliases from `esp32_ble` / `esp32_ble_tracker` for existing esp32-only components.

### C++

```cpp
#include "esphome/components/ble_device_base/ble_device.h"

namespace esphome::my_ble_sensor {

class MyBLESensor : public Component,
                    public sensor::Sensor,
                    public ble_device_base::ESPBTDeviceListener {
 public:
  bool parse_device(const ble_device_base::ESPBTDevice &device) override {
    if (device.address_uint64() != this->address_)
      return false;
    // inspect device.get_service_datas(), get_manufacturer_datas(), get_rssi(), ...
    return true;
  }
  void on_scan_end() override {}  // optional: called at the end of each scan period
};

}  // namespace esphome::my_ble_sensor
```

`parse_device()` returns `true` when the advertisement was recognized and handled. `ESPBTDevice`
exposes the address (`address_uint64()`, `address_str_to()`), RSSI, name, service UUIDs, service
data and manufacturer data — all in neutral types. Address-type constants
(`BLE_ADDR_TYPE_PUBLIC`, `BLE_ADDR_TYPE_RANDOM`, `BLE_ADDR_TYPE_RPA_PUBLIC`,
`BLE_ADDR_TYPE_RPA_RANDOM`) are provided by the base. `get_address_type()` is the one
platform-split accessor: it returns the historical `esp_ble_addr_type_t` on esp32 and `uint8_t`
elsewhere — compare it against the shared constants above, or use the fully portable
`address_type_str()` (`"PUBLIC"`, `"RANDOM"`, `"RPA_PUBLIC"`, `"RPA_RANDOM"`).

A component that holds an address as a `uint64_t` (from `address_uint64()` or its configuration) prints it
with `ble_device_base::format_address_to()`, which writes the usual `AA:BB:CC:DD:EE:FF` text into a
buffer of `MAC_ADDRESS_PRETTY_BUFFER_SIZE` and returns it, so a log line needs no hand-written unpacking:

```cpp
char addr_buf[MAC_ADDRESS_PRETTY_BUFFER_SIZE];
ESP_LOGCONFIG(TAG, "  Address: %s", ble_device_base::format_address_to(addr_buf, this->address_));
```

To get the six address bytes instead (for an SDK call or a nonce), use
`ble_device_base::uint64_to_mac_msb_first(address, out)`. `format_address_to()` is available in ESPHome 2027.1.0 and
later (esphome/esphome#24269).

A listener-only component includes `ble_device_base/ble_device.h`, as above. A consumer that
calls hub methods (`BLEHub::get_capabilities()`, `request_scan_mode()`) includes
`ble_device_base/ble_hub_impl.h`, which binds the `BLEHub` alias; `ble_hub.h` is the contract
side that trackers include.

### Resolvable private addresses (IRK)

`ESPBTDevice::resolve_irk()` matches a resolvable private address against an Identity Resolving
Key. The AES code behind it is compiled only when requested — call
`ble_device_base.request_irk_support()` from `to_code` when your component accepts an `irk:` option:

```python
    if irk := config.get(CONF_IRK):
        ble_device_base.request_irk_support()
        cg.add(var.set_irk(ble_device_base.as_hex_array(str(irk))))
```

Without this call, `resolve_irk()` compiles to a stub that returns `false`.

### Encrypted advertisements

Payload formats that encrypt their advertisements (BTHome v2, Xiaomi MiBeacon) are decrypted with the
[aes_ccm](/architecture/components/aes_ccm) component.

### Xiaomi MiBeacon devices

A sensor for a Xiaomi device derives from `xiaomi_ble::XiaomiDevice`, or from `xiaomi_ble::XiaomiEncryptedDevice`
when the device needs a `bindkey`. The base class implements `parse_device()`: it checks the address, drops repeated
frames, decrypts and parses the MiBeacon data, then calls `publish_result()` with the result. The device only
publishes the values it has:

```cpp
class XiaomiLYWSD03MMC final : public Component, public xiaomi_ble::XiaomiEncryptedDevice {
 public:
  void dump_config() override;
  void set_temperature(sensor::Sensor *temperature) { temperature_ = temperature; }

 protected:
  void publish_result(const xiaomi_ble::XiaomiParseResult &res) override;

  sensor::Sensor *temperature_{nullptr};
};

void XiaomiLYWSD03MMC::publish_result(const xiaomi_ble::XiaomiParseResult &res) {
  if (res.temperature.has_value() && this->temperature_ != nullptr)
    this->temperature_->publish_state(*res.temperature);
}
```

`dump_bindkey_(TAG)` logs the bindkey from `dump_config()`. In Python, add `"xiaomi_ble"` to `AUTO_LOAD` and set the
address and the bindkey with `xiaomi_ble.setup_xiaomi_device()`, which reads `mac_address` and, when it is set,
`bindkey`:

```python
async def to_code(config: ConfigType) -> None:
    var = await ble_device_base.new_ble_device_component(config)
    xiaomi_ble.setup_xiaomi_device(var, config)

    sensors = sensor.sub_sensors(config)
    await sensors(CONF_TEMPERATURE, var.set_temperature)
```

The codegen class lists the base, for example
`xiaomi_ble.XiaomiEncryptedDevice, cg.Component`. These classes are available in ESPHome 2026.11.0 and later (esphome/esphome#21481).

## Implementing a tracker for a new chip

A tracker drives the chip's scanner and provides the `BLEHub` method surface defined in
`ble_device_base/ble_hub.h`. `BLEHub` is not an abstract interface: exactly one tracker exists
per build, so it is a **compile-time alias** to that tracker's class, bound in
`ble_device_base/ble_hub_impl.h` and checked against the `BLEHubContract` C++20 concept with a
`static_assert` — no vtable, every hub call inlinable. Adding a chip therefore means two
mechanical edits besides the tracker itself: the tracker's codegen emits its
`USE_<CHIP>_BLE_TRACKER` define, and `ble_hub_impl.h` gains the matching
`#elif defined(USE_<CHIP>_BLE_TRACKER)` alias arm. A tracker missing part of the surface fails
the `static_assert` at compile time. Its Python module **must** call
`ble_device_base.register_hub_provider("<component>")` at import time — without it, configs that
bind through the generated `ble_hub_id` are rejected by the missing-tracker gate (an explicit
`ble_hub_id:` bypasses the registry). The registry is also what lets that error name real
component keys instead of a C++ class; a CI test asserts every in-tree `BLEHub` subclass
registered, so a forgotten call fails the build rather than a user's valid config. Finally, add a
one-line entry to `ble_device_base._IN_TREE_HUB_PROVIDERS`, keyed by *target platform* (for
example `"ln882x": "ln882h_ble_tracker"`) — it only phrases the missing-tracker error, but CI
asserts the table matches the in-tree hubs. Out-of-tree BLE hubs are not supported: a new chip is
supported by adding an in-tree tracker component.

```cpp
// The BLEHubContract surface every tracker provides (ble_hub.h):
void register_listener(ESPBTDeviceListener *listener);
void set_raw_advertisement_callback(RawAdvertisementCallback callback);
static constexpr HubCapabilities get_capabilities();
void get_adapter_mac(uint8_t out[6]);  // printable (MSB-first) order
bool scan_running();
bool scan_active();
bool request_scan_mode(bool active);   // required; return false when the mode cannot be honored

// Push hubs only — the concept requires both exactly when
// USE_BLE_SCANNER_STATE_CALLBACK is defined:
void set_scanner_state_callback(ScannerStateCallback callback);
ScannerState get_scanner_state();
```

The last two members are the optional **push path** for scanner-state transitions (today only
`esp32_ble_tracker` provides them). A push hub must emit a transition for every accepted *or
refused* mode request — on push builds consumers skip their own polled mode report
(`bluetooth_proxy` polls only when `USE_BLE_SCANNER_STATE_CALLBACK` is not defined), so a missed
emission means the subscriber never learns the mode changed. The `static_assert` cannot catch
that; it is a behavioral obligation.

### Scan-mode requests

Consumers (for example `bluetooth_proxy`, answering Home Assistant's scanner-mode request) call
`request_scan_mode(active)` to ask for active or passive scanning:

- **Return `true`** when the hub honors the request. Apply the mode immediately: restart a running
  scan with the new mode, and let an idle scan pick it up on its next start. Do **not** notify
  `on_scan_end()` for a mode-flip restart — the scan logically continues.
- **Return `false`** when the hub cannot change mode — a passive-only controller asked for
  active scanning, or the hub simply has no mode switch. The caller reports the real state back
  to its subscriber; the hub does not need to log. Every tracker implements
  `request_scan_mode()` — the concept requires it, there is no default.

A hub whose `HubCapabilities::active_scan` is `false` returns `!active`: a passive request is
already satisfied, an active one cannot be honored.

Whether the hub honors requests is advertised by `HubCapabilities::scan_mode_switch`, so
consumers can gate features on the switch without probing. It is independent of `active_scan`:
that bit describes what the **controller** can do, `scan_mode_switch` whether the hub exposes a
**runtime switch**. A hub may support active scanning and still keep
`scan_mode_switch = false` — `esp32_ble_tracker` does, driving its mode through its own tracker
API instead. Implementing `request_scan_mode()` and advertising the switch are independent: only
hubs that expose a working runtime switch set the bit (rp2, ln882h, and bk72xx, whose
`bk72xx_ble` reconciler drives active scanning even though the BDK scan API itself is
passive-only).

For each received advertisement, build a neutral device with
`ESPBTDevice::from_scan_result(mac, rssi, addr_type, data, data_len)` — `mac` is in BLE controller
order (least-significant octet first) — and offer it to each registered listener.

### Address byte order

Two orders exist, and mixing them up silently produces reversed addresses:

- **Controller order** (least-significant octet first) — what the radio delivers and what
  `from_scan_result()` takes. The raw-advertisement callback is different: `RawAdvertisement`
  carries the address already packed as a `uint64` — producers convert their native order at the
  emit site, so no byte-order convention crosses that contract.
- **Printable order** (most-significant octet first) — what users read, what `get_adapter_mac()`
  returns, and how `ESPBTDevice` stores the address internally.

To pack a controller-order MAC into the `uint64` the native API speaks (for example when
forwarding raw advertisements), use `ble_device_base::mac_lsb_first_to_uint64(mac)` — it produces
the same value `esp32_ble::ble_addr_to_uint64()` has always produced for that address, so all
platforms agree on the wire. For an already-parsed device use `ESPBTDevice::address_uint64()`,
which accounts for the MSB-first internal storage.

Chip differences are expressed as data, never as platform conditionals in consumers:
`HubCapabilities` reports whether the controller supports active scanning, whether advertisement
and scan response arrive merged, whether GATT connections are available, and whether the hub
honors runtime scan-mode requests (`scan_mode_switch` — the one bit with an in-tree consumer
today: `bluetooth_proxy` gates its mode-switch feature flag on it).

In Python, declare the codegen class with `BLEHub` as a parent so `use_id(BLEHub)` can resolve it:

```python
MyTracker = my_ns.class_("MyTracker", ble_device_base.BLEHub, cg.Component)
```

## ESP32 scan duplicate filter

The ESP32, ESP32-C3 and ESP32-S3 controllers can drop advertisements they have already reported
(`scan_duplicate` in `esp_ble_scan_params_t`). ESPHome never turns this on, so `esp32_ble` sets the
filter's cache to its smallest size, 10 devices, which saves about 1 KB of RAM.

A component that starts a scan with duplicate filtering on asks for the cache size it needs from
`to_code`. When several components ask, the largest request wins.

```python
from esphome.components import esp32_ble


async def to_code(config):
    esp32_ble.request_scan_duplicate_cache_size(100)
```

A request raises an error once the size is written, which happens after every component's `to_code` has run,
or when it is above 1000. On other variants it does nothing. A user's `CONFIG_BT_CTRL_SCAN_DUPL_CACHE_SIZE` (C3/S3)
or `CONFIG_BTDM_SCAN_DUPL_CACHE_SIZE` (ESP32) in `sdkconfig_options` overrides any request.
`request_scan_duplicate_cache_size()` is available in ESPHome 2027.1.0 and later (esphome/esphome#24504).

## Migrating from the esp32-only API

Before `ble_device_base`, the shared BLE types lived in `esp32_ble_tracker`. External components
written against that API map as follows. (Every in-tree sensor platform already runs on the
neutral API; until your external component migrates, the historical `esp32_ble_tracker` surface
keeps working unchanged on esp32.)

| Before (`esp32_ble_tracker`) | Now |
| --- | --- |
| `from esphome.components import esp32_ble_tracker` | `from esphome.components import ble_device_base` |
| `DEPENDENCIES = ["esp32_ble_tracker"]` | `AUTO_LOAD = ["ble_device_base"]` |
| `.extend(esp32_ble_tracker.ESP_BLE_DEVICE_SCHEMA)` | `.extend(ble_device_base.BLE_DEVICE_SCHEMA)` |
| `esp32_ble_id:` (the schema's generated tracker reference) | `ble_hub_id:` — only relevant when set explicitly |
| `esp32_ble_tracker.register_ble_device(var, config)` | `ble_device_base.register_ble_device(var, config)` |
| `esp32_ble_tracker::ESPBTDeviceListener` | `ble_device_base::ESPBTDeviceListener` — the esp32 listener is a *subclass* of the neutral one that additionally carried `set_parent()` / `parent_`; a component that used the tracker back-pointer needs another route to the hub |
| `#include "esphome/components/esp32_ble_tracker/esp32_ble_tracker.h"` | `#include "esphome/components/ble_device_base/ble_device.h"` |
| `ESPBTUUID::get_uuid()` / `ESPBTUUID::from_uuid()` | unchanged — kept as esp32-only members of the neutral type (`#ifdef USE_ESP32`) |
| `ESPBTDevice::parse_scan_rst()` / `get_scan_result()` | kept on esp32 for compatibility — prefer `from_scan_result()` and the neutral accessors; deprecation is a planned follow-up pending feedback on the raw scan-result fields, with no removal release announced |

On esp32, `esp32_ble_tracker` aliases the neutral advertisement types (and derives its listener
from the neutral one) for backward compatibility, so existing esp32-only components keep
compiling. Components that should work on every BLE platform must use the `ble_device_base` names
directly and must not include esp32 headers.

GATT client components (the `ble_client` family) remain esp32-only by component dependency
(`DEPENDENCIES = ["esp32_ble_tracker"]`) — they sit outside the neutral layer entirely.
Separately, `HubCapabilities::gatt` advertises whether the platform has a `bluetooth_connection`
GATT backend (esp32 and rp2 today), which is what `bluetooth_proxy` active connections build on.

## BLE client nodes

A component on a BLE client is created, registered as a component and attached to the client in one call:

```python
var = await ble_client.new_ble_node_component(config)
```

This replaces `cg.new_Pvariable()`, `cg.register_component()` and `ble_client.register_ble_node()`.

In C++, the client (`this->parent_`) looks up a characteristic and writes to it for you.
`find_char_handle(service, chr, notify)` returns the handle of a discovered characteristic, or 0 when it is missing,
and logs a warning in that case. Both UUIDs are `ESPBTUUID`s or both are 16-bit numbers. With `notify` set to `true`
it also registers for notifications through the client's `register_for_notify()`; if that fails it logs a warning and
still returns the handle. `write_char(handle, data, len)` queues a write without response (pass
`ESP_GATT_WRITE_TYPE_RSP` as a fourth argument for a write with response). It returns `false`, with one warning
logged, for handle 0 (a failed lookup) or when the stack refuses the write, so no check of the handle is needed first:

```cpp
// Before, in gattc_event_handler()
auto *chr = this->parent_->get_characteristic(ANOVA_SERVICE_UUID, ANOVA_CHARACTERISTIC_UUID);
if (chr == nullptr) {
  ESP_LOGW(TAG, "[%s] No control service found at device, not an Anova..?", LOG_STR_ARG(this->get_log_name()));
  break;
}
this->char_handle_ = chr->handle;
auto status = esp_ble_gattc_register_for_notify(this->parent_->get_gattc_if(), this->parent_->get_remote_bda(),
                                                chr->handle);
if (status)
  ESP_LOGW(TAG, "esp_ble_gattc_register_for_notify failed, status=%d", status);

// Before, in write_request_()
auto status = esp_ble_gattc_write_char(this->parent_->get_gattc_if(), this->parent_->get_conn_id(),
                                       this->char_handle_, pkt->length, pkt->data, ESP_GATT_WRITE_TYPE_NO_RSP,
                                       ESP_GATT_AUTH_REQ_NONE);
if (status)
  ESP_LOGW(TAG, "[%s] esp_ble_gattc_write_char failed, status=%d", this->parent_->address_str(), status);

// After
this->char_handle_ = this->parent_->find_char_handle(ANOVA_SERVICE_UUID, ANOVA_CHARACTERISTIC_UUID, true);
// ...
this->parent_->write_char(this->char_handle_, pkt->data, pkt->length);
```

`write_char()` and `find_char_handle()` are available in ESPHome 2027.1.0 and later (esphome/esphome#23901).

## BLE server connections

A component that notifies or indicates through `esp32_ble_server` can size each payload to what the connected client
accepts. Per-client MTU tracking is opt-in so configs that do not use it pay no flash or RAM. Call
`request_client_mtu()` from `to_code` to compile it in:

```python
from esphome.components import esp32_ble_server


async def to_code(config):
    esp32_ble_server.request_client_mtu()
```

`get_client_mtu(conn_id)` returns the ATT MTU negotiated on that connection. It is 23, the default ATT MTU, until the
client negotiates a larger one, and for a `conn_id` that is not connected. A notification carries at most the MTU
minus 3 bytes of value, and an attribute value is at most 512 bytes:

```cpp
#include "esphome/components/esp32_ble_server/ble_server.h"

uint16_t mtu = esp32_ble_server::global_ble_server->get_client_mtu(conn_id);
size_t max_value_len = std::min<size_t>(mtu - 3, 512);  // 3-byte ATT header, 512-byte attribute limit
```

The value is always 23 inside `on_connect`, because the MTU exchange comes later, and inside `on_disconnect`, because
the client has already been removed. Read it when you are about to send instead. It only tracks exchanges started by
the remote client; if this device started the exchange as a `ble_client`, the value is not updated. A characteristic's
`notify()` sends the same value to every subscribed client, so with several clients connected, size it for the
smallest MTU.

`request_client_mtu()` and `get_client_mtu()` are available in ESPHome 2027.1.0 and later (esphome/esphome#24612).
