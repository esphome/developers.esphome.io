---
title: "TCP UART"
---

## Reading in place

`tcp_uart` keeps the bytes it received in its own buffer. A component that parses frames on top of it can read that
buffer in place instead of copying it with `read_array()`. The calls are members of `tcp_uart::TcpUart` in
`esphome/components/tcp_uart/tcp_uart.h`, not of `uart::UARTComponent`.

- `unread()` returns a `std::span<const uint8_t>` over the bytes not read yet. It is valid until `consume()` or the
  next `loop()` of the `tcp_uart`.
- `consume(len)` marks the first `len` of them as read, or all of them if there are fewer. A frame that is not
  complete yet stays unconsumed and is still at the front of `unread()` after more bytes arrive.
- `close_turn()` drops the unread bytes and closes the connection with the turn: a client reconnects, a server takes
  the next connection. Use it when nothing in the stream marks where the next frame starts, for example after a header
  with a bad length. Calling it again after the connection is closed does not delay the reconnect.

With several connections (`max_connections` above 1), only one connection is read at a time; it is said to have the
turn, and `turn_timeout` is how long the turn waits for the rest of a request. Bytes that are not consumed keep the turn
of their connection, also after `release_turn()`. `release_turn(rest)` ends the turn once the bytes already read are
consumed; `rest` (default `0`) is the number of bytes still missing from a request that started in them, and the turn
reads only those until they arrive. If the rest does not come within `turn_timeout`, the turn ends, its unread bytes are
dropped and that connection closes, so the late rest is never read as the start of a new request. While the buffer
is full, the timeout waits for `consume()` instead of the peer.

```cpp
const std::span<const uint8_t> data = this->parent_->unread();
const size_t used = parse_frame(data);  // 0 while the frame is not complete
if (used != 0) {
  this->parent_->consume(used);
}
```

`unread()`, `consume()` and `close_turn()` are available in ESPHome 2027.1.0 and later (esphome/esphome#23986).

## Stalled sends

With several connections (`max_connections` above 1), `tcp_uart` closes a connection whose send takes no byte for
`tcp_uart::TX_STALL_TIMEOUT_MS` (5000 ms, in `esphome/components/tcp_uart/tcp_uart.h`) while another client waits for
the turn. A component on top of `tcp_uart` that waits for room before it writes can wait as long, instead of keeping its
own copy of the value. Here `wait_start_ms_` is the `millis()` value from when the frame became ready to send:

```cpp
if (this->parent_->available_for_write() < FRAME_SIZE) {
  if (now - this->wait_start_ms_ < tcp_uart::TX_STALL_TIMEOUT_MS) {
    return;  // try again on the next loop
  }
  // give up on this frame
}
```

`TX_STALL_TIMEOUT_MS` is public in ESPHome 2027.1.0 and later (esphome/esphome#25105).
