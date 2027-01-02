---
title: "Interfacing via SPI"
---

We have an [example, minimal SPI-based component](https://github.com/esphome/starter-components/tree/main/components/empty_spi_component).

Let's take a closer look at this example.

## Python

In addition to the usual requisite imports, we have:

```python
from esphome.components import spi
```

This allows us to use some functions we'll need for validation and code generation later on.

```python
DEPENDENCIES = ["spi"]
```

Given that this component will use--and consequently depend on--SPI, we must add it as a dependency. This allows
ESPHome to understand this requirement and generate an error if it is not met.

```python
empty_spi_component_ns = cg.esphome_ns.namespace("empty_spi_component")
EmptySPIComponent = empty_spi_component_ns.class_(
    "EmptySPIComponent", cg.Component, spi.SPIDevice
)
```

This is some boilerplate code which allows ESPHome code generation to understand the namespace and class names that the
component will use. Note that `EmptySPIComponent` is inheriting from both `Component` and `SPIDevice`.

```python
CONFIG_SCHEMA = ...
```

This defines the configuration schema for the component as discussed in [Configuration validation](/architecture/components/index#configuration-validation).
In particular, note that the schema is extended with `.extend(spi.spi_device_schema(cs_pin_required=True))` since this
is an SPI component/platform. Also note that we can configure whether or not a CS pin is required for this component.

Finally, in the `to_code` function, we have:

```python
await spi.register_spi_device(var, config)
```

Since this is an SPI device, we must register it as such so it is handled appropriately by ESPHome.

When the component is created with `cg.new_Pvariable()`, `spi.new_spi_component()` creates it, registers it as a
component and registers it on the bus in one call:

```python
# Before
var = cg.new_Pvariable(config[CONF_ID])
await cg.register_component(var, config)
await spi.register_spi_device(var, config)

# After
var = await spi.new_spi_component(config)
```

Arguments after `config` go to the constructor. A device that only writes to the bus still calls
`spi.register_spi_device(var, config, write_only=True)` itself, after creating and registering the component.
[I2C](/architecture/components/i2c#python) and [UART](/architecture/components/uart#python) have the same helper.

For a device that answers on the MOSI line, pass `three_wire=True` to both `spi.register_spi_device()` and
`spi.final_validate_device_schema()`. `read_registers()`, `read_register()`, `read_array()` and `read_byte()` then read
from the MOSI pin. The device cannot send and receive at once, so `transfer_array()` logs an error and fills the buffer
with zeros, and `transfer_byte()` only receives: it drops the byte it was given. The bus needs `interface: software`,
and its MOSI pin must be a pin of the microcontroller itself, not of an I/O expander. `spi.new_spi_component()` does
not take `three_wire`; create and register the component yourself, as for `write_only`. This is available in ESPHome
2027.1.0 and later (esphome/esphome#25127).

```python
FINAL_VALIDATE_SCHEMA = spi.final_validate_device_schema(
    "my_radio", require_mosi=True, require_miso=False, three_wire=True
)


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    await spi.register_spi_device(var, config, three_wire=True)
```

## C++

The C++ class for this example component is quite simple.

```c
class EmptySPIComponent : public Component, 
                    public spi::SPIDevice<spi::BIT_ORDER_MSB_FIRST,spi::CLOCK_POLARITY_LOW, 
                            spi::CLOCK_PHASE_LEADING,spi::DATA_RATE_1KHZ> { ... };
```

As mentioned in the [codebase standards](/contributing/code/#c), all components/platforms must inherit from either `Component` or
`PollingComponent`; our example here is no different. Note that, since it's an SPI device, it also inherits from
`SPIDevice` which uses a C++ template to define the SPI bus parameters such as bit order, clock polarity and speed.

Finally, the component implements the usual set of methods [as described here](/architecture/components/index#common-methods). This is all
that's required for our minimal SPI component!

## Reading and writing registers

Most SPI chips are read and written through registers: chip select goes low, a header byte names the register, the data
follows, and chip select goes high. `SPIDevice` does this in one call, inside one chip select window, so the driver
does not call `enable()` or `disable()` around it:

| Helper | What it sends |
| --- | --- |
| `read_register(address)` | the address, then returns one byte |
| `read_registers(address, data, length)` | the address, then reads `length` bytes into `data` |
| `write_register(address, value)` | the address and one byte |
| `write_registers(address, data, length)` | the address and `length` bytes (a burst write) |

`address` is one byte, or a brace list of header bytes for chips that send a command or a 16-bit address first (see
below).

The address byte is sent as given, so the driver adds its chip's read or write bit itself: `reg | 0x80` is a read on
most sensors but a write on Semtech radios and Maxim converters. Keep the bit in one place by calling the helpers from
one small wrapper per access type:

```cpp
// Before
uint8_t SX127x::read_register_(uint8_t reg) {
  this->enable();
  this->write_byte(reg & 0x7F);
  uint8_t value = this->read_byte();
  this->disable();
  return value;
}

// After
uint8_t SX127x::read_register_(uint8_t reg) { return this->read_register(reg & 0x7F); }
void SX127x::write_register_(uint8_t reg, uint8_t value) { this->write_register(reg | 0x80, value); }
```

Chips that put a command byte before the address, or use 16-bit addresses, pass the whole header as a list:

```cpp
// MCP2515: instruction, then register
uint8_t value = this->read_register({INSTRUCTION_READ, reg});
this->write_registers({INSTRUCTION_WRITE, reg}, values, count);
// MCP2515 bit modify: instruction, register and mask, then the new bits
this->write_register({INSTRUCTION_BITMOD, reg, mask}, data);
```

The SPI `write_registers()` is a burst write into consecutive registers (or repeatedly into a FIFO register); it is not
the [I2C `write_registers()`](/architecture/components/i2c#writing-a-list-of-registers), which takes a table of
register and value pairs. Chips that need a delay or a pin change inside the selected window, or that wait for a BUSY
pin after chip select goes low, keep their own `enable()` and `disable()` code.

These helpers are available in ESPHome 2026.12.0 and later ([esphome/esphome#23537](https://github.com/esphome/esphome/pull/23537)).
