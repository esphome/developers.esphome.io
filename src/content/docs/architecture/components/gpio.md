---
title: "Interfacing via GPIO"
---

We have an [example, minimal component which uses a single GPIO pin](https://github.com/esphome/starter-components/tree/main/components/empty_gpio_component).

Let's take a closer look at this example.

## Python

In addition to the usual requisite imports, we have:

```python
from esphome import pins
```

This allows us to use some functions we'll need for validation and code generation later on.

```python
empty_gpio_component_ns = cg.esphome_ns.namespace("empty_gpio_component")
EmptyGPIOComponent = empty_gpio_component_ns.class_("EmptyGPIOComponent", cg.Component)
```

This is some boilerplate code which allows ESPHome code generation to understand the namespace and class names that the
component will use.

```python
CONFIG_SCHEMA = ...
```

This defines the configuration schema for the component as discussed in [Configuration validation](/architecture/components/index#configuration-validation).
In particular, note that the schema includes `cv.Required(CONF_PIN): pins.gpio_output_pin_schema,`. Of note:

- This specifically requires an **output** GPIO pin schema.
- While a [complete pin schema](https://esphome.io/guides/configuration-types#pin-schema) is permitted, it is often
  shortened to `pin: GPIOXX`.
- This arrangement will allow *any* GPIO pin to be used -- including a GPIO pin which might be connected via an I/O
  expander! If you specifically require a pin that is "internal" to the microcontroller, you can use
  `internal_gpio_output_pin_schema`.
- If you require an *input* pin, simply swap `output` for `input` in `gpio_output_pin_schema`.

Finally, in the `to_code` function, we have:

```python
await cg.add_pin(var.set_output_pin, config[CONF_PIN])
```

This builds the pin as specified in the YAML configuration with `cg.gpio_pin_expression()` and passes it to the
setter. For an optional pin, pass `config.get(CONF_PIN)`; nothing is generated when it is not set.

## C++

The C++ class for this example component is quite simple.

```c
class EmptyGPIOComponent : public Component { ... };
```

As mentioned in the [codebase standards](/contributing/code/#c), all components/platforms must inherit from either `Component` or
`PollingComponent`; our example here is no different.

The `void set_output_pin(GPIOPin *pin)` method is implemented to allow setting the pin that the component should use.

Finally, the component implements the usual set of methods [as described here](/architecture/components/index#common-methods). This is all
that's required for our minimal GPIO component!

### Setting up an output pin

An output pin is set up and then driven to its idle level before the driver uses it. `setup_output_pin()` from
`esphome/core/gpio_pin.h` does both in one call. The second argument is the level to drive, written with
`digital_write()`, so the pin's `inverted:` option applies to it:

```cpp
void TLC5947::setup() {
  setup_output_pin(this->data_pin_, true);
  setup_output_pin(this->clock_pin_, true);
  setup_output_pin(this->lat_pin_, true);
  setup_output_pin(this->outenable_pin_, false);  // optional
}
```

It does nothing when the pin is null, so an optional pin needs no check. It is available in ESPHome 2026.12.0 and
later (esphome/esphome#23016).

### Pulsing a reset pin

Many chips have an active-low reset pin that is pulsed once before they are configured. `pulse_reset()` from
`esphome/core/gpio_pin.h` sets up the pin and drives it high, low, then high again. Name the times in milliseconds
with designated initializers; any time left out is 0:

```cpp
void SSD1306::init_reset_() { pulse_reset(this->reset_pin_, {.high_before_ms = 1, .low_ms = 10}); }
```

- `high_before_ms`: drive the pin high this long first. When it is 0 the pulse starts low.
- `low_ms`: hold the pin low, so the chip is in reset, this long.
- `high_after_ms`: drive the pin high again and wait this long for the chip to start.

The call blocks for the whole sequence, and does nothing when the pin is null, so an optional reset pin needs no
check. The waits use `delay()`, so for pulses shorter than one RTOS tick use
[`pulse_pin()`](#pulsing-a-clock-latch-or-strobe-pin).
It is available in ESPHome 2026.11.0 and later (esphome/esphome#21470).

### Pulsing a clock, latch or strobe pin

`pulse_pin()` from `esphome/core/gpio_pin.h` drives a pin to a level for a number of microseconds, then to the
opposite level. Use it for bit-banged clocks, latches and short reset pulses in place of a write, delay, write
sequence:

```cpp
void BP5758D::write_bit_(bool value) {
  this->data_pin_->digital_write(value);
  delayMicroseconds(BP5758D_DELAY);
  pulse_pin(this->clock_pin_, true, BP5758D_DELAY);
  delayMicroseconds(BP5758D_DELAY);
}
```

Pass `false` for an active-low pulse, such as `pulse_pin(this->load_pin_, false, 10)`. Leave out the width to write
the two levels back to back. The call blocks for the pulse. Unlike `pulse_reset()`, it does not set up the pin or
check it for null, so set the pin up in `setup()` and pass only a configured pin.
It is available in ESPHome 2026.12.0 and later (esphome/esphome#23032).

### Waking the loop from a pin interrupt

Many chips raise an interrupt line when they have data or an event, and the driver only needs its `loop()` to run
so it can read the chip over the bus. `setup_wake_interrupt()` from `esphome/core/gpio.h` sets up the pin and
attaches an interrupt that calls `enable_loop_soon_any_context()` on the component, so the component needs no
handler of its own:

```cpp
void DS3231Component::setup() {
  // ...
  // INT/SQW is open drain and active low: a falling edge means an enabled alarm matched.
  setup_wake_interrupt(this->interrupt_pin_, this, gpio::INTERRUPT_FALLING_EDGE);
}
```

The pin is a `GPIOPin *`, so the config can take a pin from an I/O expander too. It returns `true` when the
interrupt is attached, and `false` when the pin is null or comes from an expander, which cannot raise an interrupt
and has to be polled:

```cpp
if (setup_wake_interrupt(this->drdy_pin_, this, gpio::INTERRUPT_RISING_EDGE)) {
  this->drdy_use_isr_ = true;
  this->stop_poller();
}
```

When the pin is already set up, or the interrupt is attached later or attached again, call
`attach_wake_interrupt()` with an `InternalGPIOPin *` that is not null:

```cpp
attach_wake_interrupt(this->gdo0_pin_, this, gpio::INTERRUPT_RISING_EDGE);
```

Every caller shares one interrupt handler, so the firmware holds one copy in IRAM instead of one per component.
Write your own handler only when it must do more than wake the loop, such as record a timestamp; see
[Waking from ISR](/architecture/components/advanced/#waking-from-isr). Both are available in ESPHome 2026.12.0 and
later (esphome/esphome#23625).

## Providing pins from a GPIO expander

A component for an I/O expander chip offers its pins to other components through a pin schema, so a user can write
`pin: {xl9535: my_expander, number: 3}` wherever a GPIO pin is accepted. ESPHome has shared pieces for both halves of
this; the examples below use `xl9535`.

### Python

Build the pin schema with `pins.gpio_base_schema()` and add the key that names the expander. Pass the modes the chip
supports, and a mode validator. `pins.gpio_validate_input_xor_output` accepts a pin that is either an input or an
output, never both or neither; `pins.gpio_validate_input_xor_output_pullup` also allows `pullup` on inputs only.
Then create the pin with `pins.new_parented_pin()`:

```python
from esphome import pins
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.const import CONF_INPUT, CONF_OUTPUT
from esphome.cpp_generator import MockObj
from esphome.types import ConfigType

# xl9535_ns, XL9535Component, CONF_XL9535 and validate_pin are defined by the component

AUTO_LOAD = ["gpio_expander"]

XL9535GPIOPin = xl9535_ns.class_("XL9535GPIOPin", cg.GPIOPin)

XL9535_PIN_SCHEMA = pins.gpio_base_schema(
    XL9535GPIOPin,
    cv.All(cv.int_range(min=0, max=17), validate_pin),
    modes=[CONF_INPUT, CONF_OUTPUT],
    mode_validator=pins.gpio_validate_input_xor_output,
).extend(
    {
        cv.Required(CONF_XL9535): pins.use_id_or_address(XL9535Component),
    }
)


@pins.PIN_SCHEMA_REGISTRY.register(CONF_XL9535, XL9535_PIN_SCHEMA)
async def xl9535_pin_to_code(config: ConfigType) -> MockObj:
    return await pins.new_parented_pin(config, CONF_XL9535)
```

`new_parented_pin(config, parent_key)` creates the pin, sets the expander named by `config[parent_key]` as its parent,
and sets the pin number, `inverted` and the mode flags. It needs the `inverted` key, so keep `gpio_base_schema()`'s
default of `invertible=True`. Any further arguments go to the pin's constructor, for example `cg.TemplateArguments(...)`
for a pin class that is a template.

### C++

The expander component provides `pin_mode(uint8_t pin, gpio::Flags flags)`, `digital_read(uint8_t pin)` and
`digital_write(uint8_t pin, bool value)`. The pin class is then `gpio_expander::ExpanderGPIOPin`, with no code of its
own apart from its summary text:

```cpp
// xl9535.h
#include "esphome/components/gpio_expander/expander_gpio_pin.h"

namespace esphome::xl9535 {

using XL9535GPIOPin = gpio_expander::ExpanderGPIOPin<XL9535Component>;

}  // namespace esphome::xl9535

ESPHOME_EXPANDER_PIN_SUMMARY_DECL(esphome::xl9535::XL9535Component);
```

```cpp
// xl9535.cpp, after the namespace
ESPHOME_EXPANDER_PIN_SUMMARY(esphome::xl9535::XL9535Component, "%u via XL9535")
```

The summary is a `printf` format that takes the pin number. Both macros go at file scope, outside the namespace. They
keep the format string out of RAM on ESP8266; a component that leaves out the `.cpp` macro fails to link with an
undefined reference to `ExpanderGPIOPin<...>::dump_summary`. The pin handles inversion itself, so the expander's
methods always work with the real level of the pin.

### Caching reads and the interrupt pin

Most expanders read all their pins in one bus transfer. Derive the component from
`gpio_expander::CachedGpioExpanderComponent<T, N>` in `esphome/components/gpio_expander/cached_gpio_component.h` and
reads of different pins in the same bank share one bus transfer within a loop. Without an interrupt pin, a pin's
cached value is used once, so reading the same pin twice in one loop reads the bank again. `T` is the type that
holds one bank (`uint8_t` for a chip that reads 8 pins at a time, `uint16_t` for one read of up to 16 pins) and `N`
is the number of pins, rounded up to whole banks: `pcf8574` uses `<uint16_t, 16>` for its 8-pin chip too.

The base class keeps the last value read from each bank in `input_`, one entry per bank, and provides
`digital_read_cache()`. The component implements `digital_read_hw()`, which reads the bank that holds `pin` into
`input_[pin / 8]` (for `T` = `uint8_t`; a chip read in one transfer has one bank, `input_[0]`), and
`digital_write_hw()`. Store the value only when the read succeeds, so the other pins of that bank keep their cached
state. Override `digital_read_cache()` only when a pin's state needs more than its bit, as `sx1509` does for output
pins.

```cpp
bool MCP23X17Base::digital_read_hw(uint8_t pin) {
  uint8_t data;
  if (!this->status_comm_result(this->read_reg(pin < 8 ? MCP23X17_GPIOA : MCP23X17_GPIOB, &data)))
    return false;
  this->input_[pin / 8] = data;
  return true;
}
```

An expander that does not use `CachedGpioExpanderComponent` gets the same store by deriving from
`gpio_expander::GpioExpanderInputs<gpio_expander::CachedGpioExpander<T, N>>`. That base has no interrupt support and
no `loop()`, so the component calls `reset_pin_cache_()` in its own `loop()`; the rest of this section is about
`CachedGpioExpanderComponent` only. The input store is available in ESPHome 2026.11.0 and later
(esphome/esphome#22056).

The base class also handles an optional active-low interrupt line from the chip. Add
`gpio_expander.INTERRUPT_EXPANDER_SCHEMA` to the schema, which is `cv.COMPONENT_SCHEMA` with an optional
`interrupt_pin`, and set the pin in `to_code`. `pcf8574` is the example here:

```python
CONFIG_SCHEMA = (
    cv.Schema(
        {
            cv.Required(CONF_ID): cv.declare_id(PCF8574Component),
            cv.Optional(CONF_PCF8575, default=False): cv.boolean,
        }
    )
    .extend(gpio_expander.INTERRUPT_EXPANDER_SCHEMA)
    .extend(i2c.i2c_device_schema(0x21))
)


async def to_code(config: ConfigType) -> None:
    var = await i2c.new_i2c_component(config)
    cg.add(var.set_pcf8575(config[CONF_PCF8575]))
    await cg.add_pin(var.set_interrupt_pin, config.get(CONF_INTERRUPT_PIN))
```

On the C++ side, call `setup_interrupt_pin_()` at the end of `setup()` and `enable_polling_loop_()` in `pin_mode()`
for an input pin:

```cpp
class PCF8574Component final : public gpio_expander::CachedGpioExpanderComponent<uint16_t, 16>,
                               public i2c::I2CDevice {
  ...
};

void PCF8574Component::setup() {
  if (!this->read_gpio_()) {
    this->mark_failed(LOG_STR(ESP_LOG_MSG_COMM_FAIL));
    return;
  }
  ...
  this->setup_interrupt_pin_();
}

void PCF8574Component::pin_mode(uint8_t pin, gpio::Flags flags) {
  if (flags == gpio::FLAG_INPUT) {
    this->mode_mask_ &= ~(1 << pin);
    this->write_gpio_();
    this->enable_polling_loop_();
  } else if (flags == gpio::FLAG_OUTPUT) {
    this->mode_mask_ |= 1 << pin;
  }
}
```

Do not override `loop()`; the base class version clears the read cache. The loop starts disabled. Without an interrupt
pin, `enable_polling_loop_()` turns it on for the first input, so an expander used only for outputs never reads the
bus. With an interrupt pin, reads stay cached until the line falls. That restarts the loop, which keeps running
until the line is released. The setup priority is `setup_priority::IO`, and `interrupt_pin_` is available to log in
`dump_config()`. The interrupt line is fixed active-low, so the schema rejects `inverted` and `allow_other_uses` on it.

The base class and schema are available in ESPHome 2026.11.0 and later (esphome/esphome#21468); on earlier
releases, attach the interrupt and enable or disable the loop in the component itself, as pcf8574 did before.
