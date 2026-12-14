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
