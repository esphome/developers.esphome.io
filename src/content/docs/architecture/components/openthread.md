---
title: "OpenThread Connection State"
---

A component can be told when the device joins or leaves the Thread network, instead of polling `is_connected()`.
The callbacks are kept in a `StaticCallbackManager` sized at code generation: with none requested, the list and the
code that calls it are left out of the build.

## Python

Reserve a slot in `to_code`, once per callback the component registers:

```python
import esphome.codegen as cg
from esphome.components import openthread

DEPENDENCIES = ["openthread"]


async def to_code(config):
    var = await cg.new_component(config)
    openthread.request_openthread_connect_state_listener()
```

## C++

Register the callback in `setup()`:

```cpp
#include "esphome/components/openthread/openthread.h"

class MyComponent : public Component {
 public:
  void setup() override {
    openthread::global_openthread_component->add_connect_state_callback(
        [this](bool connected) { this->on_openthread_connect_state_(connected); });
  }

 protected:
  void on_openthread_connect_state_(bool connected);
};
```

The callback is called when the OpenThread component's `is_connected()` changes: `true` when the device becomes a
child or takes a higher role, `false` when it is detached, Thread is disabled, or the OpenThread task fails.

A `true` call does not mean the device has an address yet. The off-mesh routable prefix often arrives about 2 s after
the role change, so `get_omr_address()` can still return an empty `std::optional` in the callback, and it is also
empty while a failed OpenThread task cleans up. Check `has_value()` and look again later.

Like the Ethernet and WiFi listeners, it is called on the main loop, so it may use any component or entity. The
OpenThread task only records the change and wakes the OpenThread component's `loop()`, which calls the listeners. A
drop and recovery that both happen before that `loop()` runs are not reported.

It is available in ESPHome 2027.1.0 and later (esphome/esphome#24339).
