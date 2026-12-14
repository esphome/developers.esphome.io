---
title: "OpenThread Connection State"
---

A component can be told when the device joins or leaves the Thread network, instead of polling `is_connected()`.
The listeners are a [`SLOT_LIST`](/contributing/code/#stl-container-guidelines): with none registered, they take no
space.

## Python

Register the component in `to_code`:

```python
import esphome.codegen as cg
from esphome.components import openthread

DEPENDENCIES = ["openthread"]


async def to_code(config):
    var = await cg.new_component(config)
    await openthread.register_connect_state_listener(var)
```

## C++

```cpp
#include "esphome/components/openthread/openthread.h"

class MyComponent : public Component, public openthread::OpenThreadConnectStateListener {
 public:
  void on_openthread_connect_state(bool connected) override {
    // On the OpenThread task, not the main loop
    this->enable_loop_soon_any_context();
  }
};
```

`on_openthread_connect_state()` is called when the OpenThread component's `is_connected()` changes: `true` when the
device becomes a child or takes a higher role, `false` when it is detached or Thread is disabled.

Unlike the Ethernet and WiFi listeners, it is called from the OpenThread state callback, on the OpenThread task, on
both ESP32 and nRF52. Do only work that is safe from another task there, such as `enable_loop_soon_any_context()` or
setting an atomic, and do the rest in `loop()`.

The listener was added in esphome/esphome#24339.
