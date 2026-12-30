---
title: "Interfacing via 1-Wire"
---

A 1-Wire device component, such as `dallas_temp`, inherits from `one_wire::OneWireDevice`. It holds the bus in
`this->bus_` and the device's ROM address in `this->address_`.

## Devices that are missing at boot

The bus is searched once at boot. `check_address_or_index_(true)` in `setup()` then selects the address when the
configuration sets `index`, or neither `address` nor `index`. If the device did not answer, it returns `false` and the
address stays at 0.

Call `find_late_address_()` on each update while the address is 0. It returns `true` as soon as an address is selected.
Configure the device when it answers, and try again on the next update if that fails:

```cpp
void MyOneWireSensor::setup() {
  if (this->check_address_or_index_(true))
    this->configured_ = this->configure_();
}

void MyOneWireSensor::update() {
  if (this->address_ == 0 && !this->find_late_address_()) {
    this->status_set_warning(LOG_STR("no sensor selected"));
    this->publish_state(NAN);
    return;
  }
  // setup() could not do it, or it failed
  if (!this->configured_)
    this->configured_ = this->configure_();
  if (!this->configured_) {
    this->status_set_warning(LOG_STR("configuration failed"));
    this->publish_state(NAN);
    return;
  }
  // read the device, and call status_clear_warning() when that worked
}
```

- `find_late_address_()` starts a search in the background, at most every 30 s for all devices on the bus together. The
  search reads one device per main loop iteration, so a device that is found gets its address on a later update.
  When a search finds new devices, a second search runs at once, and the new devices are kept only if it finds the
  same ones; otherwise they are dropped until the next search.
  On an I²C bridge such as `ds248x`, reading one device can block the main loop for more than 50 ms.
- New devices are only added behind the known ones, and only if the known ones still answer in the same order. An
  `index` therefore does not move to another device until the next restart. A missing device that the search finds
  before a known one is only found after a restart.
- Without `address` and `index`, a device is only selected if it is the only one on the bus.
- Always call `check_address_or_index_(true)` in `setup()`. With `index`, or without `address` and `index`, the `true`
  asks for the late search and reserves the memory for it; with a fixed `address` it has no effect. Without it, the
  bus is never searched again, and nothing in the log says so.
- With a fixed `address`, the address is never 0, even if the device is missing. That is why the example checks
  `configured_` separately.

It is available in ESPHome 2027.1.0 and later (esphome/esphome#24694).
