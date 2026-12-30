---
title: "Logger add_log_callback() Takes Any Callable; the (instance, fn) Form Is Deprecated"
date: 2026-12-17
authors: bdraco
---

`logger::global_logger->add_log_callback()` now takes any callable, so a component that receives log lines registers
`bind_method<&MyComponent::on_log>(this)` instead of writing a `void *` thunk. The `(instance, fn)` form still works, is
deprecated, and will be removed in **ESPHome 2027.7.0**.

This is not a breaking change today: existing external components keep compiling, with a deprecation warning.

<!-- excerpt -->

## Background

**[PR #24442](https://github.com/esphome/esphome/pull/24442): Register log callbacks with bind_method**

The callback is stored in the same two words as before, so RAM does not change. Flash grows by a few bytes in the
logger's dispatch loop (16 bytes on ESP8266 and 4 bytes on ESP32 in the measured build). The new form removes the
`static_cast` from every subscriber.

## Migration Guide

```cpp
// Before (deprecated, removed in 2027.7.0)
logger::global_logger->add_log_callback(
    this, [](void *self, uint8_t level, const char *tag, const char *message, size_t message_len) {
      static_cast<MyComponent *>(self)->on_log(level, tag, message, message_len);
    });

// After
logger::global_logger->add_log_callback(bind_method<&MyComponent::on_log>(this));

// The member it binds, in MyComponent
void on_log(uint8_t level, const char *tag, const char *message, size_t message_len);
```

Keep calling `logger.request_log_listener()` from `to_code`, once per callback. Without a slot, `add_log_callback()`
compiles to nothing and no log lines arrive.

`bind_method` (esphome/esphome#24454) does not repeat the callback's argument types. A `[this]` lambda works too; keep
its captures to one pointer, or it is moved to the heap.

## Supporting Multiple ESPHome Versions

```cpp
#include "esphome/core/version.h"

#if ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
  logger::global_logger->add_log_callback(bind_method<&MyComponent::on_log>(this));
#else
  logger::global_logger->add_log_callback(
      this, [](void *self, uint8_t level, const char *tag, const char *message, size_t message_len) {
        static_cast<MyComponent *>(self)->on_log(level, tag, message, message_len);
      });
#endif
```

## Timeline

- **ESPHome 2027.1.0:** `add_log_callback(callback)` added; `add_log_callback(instance, fn)` deprecated
- **ESPHome 2027.7.0:** `add_log_callback(instance, fn)` removed

## Finding Code That Needs Updates

```bash
grep -rn -A3 'add_log_callback(' your_component/ | grep -E 'void \*|(this|nullptr)[[:space:]]*,'
```

`add_log_callback(callback)` is available in ESPHome 2027.1.0 and later
([esphome/esphome#24442](https://github.com/esphome/esphome/pull/24442)).

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)
