---
title: "Light Default Transition Transformer Is Reused"
date: 2026-12-27
authors: bdraco
---

A light now keeps its default transition transformer after the first transition and sets it up again for the next one,
instead of allocating and freeing one on every transition. `LightTransformer` gains `can_reuse()`, and
`LightTransitionTransformer` loses the protected members `end_values_`, `intermediate_values_` and
`changing_color_mode_`.

This is a **developer breaking change** for external components in **ESPHome 2027.1.0 and later**.

<!-- excerpt -->

## Background

**[PR #24227](https://github.com/esphome/esphome/pull/24227): Reuse the default transition transformer**

With the default transition length of 1 s, almost every light call starts a transition, and each one allocated a
transformer on the heap and freed it when the transition ended. Zigbee lights start about 10 light calls a second
during a transition. Reusing the transformer removes that heap churn.

The transition transformer also no longer stores its end and halfway values: `apply()` works them out from the start
and target values. That shrinks it from 192 to 100 bytes on 32-bit chips. The one object kept per dimmable light
after its first transition is that size (120 bytes for an addressable light). Builds with only on/off lights compile
the reuse code out.

## What's Changing

- `LightTransformer` has `virtual bool can_reuse() const`, `false` by default. A transformer that returns `true` is
  kept by `LightState` and set up again for the next transition.
- `LightOutput::create_default_transition()` returns the new `final` class `DefaultLightTransitionTransformer`, and
  `AddressableLight::create_default_transition()` returns `DefaultAddressableLightTransformer`. Of the transformers
  ESPHome ships, only these two return `true`.
- `LightTransitionTransformer`, `AddressableLightTransformer` and their subclasses return `false` by default, so a
  custom transformer is still freed after each transition, as before, unless it overrides `can_reuse()` (see the
  Migration Guide).
- `LightTransitionTransformer` no longer has `end_values_`, `intermediate_values_` and `changing_color_mode_`.

## Who This Affects

**External components that subclass `LightTransitionTransformer` and use the removed members.** These fail to compile.
Known examples:

- `esp32_rmt_dop_led_h_bridge` in
  [kbx81/esphome_external_components](https://github.com/kbx81/esphome_external_components): its `start()` writes
  the three members and its `apply()` reads them.
- `ultra_analog_strip` and `ultra_line` in
  [intermittech/quinled-ultra-esphome](https://github.com/intermittech/quinled-ultra-esphome): their `start()` passes
  `end_values_` and `changing_color_mode_` to the light.

Subclasses that do not use these members, transformers that derive from `LightTransformer`, and components that
create the stock `LightTransitionTransformer` themselves keep working as before.

**Standard YAML configurations are not affected.**

## Migration Guide

Use `start_values_` and `target_values_`, and work out the values you need where you need them, as the stock
`apply()` now does:

```cpp
// Before
void MyTransition::start() {
  LightTransitionTransformer::start();
  this->parent_->begin_fade(this->end_values_, this->changing_color_mode_);
}

// After
void MyTransition::start() {
  LightTransitionTransformer::start();
  light::LightColorValues end = this->target_values_;
  if (this->start_values_.is_on() && !this->target_values_.is_on()) {
    end = this->start_values_;  // turning off fades the start values to zero brightness
    end.set_brightness(0.0f);
  }
  bool changing_color_mode = this->start_values_.get_color_mode() != end.get_color_mode();
  this->parent_->begin_fade(end, changing_color_mode);
}
```

A color mode change fades the start values off up to the halfway point, then fades the target values on in the new
mode. `intermediate_values_` held the off state of each half; build it in `apply()` from a copy of the start or target
values with `set_state(false)`.

To have your own transformer reused, override `can_reuse()` to return `true`, and only if `start()` resets every member
it keeps, including what `stop()` would clear: an interrupted transition is set up again without `stop()`. The override
does not compile without dimmable lights (`USE_LIGHT_BRIGHTNESS`) or before 2027.1.0, so guard it:

```cpp
#include "esphome/core/version.h"

#if defined(USE_LIGHT_BRIGHTNESS) && ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
  bool can_reuse() const override { return true; }
#endif
```

See [Transitions](/architecture/components/light/#transitions).

## Supporting Multiple ESPHome Versions

```cpp
#include "esphome/core/version.h"

#if ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
  // work out the end values from start_values_ and target_values_
#else
  // use end_values_ and changing_color_mode_
#endif
```

## Finding Code That Needs Updates

```bash
grep -rnE 'end_values_|intermediate_values_|changing_color_mode_' your_component/
```

`can_reuse()` and the default transformers are available in ESPHome 2027.1.0 and later
([esphome/esphome#24227](https://github.com/esphome/esphome/pull/24227)).

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)
