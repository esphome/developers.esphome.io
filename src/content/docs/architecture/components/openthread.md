---
title: "OpenThread Connection State"
---

A component can be told when the device joins or leaves the Thread network, instead of polling `is_connected()`.
Each listener is an [`InstanceCallback`](/contributing/code/#single-callback-slots) in a `StaticVector` sized at code
generation: with none requested, the list and the code that calls it are left out of the build.

## Python

Reserve a slot in `to_code`, once per callback the component registers:

```python
import esphome.codegen as cg
from esphome.components import openthread

DEPENDENCIES = ["openthread"]


async def to_code(config):
    var = await cg.new_component(config)
    openthread.request_connect_state_listener()
```

## C++

Register the callback in `setup()`:

```cpp
#include "esphome/components/openthread/openthread.h"

class MyComponent : public Component {
 public:
  void setup() override {
    openthread::global_openthread_component->add_connect_state_callback(this, [](void *self, bool connected) {
      static_cast<MyComponent *>(self)->on_openthread_connect_state_(connected);
    });
  }

 protected:
  void on_openthread_connect_state_(bool connected) {
    // On the OpenThread task, not the main loop
    this->enable_loop_soon_any_context();
  }
};
```

The callback is called when the OpenThread component's `is_connected()` changes: `true` when the device becomes a
child or takes a higher role, `false` when it is detached or Thread is disabled.

Unlike the Ethernet and WiFi listeners, it is called from the OpenThread state callback, on the OpenThread task, on
both ESP32 and nRF52. Do only work that is safe from another task there, such as `enable_loop_soon_any_context()` or
setting an atomic, and do the rest in `loop()`.

The listener was added in esphome/esphome#24339.
