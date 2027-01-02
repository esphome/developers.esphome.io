---
title: "Light"
---

The `light` component is one of ESPHome's core [entity](/architecture/components/index) types. A light represents a
device that can be turned on/off and, depending on the hardware, may also support brightness, color temperature, RGB
color or addressable effects.

`light` works differently from the other entity types. For a [sensor](/architecture/components/sensor) or a
[switch](/architecture/components/switch), your platform class *is* the entity. For a light, the entity itself is
`light::LightState` - a class provided entirely by ESPHome core, which handles transitions, flashes, effects and
publishing to the front-end. Your platform instead implements `light::LightOutput`, a small interface that only knows
how to report what the hardware supports and how to write a given color/brightness to it. `LightState` owns your
`LightOutput` and drives it.

We have an [example, minimal light component](https://github.com/esphome/starter-components/tree/main/components/empty_light)
which is a good starting point.

## Python

A light platform lives in a `light.py` file (or a `light/__init__.py` package) inside your component's directory. This
file name tells ESPHome that the component provides a `light` platform, allowing the user to configure it under the
`light:` block:

```yaml
light:
  - platform: my_component
    name: "My Light"
```

The typical imports and class declaration look like this:

```python
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import light

my_light_ns = cg.esphome_ns.namespace("my_light")
MyLightOutput = my_light_ns.class_("MyLightOutput", light.LightOutput)
```

Note that `MyLightOutput` inherits only from `light.LightOutput` - not from a component base. `LightState` (the
entity) is registered as the `Component` on your behalf; your output only needs `cg.Component` in addition if it has
its own initialization to perform (see [Optional `Component` behaviour](#optional-component-behaviour) below).

### Configuration schema

Use the `light.light_schema()` helper, passing your output class and the kind of light you're implementing via
`type_=`:

```python
from esphome.components.light import LightType

CONFIG_SCHEMA = light.light_schema(MyLightOutput, type_=LightType.RGB)
```

`LightType` is an enum with four members - `BINARY`, `BRIGHTNESS_ONLY`, `RGB` and `ADDRESSABLE` - and decides which
options are available (for example `gamma_correct` and `default_transition_length` only apply from `BRIGHTNESS_ONLY`
upwards, and `color_correct` / `power_supply` only apply to `ADDRESSABLE`) and which class of effects
(`BINARY_EFFECTS`, `MONOCHROMATIC_EFFECTS`, `RGB_EFFECTS`, `ADDRESSABLE_EFFECTS`) are valid under `effects:`.

The type also tells code generation what the light can do, which the C++ compiler cannot see through the virtual
`get_traits()`. Pick the type that covers every color mode `get_traits()` can report: `BINARY` only for an output that
reports nothing but `ColorMode::ON_OFF`. When every light in a build is `BINARY`, the color mode and transition code of
`LightCall` is left out of the firmware (ESPHome 2027.1.0 and later, esphome/esphome#24020), so a `BINARY` output that
reports brightness would lose dimming.

Unlike `sensor.sensor_schema()` or `switch.switch_schema()`, the generated ID is declared under `CONF_OUTPUT_ID`, not
`CONF_ID` - the `id:` the user sets on a light refers to the `LightState`, whose ID is already declared by the base
schema. Your own output object gets its own, separate generated ID:

```python
CONFIG_SCHEMA = light.light_schema(MyLightOutput, type_=LightType.RGB).extend(
    {
        cv.Required(CONF_RED): cv.use_id(output.FloatOutput),
        cv.Required(CONF_GREEN): cv.use_id(output.FloatOutput),
        cv.Required(CONF_BLUE): cv.use_id(output.FloatOutput),
    }
)
```

`light.light_schema()` is the only supported form. The schema constants (`light.LIGHT_SCHEMA`,
`light.BINARY_LIGHT_SCHEMA`, `light.BRIGHTNESS_ONLY_LIGHT_SCHEMA`, `light.RGB_LIGHT_SCHEMA` and
`light.ADDRESSABLE_LIGHT_SCHEMA`) are deprecated in ESPHome 2027.1.0, log a warning, and will be removed in 2027.7.0.
See [Light Schema Constants Deprecated](/blog/2026/12/08/light-schema-constants-deprecated/).

The typed schemas accept `effects:`. If every write of your light is a command to another device, so that each effect
step would be one, reject the key as the `homeassistant` light does:

```python
CONFIG_SCHEMA = light.light_schema(MyLightOutput, type_=LightType.BINARY).extend(
    {
        cv.Optional(CONF_EFFECTS): cv.invalid("This light does not support effects"),
    }
)
```

### Code generation

In `to_code`, use the `light.new_light()` helper. It creates your output `Pvariable`, then internally creates and
registers the `LightState` that wraps it:

```python
async def to_code(config):
    var = await light.new_light(config)
    await cg.add_variable(var.set_red, config[CONF_RED])
    ...
```

If your output class also inherits `cg.Component` (see below), construct it yourself with `cg.new_Pvariable()`,
register it as a component, and call `await light.register_light(var, config)` instead of `new_light()`:

```python
async def to_code(config):
    var = cg.new_Pvariable(config[CONF_OUTPUT_ID])
    await cg.register_component(var, config)
    await light.register_light(var, config)
```

## C++

The C++ class implements `light::LightOutput`:

```cpp
#include "esphome/components/light/light_output.h"
#include "esphome/components/output/float_output.h"

namespace esphome::my_light {

class MyLightOutput : public light::LightOutput {
 public:
  void set_red(output::FloatOutput *red) { this->red_ = red; }
  void set_green(output::FloatOutput *green) { this->green_ = green; }
  void set_blue(output::FloatOutput *blue) { this->blue_ = blue; }

  light::LightTraits get_traits() override {
    auto traits = light::LightTraits();
    traits.set_supported_color_modes({light::ColorMode::RGB});
    return traits;
  }

  void write_state(light::LightState *state) override {
    float red, green, blue;
    state->current_values_as_rgb(&red, &green, &blue);
    this->red_->set_level(red);
    this->green_->set_level(green);
    this->blue_->set_level(blue);
  }

 protected:
  output::FloatOutput *red_;
  output::FloatOutput *green_;
  output::FloatOutput *blue_;
};

}  // namespace esphome::my_light
```

### Declaring supported color modes

`get_traits()` tells `LightState` what your hardware can do. Call `set_supported_color_modes()` with one or more
`ColorMode` values:

- `ON_OFF`: on/off only, no dimming.
- `BRIGHTNESS`: dimmable, single channel.
- `WHITE`: a separate white channel (used together with another color mode, e.g. `RGB_WHITE`).
- `COLOR_TEMPERATURE`: dimmable white with adjustable color temperature (also set `set_min_mireds()` /
  `set_max_mireds()`).
- `COLD_WARM_WHITE`: independently dimmable cold/warm white channels.
- `RGB`: red/green/blue with a shared brightness.
- `RGB_WHITE`, `RGB_COLOR_TEMPERATURE`, `RGB_COLD_WARM_WHITE`: RGB combined with a white channel.

Each `ColorMode` is really a bitmask of `ColorCapability` flags (`ON_OFF`, `BRIGHTNESS`, `WHITE`,
`COLOR_TEMPERATURE`, `COLD_WARM_WHITE`, `RGB`); if a light supports switching between several distinct modes (for
example plain RGB *and* a separate color-temperature white channel), pass more than one `ColorMode` to
`set_supported_color_modes()`.

### Writing state to hardware

The one method you *must* implement is `write_state(LightState *state)`. It is called from `loop()` by the light core
every time the *current* (post-transition) values have changed, and you should push them to hardware immediately.
Unlike a switch or fan, you never call `publish_state()` yourself - `LightState` owns the state and publishing.

Read the values you need through `state->current_values_as_*()`, not the raw `state->current_values` fields directly:
these accessors apply gamma correction and convert the internal, mode-specific representation into the shape your
hardware expects:

- `current_values_as_binary(bool *binary)`
- `current_values_as_brightness(float *brightness)`
- `current_values_as_rgb(float *red, float *green, float *blue)`
- `current_values_as_rgbw(float *red, float *green, float *blue, float *white)`
- `current_values_as_rgbww(float *red, float *green, float *blue, float *cold_white, float *warm_white)`
- `current_values_as_rgbct(float *red, float *green, float *blue, float *color_temperature, float *white_brightness)`
- `current_values_as_cwww(float *cold_white, float *warm_white)`
- `current_values_as_ct(float *color_temperature, float *white_brightness)`

Pick the accessor matching the `ColorMode`(s) you declared, regardless of what the user's automations set - a light in
`COLOR_TEMPERATURE` mode should call `current_values_as_ct()`, and so on.

### Optional `Component` behaviour

If your output needs its own hardware initialization (for example a status LED on a raw GPIO pin), you can also
inherit `Component` and implement `setup()`/`dump_config()` as usual - just remember to `cg.register_component()` it
in Python in addition to `light.register_light()`, as shown above. If your output has no independent setup to do (most
simple color outputs don't - the wrapped `output::FloatOutput`/`output::BinaryOutput` instances handle their own
setup), skip `Component` entirely, as in the example above.

Two further optional overrides exist for advanced cases:

- `setup_state(LightState *state)`: called once when the `LightState` is set up; use it if you need a pointer back to
  the state (for example to register a `LightRemoteValuesListener`).
- `update_state(LightState *state)`: called every time the current values change, *before* `write_state()`. Every call
  to `write_state()` is preceded by at least one call to `update_state()`, but `update_state()` can also fire on its
  own without a following `write_state()` - useful for cheap bookkeeping that should track every change, separate from
  the (potentially more expensive) actual hardware write.

### Addressable LED strips

A strip driver derives from `light::AddressableLight`.  It typically describes the order of the strip's RGB(W)
channels with a `light::ChannelColors` from `esphome/components/light/channel_colors.h` which is set from the
`channel_colors` option and stored as a member of the driver's color accessor.

The channel colors object provides a helper for implementing the `get_traits()` method.  `traits()` returns a
`LightTraits` that supports `ColorMode::RGB`, or `ColorMode::RGB_WHITE` and `ColorMode::WHITE` when the order has a
white channel.

```cpp
light::LightTraits get_traits() override { return this->internal_accessor_.channel_colors.traits(); }
```

When an `AddressableLight` component is constructed, its `accessor_` field initially points to the singleton
`NullColorAccessor` that simply returns zero on every access until the component sets up the real accessor.
Thus the component is shielded from potential issues if the user attempts to get/set LEDs before the component has
been setup or in case setup failed and the buffers were not allocated.

Once the `AddressableLight` component is ready to provide access to its LED data, it reassigns `accessor_` to point
to the appropriate accessor instance which can be one of the following types:

- `BufferColorAccessor` is the base class for accessors that operate on a linear buffer whose layout is defined
  by a `ChannelColors` object.
- `CorrectedBufferColorAccessor` applies color correction and uncorrection during each access to the color data.
  This is the most commonly used implementation as of the time of this writing.
- `RawBufferColorAccessor` gets/sets raw color data without color correction and uncorrection.  It is useful for
  addressable light components that perform color correction elsewhere in the pipeline and for unit tests.
- Some other subclass of `ESPColorAccessor` that implements another strategy.  For example, `PartitionLightOutput`
  has a color accessor that resolves the provided index to an LED within a segment of some other addressable
  light component.

Refer to [this blog post](/blog/2026/11/18/addressable-light-now-backed-by-a-color-accessor/) for
more information about color accessors.

A driver that keeps its colors in a buffer can derive from `light::BufferedAddressableLight` instead. It holds the LED
count in `num_leds_` and a `CorrectedBufferColorAccessor` in `internal_accessor_`, and provides `size()`,
`get_traits()` (from the channel colors) and `clear_effect_data()`, so the driver does not write them again.

The LED count and channel order never change, so the driver hands them to the protected `(ChannelColors, num_leds)`
constructor. Code generation passes the LED count, and the channel order when the driver lets the user choose it
(`esp32_rmt_led_strip`, `rp2040_pio_led_strip`); a driver with a fixed order, like `spi_led_strip`, writes its
`ChannelColors` in the constructor itself. A driver that sets `num_leds_` itself before
`setup()`, like `fastled`, uses the protected default constructor instead (RGB order `{0, 1, 2}`).

The driver points the accessor at its buffer, then sets `accessor_` once the buffer is ready. `get_buffer_size_()`
returns the size of the color data without the effect data. From `spi_led_strip` (esphome/esphome#23912):

```cpp
class SpiLedStrip final : public light::BufferedAddressableLight, public spi::SPIDevice<...> {
  ...
};

SpiLedStrip::SpiLedStrip(uint16_t num_leds)
    : BufferedAddressableLight({2, 1, 0, light::ChannelColors::RESERVED_WHITE}, num_leds) {}

void SpiLedStrip::set_buffer(uint8_t *buffer) {
  if (buffer == nullptr)
    return;
  this->internal_accessor_.color_data = buffer + COLOR_DATA_OFFSET;
  this->internal_accessor_.effect_data = buffer + frame_size(this->num_leds_);
}

void SpiLedStrip::setup() {
  if (!this->setup_check(this->internal_accessor_.color_data != nullptr, LOG_STR(ESP_LOG_MSG_ALLOC_FAIL)))
    return;
  ...
  this->accessor_ = &this->internal_accessor_;
}
```

`BufferedAddressableLight` is available in ESPHome 2027.1.0 and later (esphome/esphome#23910).

A driver with a maximum refresh rate calls `throttle_show_()`, a protected helper on `AddressableLight`, at the start of
`write_state()`. It returns true, with the frame queued for the next loop, until the interval has passed. An interval
of 0 never holds a frame back, and the check stays correct when `micros()` wraps:

```cpp
// max_refresh_rate_ is a uint32_t in µs, 0 for no limit
void MyStripLightOutput::write_state(light::LightState *state) {
  uint32_t now = micros();
  if (this->throttle_show_(now, this->last_refresh_, this->max_refresh_rate_))
    return;
  this->last_refresh_ = now;
  ...
}
```

These helpers are available in ESPHome 2026.11.0 and later (esphome/esphome#21445).

### Useful members

- `ColorMode` / `ColorCapability`: the color-mode and capability enums described above.
- `LightTraits::set_min_mireds()` / `set_max_mireds()`: the color-temperature range, required when supporting
  `COLOR_TEMPERATURE`.
- `create_default_transition()`: override to provide a custom `LightTransformer` for transitions; the default uses a
  smooth (gamma-aware) transition. See [Transitions](#transitions).
- `state->get_effect_name()`: the name of the currently active effect, or `"None"`.

### Transitions

A transition is run by a `LightTransformer`. `LightState` asks the output for one with `create_default_transition()`,
calls `setup(start, target, length)` on it, which stores the values and calls `start()`, and then calls `apply()` on
every loop until `is_finished()` returns true, and finally `stop()`. `LightOutput` returns a
`DefaultLightTransitionTransformer` and `AddressableLight` returns a `DefaultAddressableLightTransformer`.

```cpp
class MyTransition : public light::LightTransformer {
 public:
  optional<light::LightColorValues> apply() override {
    float p = smoothed_progress(this->get_progress_());
    return light::LightColorValues::lerp(this->start_values_, this->target_values_, p);
  }
};

std::unique_ptr<light::LightTransformer> MyLightOutput::create_default_transition() {
  return make_unique<MyTransition>();
}
```

#### Reusing the transformer

`LightTransformer::can_reuse()` says whether `LightState` may keep the transformer after a transition and set it up
again for the next one, instead of freeing it and calling `create_default_transition()` each time. It returns `false`
in the base class. Of the transformers ESPHome ships, only the two defaults, `DefaultLightTransitionTransformer` and
`DefaultAddressableLightTransformer`, return `true`; both are `final`. `LightTransitionTransformer`,
`AddressableLightTransformer` and their subclasses return `false` by default, so they are freed after each transition,
as before. A subclass can override `can_reuse()` to return `true`, as described below.

A reused transformer stays allocated between transitions: about 100 bytes per dimmable light on 32-bit chips (120 for
an addressable light), after its first transition. A flash replaces it with a `LightFlashTransformer`, and the next
transition creates a new one. Builds with only on/off lights (no `USE_LIGHT_BRIGHTNESS`) do not have `can_reuse()` at
all.

Return `true` from `can_reuse()` only when `start()` resets every member the transformer keeps, so a transition never
sees state left from the one before it. That includes state that `stop()` would clear: a transition that a new one
interrupts, or that a change without a transition ends, is set up again without `stop()` being called. The override
needs the `USE_LIGHT_BRIGHTNESS` guard, and in an external component that also builds against ESPHome versions before
2027.1.0, a version check too, since `can_reuse()` does not exist there:

```cpp
#include "esphome/core/version.h"

#if defined(USE_LIGHT_BRIGHTNESS) && ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
  bool can_reuse() const override { return true; }
#endif
```

#### Values in a `LightTransitionTransformer` subclass

`LightTransitionTransformer` no longer has the protected members `end_values_`, `intermediate_values_` and
`changing_color_mode_`. It keeps only `start_values_` and `target_values_`, and its `apply()` works out the values for
turning off and for a color mode change (fade off to the halfway point, then fade on in the new mode) on each call. A
subclass that used the removed members does the same:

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

`can_reuse()` and the default transformers are available in ESPHome 2027.1.0 and later (esphome/esphome#24227).

### Mirroring a light that lives elsewhere

Some outputs do not drive hardware but stand in for a light that is controlled somewhere else, for example the
`homeassistant` light platform, which follows a Home Assistant light entity and sends every local change back as an
action. Such an output learns the light's state from outside, and that state must not go through a `LightCall`: a
call validates against the traits, may start a transition, and ends in a `write_state()` the output would then send
back to where the state came from.

`LightState::set_external_state()` takes the reported values over directly:

```cpp
LightColorValues values = this->state_->remote_values;  // attributes not reported keep what the light has
values.set_state(true);
values.set_brightness(reported_brightness / 255.0f);
if (!this->state_->set_external_state(values)) {
  // A local change still waits to be written, or a transition or flash runs: that change is
  // newer than the report, and a fresh report follows once it has reached the other side
  return;
}
```

The values become the light's current and target values at once and are published to the API and the other
listeners, including the `on_turn_on` and `on_turn_off` triggers; nothing is written to the output and nothing is
saved. Nothing is published when the values did not change, unless an effect was running: that is published so
clients drop the effect name.

The call returns `false` and changes nothing while a local change still waits for the next `write_state()` or while a
transition or flash runs. The output decides what to do then: drop the report when the other side will report again
after the local change reaches it, or try again from its next `write_state()`. A running effect does not end by itself,
so the call stops it and takes the report over.

Since reported state never reaches `write_state()`, every write the output sees is a local change, except the very
first one, which carries the initial state the light core sets up at boot.

### Why the light published

A component that mirrors a light somewhere else (a Zigbee or Matter endpoint, for example) listens with
`add_remote_values_callback()` and sends the new values out. With `transition_state_publish_interval` set, the light
also publishes while a transition runs, and such a listener must tell the light's own progress from a new command.
Call `light.enable_publish_reason()` from `to_code` and read `LightState::get_publish_reason()` in the listener:

```python
from esphome.components import light


async def to_code(config):
    light.enable_publish_reason()
```

```cpp
state->add_remote_values_callback([this, state]() {
  if (state->get_publish_reason() == light::LightPublishReason::LIGHT_PUBLISH_REASON_CALL) {
    this->send_command_(state->remote_values);  // a new command or a state mirrored from elsewhere
  } else {
    this->report_progress_(state->current_values);
  }
});
```

| Reason | Published for |
| --- | --- |
| `LIGHT_PUBLISH_REASON_CALL` | A call, even one that changes nothing, or a `set_external_state()` that changes something or stops an effect |
| `LIGHT_PUBLISH_REASON_TRANSITION_STEP` | A step of a transition that publishes on an interval |
| `LIGHT_PUBLISH_REASON_TRANSITION_END` | The end of a transition that published on an interval |
| `LIGHT_PUBLISH_REASON_FLASH_END` | The end of any flash, or a flash that is stopped; it restores the earlier values |

The reason is only valid inside a remote values listener. A call a listener makes from there publishes with its own
reason, and the listeners after it see the outer reason again. A brightness move that ends at 0% turns the light off
with a call, so it ends with `LIGHT_PUBLISH_REASON_CALL`, not `LIGHT_PUBLISH_REASON_TRANSITION_END`. Without the
define (`USE_LIGHT_PUBLISH_REASON`, set by `light.enable_publish_reason()`), `get_publish_reason()` does not exist and
the light stores nothing for it.

A platform that needs to know which typed light schema a config was built with, such as one that picks a device type
from it, calls `light.light_type(config)`. It returns the `LightType` the schema recorded, or `None` for a config
built on the bare `light.LIGHT_SCHEMA`.

`enable_publish_reason()`, `get_publish_reason()` and the public `light_type()` are available in ESPHome 2027.1.0
and later (esphome/esphome#25220).

## Exposing multiple lights from one component

Hardware sometimes drives more than one light from a single controller - an LED driver hub might expose a plain
dimmable white channel on one header and a full RGB channel on another. Since the *entity* is always the core-owned
`light::LightState`, exposing a light means registering a `LightOutput` and letting `light.new_light()` wrap it in
its own `LightState`. There are still two established ways to let the user configure which outputs exist, and both
are valid - which one fits depends on how the hardware itself is shaped.

### A hub plus a `type` on the platform

If your component has a top-level hub, let the user add *one `light:` entry per channel*, distinguished by a `type`
key, using `cv.typed_schema()` with `key=CONF_TYPE`. Each type maps to that channel's real
`light.light_schema(class_, type_=LightType.X)` call:

```yaml
my_light_hub:
  id: the_hub
light:
  - platform: my_light_hub
    type: white
    name: "Hallway Light"
  - platform: my_light_hub
    type: rgb
    name: "Accent Light"
```

```python
_HUB_ID_SCHEMA = cv.Schema({cv.GenerateID(CONF_MY_HUB_ID): cv.use_id(MyHub)})
CONFIG_SCHEMA = cv.typed_schema(
    {
        "white": light.light_schema(MyHubWhiteLightOutput, type_=LightType.BRIGHTNESS_ONLY).extend(_HUB_ID_SCHEMA),
        "rgb": light.light_schema(MyHubRgbLightOutput, type_=LightType.RGB).extend(_HUB_ID_SCHEMA),
    },
    key=CONF_TYPE,
)

async def to_code(config):
    var = await light.new_light(config)
    await cg.register_parented(var, config[CONF_MY_HUB_ID])
```

The generated ID for each type lives under `CONF_OUTPUT_ID`, not `CONF_ID`, and `new_light()` already registers the
`LightState` as a component, so `to_code` needs no separate `cg.register_component()` call. Each `type` gets its own
schema, so the white channel and the RGB channel can declare both a different output class and a different
`LightType`. See [Exposing multiple sensors from one component](/architecture/components/sensor#exposing-multiple-sensors-from-one-component)
for a fully worked example.

### Sub-configs on a single platform entry

Some components instead nest their channels as optional sub-keys under one platform entry, the way
[`dht`](https://github.com/esphome/esphome/tree/dev/esphome/components/dht) nests `temperature:` and `humidity:`
under one `sensor:` entry. This is a heavier lift for `light`: unlike `sensor.sensor_schema()`,
`light.light_schema()` has no default for `class_` or `type_`, so every sub-config needs its own output class and
explicit `LightType`, and `to_code` calls `light.new_light()` per configured channel:

```python
if channel_0_config := config.get(CONF_CHANNEL_0):
    output = await light.new_light(channel_0_config)
    cg.add(var.set_channel_0_light_output(output))
```

There is no `SUB_LIGHT` macro (only `binary_sensor`, `button`, `number`, `select`, `sensor`, `switch`, `text_sensor`
have one), so declare the pointer member and setter by hand, and null-check before use:

```cpp
class MyHubComponent : public Component {
 public:
  void set_channel_0_light_output(light::LightOutput *output) { this->channel_0_light_output_ = output; }
 protected:
  light::LightOutput *channel_0_light_output_{nullptr};
};
```

### Choosing between them

Neither pattern is deprecated; they express different relationships between a driver and the outputs it exposes, so
let the hardware decide:

- **Sub-configs** fit a small, fixed set of channels from a single LED driver board - one physical device maps to
  one YAML block, which is easier to read.
- **A hub plus `type`** fits when a hub component already exists to describe the connection, and the set of channels
  is large or open-ended, or different channels need different color modes (`LightType`) or output classes.

If both descriptions fit equally well, follow whichever pattern the surrounding component already uses. In a new
component with no hub, sub-configs are usually the smaller change.

For everything else, the component implements the usual set of methods
[as described here](/architecture/components/index#common-methods).
