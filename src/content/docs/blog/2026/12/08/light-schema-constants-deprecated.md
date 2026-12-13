---
title: "Light Schema Constants Deprecated"
date: 2026-12-08
authors: bdraco
---

Light platforms now build their schema with `light.light_schema(<class>, type_=light.LightType.<type>)` only. The
constants `light.LIGHT_SCHEMA`, `light.BINARY_LIGHT_SCHEMA`, `light.BRIGHTNESS_ONLY_LIGHT_SCHEMA`,
`light.RGB_LIGHT_SCHEMA` and `light.ADDRESSABLE_LIGHT_SCHEMA` log a warning in **ESPHome 2027.1.0** and will be removed
in **ESPHome 2027.7.0**.

The light type now decides what light code goes into the firmware. The first saving is for builds whose lights are all
on/off only: about 1.2 KB of flash on ESP8266. More will follow.

<!-- excerpt -->

## Background

In May 2025 the other entity platforms moved from their `*_SCHEMA` constants to `*_schema(...)` functions ([`*.*_SCHEMA`
deprecations](/blog/2025/05/14/schema-deprecations/)). Light got `light.light_schema()` and `light.LightType` at the
same time ([esphome#8763](https://github.com/esphome/esphome/pull/8763), released in 2025.5.0), but its constants were
never deprecated, and most light platforms kept using them. The bare `light.LIGHT_SCHEMA` does not even say what kind of
light a platform is.

That type matters. A light platform reports what it can do from the virtual `LightOutput::get_traits()`, and the
compiler cannot see through a virtual call, so every build links the code for every color mode: picking a color mode
when a call does not name one, converting white and color temperature values, transitions. A garage door opener with one
on/off light carries the code for an RGBWW bulb. Code generation knows the type from the schema, so it can decide
instead.

## What's Changing

- `light.light_schema()` records the light type. When every light in a build is `BINARY`, the `USE_LIGHT_BRIGHTNESS`
  define is not set, and `LightCall` fixes the color mode at `ON_OFF` and leaves out the color mode guessing, the
  parameter transforms and the transition path. On an ESP8266 board with one on/off light, flash goes from 453,916 to
  452,676 bytes.
- `LightType.BINARY` now means the output reports only `ColorMode::ON_OFF`. A `BINARY` platform whose `get_traits()`
  reports brightness would lose dimming in a build where every light is `BINARY`; its config dump then logs `Has
  brightness but is LightType.BINARY`.
- The schema constants still work for now, and a platform on the untyped `light.LIGHT_SCHEMA` keeps all of the light
  code, but each logs a warning that names the constant and, for the typed constants, the `LightType` to pass. For
  `light.LIGHT_SCHEMA`:

```text
Using `light.LIGHT_SCHEMA` is deprecated and will be removed in ESPHome 2027.7.0. Please use
`light.light_schema(<class>, type_=light.LightType.<type>)` instead, see
https://developers.esphome.io/architecture/components/light/#configuration-schema. If you are seeing this,
report an issue to the external_component author and ask them to update it.
```

This is the first optimization the light type makes possible. Later releases can use it to leave out more code that a
build's lights cannot use.

### Changes

- [PR #24020](https://github.com/esphome/esphome/pull/24020): leave out the color mode and transition code when every
  light is on/off only, and deprecate the light schema constants
- [PR #24021](https://github.com/esphome/esphome/pull/24021): build every light platform in ESPHome with
  `light.light_schema()`

## Who This Affects

**External light platforms** whose `CONFIG_SCHEMA` uses any of the five constants, for example:

```python
CONFIG_SCHEMA = light.RGB_LIGHT_SCHEMA.extend(
    {cv.GenerateID(CONF_OUTPUT_ID): cv.declare_id(MyLightOutput)}
)
```

**External light platforms typed `BINARY` whose output reports more than `ON_OFF`.**

**Users** of such external components see the warning in their install logs. Please ask the component's maintainer to
update it. YAML configurations need no change.

## Migration Guide

Build the schema with `light.light_schema()` and the type that covers every color mode your `get_traits()` reports. It
declares the output ID under `CONF_OUTPUT_ID` itself, so drop your own `cv.GenerateID(CONF_OUTPUT_ID)` and add any other
keys with `.extend(...)` as before:

```python
from esphome.components import light

# Before
CONFIG_SCHEMA = light.RGB_LIGHT_SCHEMA.extend(
    {
        cv.GenerateID(CONF_OUTPUT_ID): cv.declare_id(MyLightOutput),
        cv.Required(CONF_RED): cv.use_id(output.FloatOutput),
    }
)

# After
CONFIG_SCHEMA = light.light_schema(MyLightOutput, type_=light.LightType.RGB).extend(
    {
        cv.Required(CONF_RED): cv.use_id(output.FloatOutput),
    }
)
```

| Old constant, or `get_traits()` reports | Type |
| --- | --- |
| `BINARY_LIGHT_SCHEMA`, or `ON_OFF` only | `LightType.BINARY` |
| `BRIGHTNESS_ONLY_LIGHT_SCHEMA`, or `BRIGHTNESS` (and `ON_OFF`) | `LightType.BRIGHTNESS_ONLY` |
| `RGB_LIGHT_SCHEMA`, or RGB, white, color temperature or cold/warm white modes | `LightType.RGB` |
| `ADDRESSABLE_LIGHT_SCHEMA`, or an `AddressableLight` | `LightType.ADDRESSABLE` |

A platform moving from the bare `light.LIGHT_SCHEMA` also gains `effects:`, which every typed schema accepts. If every
write of your light is a command to another device, so that each effect step would be one, keep rejecting the key:

```python
CONFIG_SCHEMA = light.light_schema(MyLightOutput, type_=light.LightType.BINARY).extend(
    {
        cv.Optional(CONF_EFFECTS): cv.invalid("This light does not support effects"),
    }
)
```

## Supporting Multiple ESPHome Versions

`light.light_schema()` and `light.LightType` exist since ESPHome 2025.5.0, so the migrated schema works on every version
since then without a version check.

## Timeline

- **ESPHome 2027.1.0 (January 2027):** builds whose lights are all `BINARY` leave out the color mode and transition
  code; the light schema constants log a deprecation warning
- **ESPHome 2027.7.0 (July 2027):** the light schema constants are removed

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)

## Related Documentation

- [Light: Configuration schema](/architecture/components/light/#configuration-schema)
- [`*.*_SCHEMA` deprecations (May 2025)](/blog/2025/05/14/schema-deprecations/)
- [PR #24020: Leave out the color mode and transition code when every light is on/off
  only](https://github.com/esphome/esphome/pull/24020)
- [PR #24021: Build every light platform's schema with `light_schema()`](https://github.com/esphome/esphome/pull/24021)
