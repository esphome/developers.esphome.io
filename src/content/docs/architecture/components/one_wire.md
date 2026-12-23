---
title: "Interfacing via 1-Wire"
---

A 1-Wire device component, such as `dallas_temp`, inherits from `one_wire::OneWireDevice`. It holds the bus in
`this->bus_` and the device's ROM address in `this->address_`.

## Devices that are missing at boot

The bus is searched once at boot. `check_address_or_index_()` in `setup()` then selects the address when the
configuration sets `index`, or neither `address` nor `index`. If the device did not answer, it returns `false` and the
address stays at 0.

Call `find_late_address_()` on each update while the address is 0. It returns `true` as soon as an address is selected:

```cpp
void MyOneWireSensor::setup() {
  if (!this->check_address_or_index_())
    return;
  // configure the device
}

void MyOneWireSensor::update() {
  if (this->address_ == 0) {
    if (!this->find_late_address_()) {
      this->status_set_warning(LOG_STR("no sensor selected"));
      this->publish_state(NAN);
      return;
    }
    // configure the device, setup() could not do it
  }
  // read the device
}
```

- `find_late_address_()` searches the bus again, at most every 30 s. All devices on the bus share this limit, because a
  search blocks the main loop.
- New devices are only added behind the known ones, and only if the known ones still answer in the same order. An
  `index` therefore does not move to another device until the next restart.
- Without `address` and `index`, a device is only selected if it is the only one on the bus.
- Always call `check_address_or_index_()` in `setup()`. It reserves the memory for the devices that are found later.
- With a fixed `address`, the address is never 0, even if the device is missing. Check in `update()` whether the device
  was configured, and do it then if it was not.
