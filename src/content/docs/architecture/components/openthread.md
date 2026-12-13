---
title: "OpenThread"
---

## Polling for a response on a sleepy child

A sleepy Thread child (`device_type: MTD` with a `poll_period`) receives what waits at its parent only when it polls.
After a component sends something that expects an answer, it can make the child poll its parent soon, instead of
leaving the answer at the parent until the next regular poll.

Each instance that waits for responses reserves a slot in its `to_code`, registers it in `setup()`, and requests polls
after it sends:

```python
from esphome.components import openthread


async def to_code(config: ConfigType) -> None:
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    openthread.request_response_poller()
```

```cpp
#ifdef ESPHOME_OPENTHREAD_RESPONSE_POLLER_COUNT
#include "esphome/components/openthread/openthread.h"
#endif

void MyComponent::setup() {
#ifdef ESPHOME_OPENTHREAD_RESPONSE_POLLER_COUNT
  this->poll_slot_ = openthread::global_openthread_component->register_response_poller(
      {this, [](void *self) { return static_cast<MyComponent *>(self)->socket_->all_sent_acked(); }});
#endif
}

void MyComponent::send_() {
  if (this->socket_->write(this->buf_, this->len_) <= 0)
    return;
#ifdef ESPHOME_OPENTHREAD_RESPONSE_POLLER_COUNT
  openthread::global_openthread_component->request_response_polls(this->poll_slot_);
#endif
}
```

- `openthread.request_response_poller()` reserves one slot. Call it once per instance. It returns `False` and
  reserves nothing unless the configuration has `openthread:` with `device_type: MTD`, the only type that polls its
  parent.
- `register_response_poller(check)` stores the instance's check and returns its slot. Call it once, from `setup()`.
  The instance behind the check must stay valid while the device runs.
- `request_response_polls(slot)` makes the child poll its parent up to 8 times, 188 ms apart (OpenThread's own fast
  poll count and period). Another request while it is polling starts the count again. The polls go on while any slot
  still waits, and stop after the 8th poll in any case.

A slot's wait ends in one of two ways:

- The check is asked before each poll, and ends the wait once it returns true. For a TCP peer's acknowledgement, use
  `Socket::all_sent_acked()` (esphome/esphome#24250), as in the example. It returns false when it cannot tell, for
  example on Zephyr, so every one of the 8 polls is then sent.
- `cancel_response_polls(slot)` ends the wait when the response arrives as an event. A slot that is only cancelled
  registers with no check: `register_response_poller({})`.

All of these are for the main loop only. Requests do nothing when `poll_period` is 188 ms or less, including when the
radio is always on, and setting such a poll period stops polls that are under way.
`ESPHOME_OPENTHREAD_RESPONSE_POLLER_COUNT` is defined only when some instance reserved a slot, so a build that uses
none of this carries none of its code.

It is available in ESPHome RELEASE and later (esphome/esphome#24278).
