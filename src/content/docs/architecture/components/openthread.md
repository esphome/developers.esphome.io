---
title: "OpenThread"
---

## Polling for a response on a sleepy child

A sleepy Thread child (`device_type: MTD` with a `poll_period`) receives what waits at its parent only when it polls.
After a component sends something that expects an answer, call the `openthread` component so the child polls its
parent soon, instead of leaving the answer at the parent until the next regular poll.

After a successful write on a TCP socket, call `expect_tcp_ack()` with the socket's file descriptor:

```cpp
#ifdef USE_OPENTHREAD_MTD
#include "esphome/components/openthread/openthread.h"
#endif

void MyComponent::send_() {
  ssize_t sent = this->socket_->write(this->buf_, this->len_);
  if (sent <= 0)
    return;
#ifdef USE_OPENTHREAD_MTD
  openthread::global_openthread_component->expect_tcp_ack(this->socket_->get_fd());
#endif
}
```

The child then polls its parent up to 8 times, 188 ms apart (OpenThread's own fast poll count and period). Another
call while it is polling starts the count again. On ESP32 the polls stop as soon as the peer has acknowledged
everything sent on each socket passed to `expect_tcp_ack()`, using the lwIP TCP ACK tracking
(esphome/esphome#24250), which the `openthread` component turns on for `MTD` builds. The tracking only sees sockets
the main loop watches (made with `socket_loop_monitored()` or accepted with `accept_loop_monitored()`). For any other
socket, and where the tracking is not built (the `lwip_tcp` socket implementation, or Zephyr), every one of the 8
polls is sent.

Each reason to poll is a value of `ResponsePollRequester`. For a response that does not travel over TCP, use the
general pair:

- `request_response_polls(requester)` starts the polls for that requester, or starts the count again.
- `cancel_response_polls(requester)` ends that requester's wait, for example when its response has arrived.

The polls go on while any requester still waits, and stop after the 8th poll in any case. `expect_tcp_ack()` uses
`ResponsePollRequester::RESPONSE_POLL_REQUESTER_TCP_ACK`, which is currently the only value; another use adds its own
value to the enum.

All of these are for the main loop only. They do nothing when `poll_period` is 188 ms or less, including when the
radio is always on, and setting such a poll period stops polls that are under way. `USE_OPENTHREAD_MTD` is defined
only when the configuration has `openthread:` with `device_type: MTD`, so code that calls these functions is built
only then.

It is available in ESPHome RELEASE and later (esphome/esphome#24278).
