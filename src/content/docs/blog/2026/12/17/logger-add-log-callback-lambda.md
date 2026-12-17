---
title: "Logger add_log_callback() Takes a Lambda; the (instance, fn) Form Is Deprecated"
date: 2026-12-17
authors: bdraco
---

`logger::global_logger->add_log_callback()` now takes a `[this]` lambda, so a component that receives log lines no longer writes a `void *` thunk. The `(instance, fn)` form still works, is deprecated, and will be removed in **ESPHome 2027.7.0**.

This is not a breaking change today: existing external components keep compiling, with a deprecation warning.

<!-- excerpt -->

## Background

**[PR #24442](https://github.com/esphome/esphome/pull/24442): Register log callbacks with [this] lambdas**

The callback is stored in the same two words as before, so flash and RAM do not change. The new form removes the `static_cast` from every subscriber.

## Migration Guide

```cpp
// Before (deprecated, removed in 2027.7.0)
logger::global_logger->add_log_callback(
    this, [](void *self, uint8_t level, const char *tag, const char *message, size_t message_len) {
      static_cast<MyComponent *>(self)->on_log(level, tag, message, message_len);
    });

// After
logger::global_logger->add_log_callback(
    [this](uint8_t level, const char *tag, const char *message, size_t message_len) {
      this->on_log(level, tag, message, message_len);
    });
```

Keep the lambda's captures to `[this]` (or one pointer): a larger lambda is moved to the heap.

## Supporting Multiple ESPHome Versions

```cpp
#if ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
  logger::global_logger->add_log_callback(
      [this](uint8_t level, const char *tag, const char *message, size_t message_len) {
        this->on_log(level, tag, message, message_len);
      });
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
grep -rn -A1 'add_log_callback(' your_component/ | grep 'void \*'
```
