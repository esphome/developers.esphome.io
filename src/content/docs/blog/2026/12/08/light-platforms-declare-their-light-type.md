---
title: "Light Platforms Declare Their Light Type"
date: 2026-12-08
authors: bdraco
---

Every light platform now has to say what kind of light it is, with `light.light_schema(<class>, type_=light.LightType.<type>)`. Code generation uses the type to leave out light code the build cannot use. The first saving is for builds whose lights are all on/off only: about 1.1 KB of flash on ESP8266. More will follow.

A platform built on the bare `light.LIGHT_SCHEMA` keeps all of the light code and logs a warning in **ESPHome 2027.1.0 and later**. It becomes an error in **ESPHome 2027.7.0**.

<!-- excerpt -->

## Background

A light platform reports what it can do from the virtual `LightOutput::get_traits()`. The compiler cannot see through a virtual call, so every build links the code for every color mode: picking a color mode when a call does not name one, converting white and color temperature values, transitions. A garage door opener with one on/off light carries the code for an RGBWW bulb.

Code generation already knows the light type from the schema. It now uses it to choose what goes into the firmware.

## What's Changing

- The typed schemas (`light.light_schema()`, `BINARY_LIGHT_SCHEMA`, `BRIGHTNESS_ONLY_LIGHT_SCHEMA`, `RGB_LIGHT_SCHEMA`, `ADDRESSABLE_LIGHT_SCHEMA`) record the light type.
- When every light in a build is `BINARY`, the `USE_LIGHT_BRIGHTNESS` define is not set, and `LightCall` fixes the color mode at `ON_OFF` and drops the color mode guessing, the parameter transforms and the transition path. On an ESP8266 board with one on/off light, flash goes from 453,916 to 452,796 bytes.
- A light without a type (bare `light.LIGHT_SCHEMA`) sets the define, so it builds exactly as before, and logs:

```text
The 'my_light' light platform does not say what kind of light it is; build its schema with
light.light_schema(<class>, type_=light.LightType.<type>), see
https://developers.esphome.io/architecture/components/light/#configuration-schema. This will be an error in 2027.7.0
```

- `LightType.BINARY` now means the output reports only `ColorMode::ON_OFF`. A `BINARY` platform whose `get_traits()` reports brightness would lose dimming in a build where every light is `BINARY`.

This is the first optimization the light type makes possible. Later releases can use it to leave out more code that a build's lights cannot use.

### Changes

- [PR #24020](https://github.com/esphome/esphome/pull/24020): leave out the color mode and transition code when every light is on/off only

## Who This Affects

**External light platforms** whose `CONFIG_SCHEMA` extends `light.LIGHT_SCHEMA` directly:

```python
CONFIG_SCHEMA = light.LIGHT_SCHEMA.extend(
    {cv.GenerateID(CONF_OUTPUT_ID): cv.declare_id(MyLightOutput)}
)
```

**External light platforms typed `BINARY` whose output reports more than `ON_OFF`.**

Every light platform in ESPHome itself already declares a type, and its three `BINARY` platforms (`binary`, `status_led`, `hoermann_hcp`) report only `ON_OFF`. YAML configurations need no change.

## Migration Guide

Build the schema with `light.light_schema()` and the type that covers every color mode your `get_traits()` reports:

```python
from esphome.components import light

# Before
CONFIG_SCHEMA = light.LIGHT_SCHEMA.extend(
    {cv.GenerateID(CONF_OUTPUT_ID): cv.declare_id(MyLightOutput)}
)

# After
CONFIG_SCHEMA = light.light_schema(MyLightOutput, type_=light.LightType.BINARY)
```

| `get_traits()` reports | Type |
| --- | --- |
| `ON_OFF` only | `LightType.BINARY` |
| `BRIGHTNESS` (and `ON_OFF`) | `LightType.BRIGHTNESS_ONLY` |
| RGB, white, color temperature or cold/warm white modes | `LightType.RGB` |
| An `AddressableLight` | `LightType.ADDRESSABLE` |

`light_schema()` declares the output ID under `CONF_OUTPUT_ID` itself, so drop your own `cv.GenerateID(CONF_OUTPUT_ID)`. Add any other keys with `.extend(...)` as before.

## Supporting Multiple ESPHome Versions

`light.light_schema()` and `light.LightType` exist since ESPHome 2025.5.0, so the migrated schema works on every version since then without a version check.

## Timeline

- **ESPHome 2027.1.0 (January 2027):** builds whose lights are all `BINARY` leave out the color mode and transition code; a light platform without a type logs a warning
- **ESPHome 2027.7.0 (July 2027):** a light platform without a type is an error

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)

## Related Documentation

- [Light: Configuration schema](/architecture/components/light/#configuration-schema)
- [PR #24020: Leave out the color mode and transition code when every light is on/off only](https://github.com/esphome/esphome/pull/24020)
