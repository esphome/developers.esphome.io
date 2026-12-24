---
title: "Logger add_level_listener() Deprecated in Favor of add_level_callback()"
date: 2026-12-17
authors: bdraco
---

Components that follow log level changes now register a method with
`logger::global_logger->add_level_callback(bind_method<&MyComponent::on_log_level_change_>(this))` instead of inheriting
`logger::LoggerLevelListener`. `add_level_listener()` still works, warns at compile time in **ESPHome 2027.1.0**, and
will be removed with `LoggerLevelListener` in **ESPHome 2027.7.0**.

<!-- excerpt -->

## Background

**[PR #24444](https://github.com/esphome/esphome/pull/24444): Register log level callbacks with bind_method**

A listener interface adds a vtable to every subscriber. The callbacks are stored in a list that allocates nothing until
one is added. The logger select is smaller in flash and RAM as a result.

## Migration Guide

```cpp
// Before (deprecated, removed in 2027.7.0)
class MyComponent : public Component, public logger::LoggerLevelListener {
 public:
  void setup() override { logger::global_logger->add_level_listener(this); }
  void on_log_level_change(uint8_t level) override { /* ... */ }
};

// After
class MyComponent : public Component {
 public:
  void setup() override {
    logger::global_logger->add_level_callback(bind_method<&MyComponent::on_log_level_change_>(this));
  }

 protected:
  void on_log_level_change_(uint8_t level) { /* ... */ }
};
```

Keep calling `logger.request_logger_level_listeners()` from `to_code`; it compiles the callbacks in.

## Supporting Multiple ESPHome Versions

```cpp
#include "esphome/core/version.h"

class MyComponent : public Component
#if ESPHOME_VERSION_CODE < VERSION_CODE(2027, 1, 0)
    , public logger::LoggerLevelListener
#endif
{
 public:
  void setup() override {
#if ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
    logger::global_logger->add_level_callback(bind_method<&MyComponent::on_log_level_change>(this));
#else
    logger::global_logger->add_level_listener(this);
#endif
  }
  void on_log_level_change(uint8_t level)
#if ESPHOME_VERSION_CODE < VERSION_CODE(2027, 1, 0)
      override
#endif
  { /* ... */ }
};
```

## Timeline

- **ESPHome 2027.1.0:** `add_level_callback()` added; `add_level_listener()` deprecated
- **ESPHome 2027.7.0:** `add_level_listener()` and `LoggerLevelListener` removed

## Finding Code That Needs Updates

```bash
grep -rn 'LoggerLevelListener\|add_level_listener' your_component/
```

`add_level_callback()` is available in ESPHome 2027.1.0 and later
([esphome/esphome#24444](https://github.com/esphome/esphome/pull/24444)).

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)
