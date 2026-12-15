---
title: "OTA add_state_listener() Deprecated"
date: 2026-12-14
authors: bdraco
---

Components now listen for OTA state changes through one global listener list. The per-component
`OTAComponent::add_state_listener()` warns at compile time in **ESPHome 2027.1.0**, and it and `ota::OTAStateListener`
will be removed in **ESPHome 2027.7.0**.

The global listener already says which OTA component an update came from, so a component that only cares about one of
them filters on that pointer.

<!-- excerpt -->

## Background

A device can have several OTA components at once (`esphome`, `web_server`, `http_request`). Since OTA was split into
platforms in 2024, there have been two ways to hear an update: a listener list in every OTA component, and a global
list that hears all of them. Components such as the BLE trackers used the global one; http_request update was the last
in-tree user of the per-component one.

Keeping both cost memory in every build: each OTA component carried its own growing list, with its growth code and a
heap block made at boot, even when nothing registered on it.

## What's Changing

- `ota.request_ota_global_state_listener()` reserves one slot in the global list. Codegen sizes the list from these
  calls, so it needs no heap.
- http_request update and the seven in-tree global listeners use it, so no in-tree build carries the per-component
  list any more. The saving is 8 to 16 bytes of RAM and 20 to 176 bytes of flash, depending on the configuration.
- `add_state_listener()` still works but warns when a component calls it, and `ota.request_ota_state_listeners()` keeps
  working for older external components: it reserves a global slot and compiles in `add_state_listener()`.

### Changes

- [PR #23792](https://github.com/esphome/esphome/pull/23792): use one OTA listener list and deprecate
  `add_state_listener()`

## Who This Affects

**External components** that do any of these:

- call `OTAComponent::add_state_listener()`;
- derive from `ota::OTAStateListener` and implement `on_ota_state()`;
- call `ota.request_ota_state_listeners()` or `ota.request_ota_component_state_listeners()` in `to_code`.

**Users** of an external component that calls `add_state_listener()` see a compile warning. Please ask the
component's maintainer to update it. YAML configurations need no change.

## Migration Guide

In Python, reserve a global slot instead:

```python
from esphome.components import ota

# Before
ota.request_ota_state_listeners()

# After
ota.request_ota_global_state_listener()
```

In C++, derive from `ota::OTAGlobalStateListener`, register with the global callback, and filter on the OTA component
you used to register with:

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

A component that reacts to any OTA component, for example to stop a radio scan during an update, leaves out the
pointer check.

## Supporting Multiple ESPHome Versions

`ota::OTAGlobalStateListener` and `add_global_state_listener()` exist since ESPHome 2026.1.0, so the C++ side works
unchanged on every version since then. `ota.request_ota_global_state_listener()` is new in 2027.1.0; on older versions
`ota.request_ota_state_listeners()` reserves the global slot:

```python
if hasattr(ota, "request_ota_global_state_listener"):
    ota.request_ota_global_state_listener()
else:
    ota.request_ota_state_listeners()
```

## Timeline

- **ESPHome 2027.1.0 (January 2027):** one global OTA listener list; `add_state_listener()` warns at compile time
- **ESPHome 2027.7.0 (July 2027):** `add_state_listener()` and `ota::OTAStateListener` are removed

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)

## Related Documentation

- [OTA Updates: Listening for OTA State](/architecture/components/ota/#listening-for-ota-state)
- [PR #23792: Use one OTA listener list and deprecate
  add_state_listener()](https://github.com/esphome/esphome/pull/23792)
