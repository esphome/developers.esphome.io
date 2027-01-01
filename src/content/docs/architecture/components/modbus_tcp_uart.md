---
title: "Modbus TCP framing"
---

The MBAP helpers find one Modbus TCP (MBAP) frame or one Modbus RTU frame at the start of a buffer, and write an MBAP
frame. They do not write RTU frames. The header is `esphome/components/modbus_tcp_uart/mbap.h`. It is header-only. A
build that does not include it compiles none of it. It does not link the Modbus hub and does not need the `modbus`
component: the RTU parser and the size limits come from `modbus_base`, which `modbus_tcp_uart` loads automatically.

`tcp_uart` and `uart_tcp` do not include the header. They copy bytes. The `modbus_tcp_uart` component includes it.
That component is a UART in front of a raw `tcp_uart`. It does not open a socket.

The functions are in `esphome::modbus_tcp_uart`. `take_mbap` and `take_rtu` both return `Take`, an enum from
`modbus_base::helpers` that the header imports.

## MBAP Frames

`take_mbap(buf, len, &frame, &used)` reads one MBAP header plus its PDU from the start of `buf`:

- `TAKE_NEED_MORE`: bytes of the frame are missing.
- `TAKE_BAD`: the protocol id is not 0, or the length is outside 2 to 254. With a bad protocol id, `used` is the size
  of the frame the header announces. It can be larger than `len`: wait until that many bytes have arrived, then skip
  them. With an unusable length, `used` is 0 and the stream has no frame boundary left; `modbus_tcp_uart` then closes
  the connection. Do not search for the next frame byte by byte: a component that computes a fresh RTU CRC, as
  `modbus_tcp_uart` does, would turn a shifted header into a request nobody sent.
- `TAKE_FRAME`: `used` is the size of the frame. `frame` holds the transaction id `txn`, the unit id `unit`, and `pdu`
  with its length `pdu_len`. `frame.pdu` points into the caller's buffer. It is valid only until that buffer moves.

```cpp
#include "esphome/components/modbus_tcp_uart/mbap.h"

esphome::modbus_tcp_uart::Mbap frame;
size_t used = 0;
switch (esphome::modbus_tcp_uart::take_mbap(buf, len, &frame, &used)) {
  case esphome::modbus_tcp_uart::Take::TAKE_NEED_MORE:
    break;
  case esphome::modbus_tcp_uart::Take::TAKE_BAD:
    // Skip used bytes once they have arrived; with 0, close the connection.
    break;
  case esphome::modbus_tcp_uart::Take::TAKE_FRAME:
    // frame.pdu points into buf. Copy frame.pdu_len bytes before buf moves; echo frame.txn in the reply.
    break;
}
```

`write_mbap(dst, txn, unit, pdu, pdu_len)` writes the 7-byte MBAP header and the PDU to `dst` and returns the frame
length, 7 + `pdu_len`. It checks nothing: the caller makes sure that the PDU has 1 to 253 bytes and that `dst` holds
the whole frame.

To turn an MBAP frame into an RTU frame, write `frame.unit`, then the PDU, then its CRC: `crc16()` from
`esphome/core/helpers.h` over the unit and the PDU, low byte first.

## RTU Frames

`take_rtu(buf, len, replies, &frame_len)` finds the RTU frame at the start of a buffer. It calls
`modbus_base::helpers::take_rtu_frame`. Pass `replies` as true for what a server sends, false for what a client sends.

Where the function code gives the length, the frame ends there. It returns `TAKE_NEED_MORE` while bytes are missing
and `TAKE_BAD` when the CRC fails. For any other function code the frame ends at the last CRC match in `buf` from
4 bytes on, so a 0x00 behind it is taken in. That keeps a frame whose CRC ends in 0x00 whole: its CRC already matches
one byte before the end. It also means that when a broadcast frame, whose address is 0x00, follows such a frame in
`buf`, that address byte is counted into the first frame and the second frame loses it. A match on the last byte in
`buf` returns `TAKE_FRAME` at once; `take_rtu` does not wait for a 0x00. Without a match it returns `TAKE_NEED_MORE`,
and `TAKE_BAD` once it has `modbus_base::MAX_FRAME_SIZE` (256) bytes.

`modbus_tcp_uart` joins what a writer hands over with it: pieces until the frame is whole, and several frames from one
write:

```cpp
#include "esphome/components/modbus_tcp_uart/mbap.h"

uint16_t frame_len = 0;
switch (esphome::modbus_tcp_uart::take_rtu(buf, len, false, &frame_len)) {
  case esphome::modbus_tcp_uart::Take::TAKE_NEED_MORE:
    // Keep the bytes and wait for the next write.
    break;
  case esphome::modbus_tcp_uart::Take::TAKE_BAD:
    // Not a Modbus frame. modbus_tcp_uart drops the part it held, or the write.
    break;
  case esphome::modbus_tcp_uart::Take::TAKE_FRAME:
    // The first frame_len bytes are one whole frame. More may follow in buf.
    break;
}
```

To turn an RTU frame into an MBAP frame, leave out the address byte and the two CRC bytes:
`write_mbap(dst, txn, buf[0], buf + 1, frame_len - 3)`.

The helpers are available in ESPHome 2027.1.0 and later (esphome/esphome#20061).

## See Also

- [Modbus TCP UART component](https://esphome.io/components/modbus_tcp_uart/)
- [Modbus component](https://esphome.io/components/modbus/)
