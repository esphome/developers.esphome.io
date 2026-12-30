---
title: "OTA Updates"
---

A device can have several OTA components at once (`esphome`, `web_server`, `http_request`). A component that has to
react to an update, for example to stop a radio scan while the new firmware is written, listens for OTA state changes.

## Listening for OTA State

One global listener list hears every OTA component. Reserve a slot for it in the component's `to_code`:

```python
import esphome.codegen as cg
from esphome.components import ota
from esphome.types import ConfigType


async def to_code(config: ConfigType) -> None:
    var = await cg.new_component(config)
    ota.request_ota_global_state_listener()
```

Call it once for each instance that registers a listener; each call reserves one slot. In C++, derive from
`ota::OTAGlobalStateListener` and register in `setup()`. The listener is told which OTA component the update came
from, so a component that only cares about one of them compares the pointer and returns early:

```cpp
#ifdef USE_OTA_STATE_LISTENER
#include "esphome/components/ota/ota_backend.h"
#endif

class MyComponent : public Component
#ifdef USE_OTA_STATE_LISTENER
    , public ota::OTAGlobalStateListener
#endif
{
 public:
  void setup() override {
#ifdef USE_OTA_STATE_LISTENER
    ota::get_global_ota_callback()->add_global_state_listener(this);
#endif
  }

#ifdef USE_OTA_STATE_LISTENER
  void on_ota_global_state(ota::OTAState state, float progress, uint8_t error,
                           ota::OTAComponent *component) override {
    if (state == ota::OTA_STARTED) {
      // stop work that must not run during the update
    } else if (state == ota::OTA_ERROR || state == ota::OTA_ABORT) {
      // resume it
    }
  }
#endif
};
```

`USE_OTA_STATE_LISTENER` is only defined when the configuration has OTA, so guard the base class, the include and
the registration with it. The states are `OTA_STARTED`, `OTA_IN_PROGRESS` (with `progress` in percent),
`OTA_COMPLETED`, `OTA_ABORT` and `OTA_ERROR` (with an `error` code). Calls arrive on the main loop.

`ota.request_ota_global_state_listener()` is available in ESPHome 2027.1.0 and later (esphome/esphome#23792).

### Moving off add_state_listener()

The per-component listener, `OTAComponent::add_state_listener()` with `ota::OTAStateListener`, is deprecated and is
removed in 2027.7.0. It kept a growing list in every OTA component; the global listener already says which component
an event came from. Move to the global listener and filter on the component you used to register with:

```cpp
// Before
class MyComponent : public Component, public ota::OTAStateListener {
  void setup() override { this->ota_parent_->add_state_listener(this); }
  void on_ota_state(ota::OTAState state, float progress, uint8_t error) override;
};

// After
class MyComponent : public Component, public ota::OTAGlobalStateListener {
  void setup() override { ota::get_global_ota_callback()->add_global_state_listener(this); }
  void on_ota_global_state(ota::OTAState state, float progress, uint8_t error,
                           ota::OTAComponent *component) override {
    if (component != this->ota_parent_)
      return;
    // as before
  }
};
```

In Python, replace `ota.request_ota_state_listeners()` or `ota.request_ota_component_state_listeners()` with
`ota.request_ota_global_state_listener()`. `request_ota_state_listeners()` keeps working for older external
components: it still reserves a global slot and compiles in `add_state_listener()`, which now warns at compile time.

The deprecation is in ESPHome 2027.1.0 and later (esphome/esphome#23792).

## Keeping an ESP-IDF Partition Pointer

An OTA update of the partition table (`esphome upload --partition-table`) calls `esp_partition_unload_all()`, which
frees every `esp_partition_t`. A component that keeps a pointer from `esp_partition_find_first()` must stop using it
before that.

Request one slot per callback in code generation, when `ota` is in the configuration:

```python
from esphome.components import ota
from esphome.core import CORE

async def to_code(config):
    ...
    if ota.DOMAIN in CORE.loaded_integrations:
        ota.request_partition_table_callback()
```

Then register the callback in `setup()`. Without a request, `OTA_PARTITION_TABLE_CALLBACK_COUNT` is not defined and
the call compiles out:

```cpp
#ifdef OTA_PARTITION_TABLE_CALLBACK_COUNT
#include "esphome/components/ota/ota_backend.h"
#endif

void MyStorage::setup() {
  this->partition_ = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "storage");
  ...
#ifdef OTA_PARTITION_TABLE_CALLBACK_COUNT
  ota::add_partition_table_callback([this]() { this->partition_ = nullptr; });
#endif
}
```

The callback runs on the task that performs the update. Only the `esphome` OTA platform can update the partition
table, and it runs the update on the main loop. The device restarts right after the update, and `setup()` then looks
the partition up in the new table, so the callback only has to stop using the old pointer.

`ota.request_partition_table_callback()` is available in ESPHome 2027.1.0 and later (esphome/esphome#23947).

## Uploads Without an MD5

An OTA platform passes the image's MD5 to the backend with `set_update_md5()` when it has one, as the `esphome`
platform does, and the backend refuses an image whose MD5 does not match. A platform whose uploads carry no MD5 (the
`web_server` upload, or a field bus that has no way to send one) calls `ota.request_image_check_without_md5()` in its
`to_code`:

```python
import esphome.codegen as cg
from esphome.components import ota
from esphome.const import CONF_ID
from esphome.types import ConfigType


async def to_code(config: ConfigType) -> None:
    var = cg.new_Pvariable(config[CONF_ID])
    await ota.ota_to_code(var, config)
    await cg.register_component(var, config)
    ota.request_image_check_without_md5()
```

On ESP8266 this compiles in a check of the image's structure (`USE_OTA_WITHOUT_MD5`): when no MD5 was set, the
boot loader must fit in the first 4 KB and the app's segment tables must end exactly at the bytes received, with
matching checksums, so a truncated or damaged upload is refused instead of being installed. A gzip-compressed image
is not checked this way. An update that has an MD5 is still checked by its
MD5, and a build where no platform asks for the check leaves it out. Only the ESP8266 backend has this check; on
other platforms the define changes nothing.

`ota.request_image_check_without_md5()` is available in ESPHome 2027.1.0 and later (esphome/esphome#24436).
