---
title: "Sensor"
---

The `sensor` component is one of ESPHome's core [entity](/architecture/components/index) types. A sensor represents a
single numeric measurement - a temperature, a voltage, a humidity reading, and so on - which is published to the
front-end (Home Assistant, the web server, MQTT, etc.) as a floating point value.

Rather than being used on its own, `sensor` is a *platform* base: individual components (for example `dht`, `adc` or
`bmp280`) register one or more sensors and periodically push new values into them. If you are writing a component that
measures something, you will almost always expose that measurement as a sensor.

We have an [example, minimal sensor component](https://github.com/esphome/starter-components/tree/main/components/empty_sensor)
which is a good starting point.

## Python

A sensor platform lives in a `sensor.py` file (or a `sensor/__init__.py` package) inside your component's directory. This
file name tells ESPHome that the component provides a `sensor` platform, allowing the user to configure it under the
`sensor:` block:

```yaml
sensor:
  - platform: my_component
    name: "My Measurement"
```

The typical imports and class declaration look like this:

```python
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import sensor
from esphome.const import UNIT_CELSIUS, ICON_THERMOMETER, DEVICE_CLASS_TEMPERATURE

my_sensor_ns = cg.esphome_ns.namespace("my_sensor")
MySensor = my_sensor_ns.class_("MySensor", cg.PollingComponent, sensor.Sensor)
```

Note that `MySensor` inherits from both a component base (`cg.PollingComponent` here, since a sensor is usually polled)
and `sensor.Sensor`.

### Configuration schema

Instead of building the schema from scratch, use the `sensor.sensor_schema()` helper. It returns a schema pre-populated
with all of the options common to every sensor - `name`, `id`, `filters`, `accuracy_decimals`, `unit_of_measurement`,
`device_class`, `state_class`, `entity_category` and so on - and lets you supply sensible defaults for your specific
device:

```python
CONFIG_SCHEMA = sensor.sensor_schema(
    MySensor,
    unit_of_measurement=UNIT_CELSIUS,
    icon=ICON_THERMOMETER,
    accuracy_decimals=1,
    device_class=DEVICE_CLASS_TEMPERATURE,
    state_class=sensor.StateClass.MEASUREMENT,
).extend(cv.polling_component_schema("60s"))
```

Passing your class (`MySensor`) as the first argument tells the helper which class to declare the ID for, so you do not
need a separate `cv.GenerateID()`. The `.extend(cv.polling_component_schema("60s"))` call adds the `update_interval`
option with a default of 60 seconds.

### Measurement presets

Most sensors measure something common, and for those the unit, device class and state class always come together.
Pass `kind=` with one of the presets in `esphome.components.sensor` instead of writing the three values by hand:

```python
CONFIG_SCHEMA = cv.Schema(
    {
        cv.Optional(CONF_TEMPERATURE): sensor.sensor_schema(kind=sensor.TEMPERATURE),
        cv.Optional(CONF_HUMIDITY): sensor.sensor_schema(
            kind=sensor.HUMIDITY, accuracy_decimals=2
        ),
    }
)
```

Each preset sets the unit, device class and state class shown in its row of the table below, and some also set an
icon and a default `accuracy_decimals`. This returns exactly the same schema as passing those values yourself.

The default decimals are the precision most sensors of that kind use. Pass `accuracy_decimals=` to override it when
your chip reports more or less precision, as the humidity sensor above does, and `state_class=` when the value is a
running total, for example `kind=sensor.DURATION_S, state_class=STATE_CLASS_TOTAL_INCREASING` (from `esphome.const`)
for an uptime counter. The unit, device class and any icon the preset sets are fixed: passing one as well (for
example `kind=sensor.TEMPERATURE, unit_of_measurement=...`) raises an error, so write the values by hand when your
sensor does not match a preset exactly. The entity category, any icon the preset does not set and every other
argument are still yours to set.

| Preset | Unit | Device class | State class | Default decimals |
| --- | --- | --- | --- | --- |
| `TEMPERATURE` | `°C` | `temperature` | `measurement` | 1 |
| `HUMIDITY` | `%` | `humidity` | `measurement` | 1 |
| `BATTERY` | `%` | `battery` | `measurement` | 0 |
| `PRESSURE` | `hPa` | `pressure` | `measurement` | 1 |
| `ILLUMINANCE` | `lx` | `illuminance` | `measurement` | 0 |
| `CARBON_DIOXIDE` | `ppm` | `carbon_dioxide` | `measurement` | 0 |
| `MASS_CONCENTRATION` | `µg/m³` | none | `measurement` | 0 |
| `VOC_PPB` | `ppb` | `volatile_organic_compounds_parts` | `measurement` | 0 |
| `PM1` | `µg/m³` | `pm1` | `measurement` | 0 |
| `PM25` | `µg/m³` | `pm25` | `measurement` | 0 |
| `PM10` | `µg/m³` | `pm10` | `measurement` | 0 |
| `SIGNAL_STRENGTH` | `dBm` | `signal_strength` | `measurement` | 0 |
| `VOLTAGE` | `V` | `voltage` | `measurement` | - |
| `CURRENT` | `A` | `current` | `measurement` | - |
| `FREQUENCY` | `Hz` | `frequency` | `measurement` | - |
| `POWER` | `W` | `power` | `measurement` | - |
| `POWER_KW` | `kW` | `power` | `measurement` | 3 |
| `APPARENT_POWER` | `VA` | `apparent_power` | `measurement` | - |
| `APPARENT_POWER_KVA` | `kVA` | `apparent_power` | `measurement` | 3 |
| `REACTIVE_POWER` | `var` | `reactive_power` | `measurement` | - |
| `REACTIVE_POWER_KVAR` | `kvar` | `reactive_power` | `measurement` | 3 |
| `POWER_FACTOR` | none | `power_factor` | `measurement` | - |
| `ENERGY_WH` | `Wh` | `energy` | `total_increasing` | - |
| `ENERGY_KWH` | `kWh` | `energy` | `total_increasing` | 3 |
| `REACTIVE_ENERGY_KVARH` | `kvarh` | none | `total_increasing` | 3 |
| `DISTANCE_MM` | `mm` | `distance` | `measurement` | 0 |
| `DURATION_H` | `h` | `duration` | `measurement` | 0 |
| `DURATION_MIN` | `min` | `duration` | `measurement` | 0 |
| `DURATION_S` | `s` | `duration` | `measurement` | 0 |
| `PERCENT` | `%` | none | `measurement` | 0 |
| `ANGLE` | `°` | none | `measurement` | - |
| `LENGTH_M` | `m` | none | `measurement` | 2 |
| `RESISTANCE` | `Ω` | none | `measurement` | 0 |
| `MAGNETIC_FIELD` | `µT` | none | `measurement` | - |

`PM1`, `PM25` and `PM10` also set the `mdi:chemical-weapon` icon, the icon nearly every particulate sensor uses.
`DURATION_H`, `VOC_PPB` and `MAGNETIC_FIELD` set `mdi:timer-outline`, `mdi:radiator` and `mdi:magnet`, the icons most
of those sensors already use. A `-` means the preset sets no default decimals, because sensors of that kind vary too
much. "none" means the preset leaves that value unset. The presets with no device class (`MASS_CONCENTRATION`,
`REACTIVE_ENERGY_KVARH`, `PERCENT`, `ANGLE`, `LENGTH_M`, `RESISTANCE` and `MAGNETIC_FIELD`) match how those readings
are configured today; pick a preset with a device class when one fits.

### Code generation

In `to_code`, use the `sensor.new_sensor()` helper. It calls `cg.new_Pvariable()` for you *and* generates all the code
to apply the common sensor options (name, unit, filters, etc.) from the configuration:

```python
async def to_code(config):
    var = await sensor.new_sensor(config)
    await cg.register_component(var, config)
```

If your component owns a sensor as a child (rather than *being* a sensor), use `await sensor.register_sensor(var, config)`
instead, having declared the ID yourself.

## C++

The C++ class inherits from `sensor::Sensor` alongside its component base:

```cpp
#include "esphome/core/component.h"
#include "esphome/components/sensor/sensor.h"

namespace esphome::my_sensor {

class MySensor : public sensor::Sensor, public PollingComponent {
 public:
  void update() override;
  void dump_config() override;
};

}  // namespace esphome::my_sensor
```

### Publishing values

`sensor::Sensor` is a read-only entity: there is no command coming back from the front-end. Your only job is to push
new measurements out. Whenever you have a new reading, call `publish_state()`:

```cpp
void MySensor::update() {
  float value = this->read_measurement_();
  this->publish_state(value);
}
```

`publish_state()` takes the raw `float` value, passes it through the user-configured [filter chain](https://esphome.io/components/sensor/#sensor-filters)
(offsets, moving averages, calibration, etc.), stores the final result in the `state` member and notifies all
front-ends. Publish the raw, unfiltered value - the filters the user configured in YAML are applied for you.

To publish an "unknown"/unavailable state, publish `NAN` (`quiet_NaN`).

### Useful members

- `state`: the most recent published (filtered) value.
- `has_state()`: whether a value has ever been published.
- `get_accuracy_decimals()` / `get_unit_of_measurement()` / `get_device_class()`: the metadata configured by the user or
  by your schema defaults.
- `LOG_SENSOR(prefix, type, obj)`: a convenience macro for `dump_config()` that logs the sensor's name, unit, accuracy
  and device class in the standard format.

## Exposing multiple sensors from one component

Hardware rarely maps to exactly one sensor. A DHT22 reports temperature *and* humidity; a power meter reports voltage,
current and power; a BLE device may expose a dozen readings. There are two established ways to model this. Both are
valid and both are widely used in-tree - which one fits depends on how the hardware itself is shaped, so read the two
together and pick the one that describes your device more honestly.

### A hub plus a `type` on the platform

If your component already has a top-level hub component - something the user configures once to describe the device or
connection - you can let the user add *one `sensor:` entry per reading*, distinguished by a `type` key. Use
`cv.typed_schema()` with `key=CONF_TYPE`:

```yaml
# The hub: configured once.
my_hub:
  id: the_hub

sensor:
  - platform: my_hub
    type: voltage
    name: "Voltage"
  - platform: my_hub
    type: current
    name: "Current"
    filters:
      - throttle: 10s
```

Each `type` gets its own schema, so each can declare its own unit, accuracy, device class and even its own C++ class
and component base:

```python
from esphome.const import CONF_TYPE

from .. import CONF_MY_HUB_ID, MyHub, my_hub_ns

DEPENDENCIES = ["my_hub"]

_HUB_ID_SCHEMA = cv.Schema({cv.GenerateID(CONF_MY_HUB_ID): cv.use_id(MyHub)})

CONFIG_SCHEMA = cv.typed_schema(
    {
        "voltage": sensor.sensor_schema(
            MyHubVoltageSensor,
            unit_of_measurement=UNIT_VOLT,
            accuracy_decimals=2,
            device_class=DEVICE_CLASS_VOLTAGE,
            state_class=STATE_CLASS_MEASUREMENT,
        ).extend(_HUB_ID_SCHEMA),
        "current": sensor.sensor_schema(
            MyHubCurrentSensor,
            unit_of_measurement=UNIT_AMPERE,
            accuracy_decimals=2,
            device_class=DEVICE_CLASS_CURRENT,
            state_class=STATE_CLASS_MEASUREMENT,
        ).extend(_HUB_ID_SCHEMA),
    },
    key=CONF_TYPE,
)


async def to_code(config):
    var = await sensor.new_sensor(config)
    await cg.register_component(var, config)
    await cg.register_parented(var, config[CONF_MY_HUB_ID])
```

`cg.register_parented()` gives each sensor a `parent_` pointer back to the hub, so the hub can push readings into it (or
the sensor can pull from the hub). See the `sensor` platform of the `sendspin` component for a real, in-tree example of
this pattern.

What this shape gives you:

- Each sensor is a first-class platform entry, so it picks up the full set of per-entity options naturally.
- Adding a new reading later is purely additive - one more key in the `typed_schema` - with no reshaping of the existing
  schema and no change to existing user configurations.
- Different readings can use different C++ classes and component bases (for example one polled at an interval, another
  updated only when an event arrives).

### Sub-configs on a single platform entry

Many existing components instead expose all of their readings as optional *sub-configs* nested under one platform entry.
[`dht`](https://github.com/esphome/esphome/tree/dev/esphome/components/dht) is the simplest example:

```yaml
sensor:
  - platform: dht
    pin: GPIO22
    temperature:
      name: "Living Room Temperature"
    humidity:
      name: "Living Room Humidity"
```

Here the *component* is the platform entry, and each reading is an optional key whose value is an inline
`sensor.sensor_schema()`. Note that `sensor_schema()` is called without a class argument, so each sub-config declares a
plain `sensor::Sensor`:

```python
CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(DHT),
        cv.Required(CONF_PIN): pins.internal_gpio_input_pullup_pin_schema,
        cv.Optional(CONF_TEMPERATURE): sensor.sensor_schema(
            unit_of_measurement=UNIT_CELSIUS,
            accuracy_decimals=1,
            device_class=DEVICE_CLASS_TEMPERATURE,
            state_class=STATE_CLASS_MEASUREMENT,
        ),
        cv.Optional(CONF_HUMIDITY): sensor.sensor_schema(...),
    }
).extend(cv.polling_component_schema("60s"))


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)

    sensors = sensor.sub_sensors(config)
    await sensors(CONF_TEMPERATURE, var.set_temperature_sensor)
    await sensors(CONF_HUMIDITY, var.set_humidity_sensor)
```

`sensor.sub_sensors(config)` binds the configuration once. Each call with a key and a setter creates the sensor
whenever `key` is present in the configuration and passes it to `setter`. It returns the new sensor, or `None` only
when the key is absent, so the result can be used directly as a condition when a configured sensor needs more setup.
The `dht` setters are named after their keys, so they can also be left out with the default setter described below.
Do not build a setter name with `getattr` and an f-string; use the default setter instead.

The same helper exists for every entity type that has a `SUB_*` macro: `binary_sensor.sub_binary_sensors()`,
`text_sensor.sub_text_sensors()`, `button.sub_buttons()`, `switch.sub_switches()`, `number.sub_numbers()` and
`select.sub_selects()`, and also `text.sub_texts()`, though text has no `SUB_*` macro. Entities that call back into their hub derive from `Parented<T>`; bind the hub with
`parent=` and it is set on each entity before the setter runs. Extra arguments for the entity, such as
`min_value` for a number or `options` for a select, go on each call. These helpers were added in ESPHome 2026.10.0;
older code writes each entity as an `if` block around `new_sensor()` and `cg.add()`.

When the setter is named after the key, leave it out. Bind the object that owns the setters with `hub=`, and each
call uses `set_<key>_<domain>` on it (`set_power_sensor`, `set_restart_button`); with only `parent=` bound, the setter
is looked up on the parent. `.each(*keys)` creates several keys at once and returns a list in the same order, with
the new entity or `None` for each key. For example, in `delta_wallbox`:

```python
# Before
sensors = sensor.sub_sensors(config)
await sensors(CONF_CHARGER_STATE, hub.set_charger_state_sensor)
await sensors(CONF_MAX_CURRENT, hub.set_max_current_sensor)
await sensors(CONF_POWER, hub.set_power_sensor)

# After
await sensor.sub_sensors(config, hub=hub).each(CONF_CHARGER_STATE, CONF_MAX_CURRENT, CONF_POWER)
```

Pass a setter when its name does not follow the key, and `None` when the hub keeps no pointer to the entity. A call
that passes extra constructor arguments still names its setter, because those arguments come after it. The default
setter is available in ESPHome 2027.1.0 and later (esphome/esphome#23914).

On the C++ side, your component holds a pointer per reading and publishes to whichever ones the user configured. Rather
than writing those members and setters out by hand, use the `SUB_SENSOR(name)` macro from `sensor.h`, which generates a
protected `name##_sensor_` member (defaulted to `nullptr`) and a public `set_##name##_sensor()` setter:

```cpp
class MyComponent final : public PollingComponent {
 public:
  SUB_SENSOR(temperature)
  SUB_SENSOR(humidity)

  void update() override;
};

void MyComponent::update() {
  PUBLISH_STATE(this->temperature_sensor_, this->read_temperature_());
  PUBLISH_STATE(this->humidity_sensor_, this->read_humidity_());
}
```

The user may have configured only some of the sensors, so every publish needs a null check.
`PUBLISH_STATE(entity, ...)` from `esphome/core/entity_base.h` does that check: it calls `entity->publish_state(...)`
only when `entity` is set, and it evaluates the arguments only in that case, so `this->read_temperature_()` above does
not run when no temperature sensor is configured. It works for every entity type with `publish_state()` (binary
sensors, text sensors, switches, numbers, selects, ...), and passes several arguments through, for example
`PUBLISH_STATE(this->version_text_sensor_, buf, len)`. `PUBLISH_STATE` was added in ESPHome 2026.11.0; older code
writes the `if (this->x_sensor_ != nullptr)` check by hand.

#### Declaring logged sensors with `SUB_SENSORS`

When a component logs any of its sensors with `LOG_SENSOR` in `dump_config()`, even just one, list them with
`SUB_SENSORS(...)` from `sensor.h` instead of separate `SUB_SENSOR` and `LOG_SENSOR` lines. Each `(name, "Label")` entry
gets the same member and setter that `SUB_SENSOR(name)` generates, and `LOG_SUB_SENSORS(this)` logs every entry in
one call, as `LOG_SENSOR("  ", "Label", ...)` would:

```cpp
class CSE7766Component final : public Component, public uart::UARTDevice {
  SUB_SENSORS((voltage, "Voltage"), (current, "Current"), (power, "Power"), (energy, "Energy"))
  ...
};

void CSE7766Component::dump_config() {
  ESP_LOGCONFIG(TAG, "CSE7766:");
  LOG_SUB_SENSORS(this);
}
```

Each sensor's member and label come from the same entry, so once `dump_config()` calls `LOG_SUB_SENSORS(this)`, every
sensor in the list is logged and none can be added later without its log line. The shared logging code saves more flash
the more components use it. A class has one list of up to 128 entries, logged in the order listed; sensors that
`dump_config()` does not log keep `SUB_SENSOR`.

Entries that only some builds have go through a small macro in the component that expands to its arguments or to
nothing:

```cpp
#ifdef USE_SEN6X_NUMBER_CONCENTRATION
#define SEN6X_PMC(...) __VA_ARGS__
#else
#define SEN6X_PMC(...)
#endif

class SEN6XComponent final : public PollingComponent, public sensirion_common::SensirionI2CDevice {
  SUB_SENSORS((pm_1_0, "PM  1.0"), (pm_2_5, "PM  2.5"), (co2, "CO2"),
              SEN6X_PMC((pmc_0_5, "PMC  0.5"), (pmc_1_0, "PMC  1.0")))
  ...
};
```

`SUB_SENSORS` is available in ESPHome 2027.1.0 and later (esphome/esphome#23979).

#### Skipping repeated values

A device that streams frames many times a second, such as a presence radar, mostly repeats the last value. Publishing
each one runs the filters and sends an update for nothing. Declare such a sensor with `SUB_SENSOR_WITH_DEDUP(name, type)`
from `sensor_with_dedup.h` instead of `SUB_SENSOR(name)`. It keeps the last published value next to the pointer and
skips a value equal to it:

```cpp
#include "esphome/components/sensor/sensor_with_dedup.h"

class LD2412Component final : public Component, public uart::UARTDevice {
  SUB_SENSOR_WITH_DEDUP(light, uint8_t)
  SUB_SENSOR_WITH_DEDUP(detection_distance, int)
  ...
};

// No null check needed: nothing is published when the sensor is not configured
this->detection_distance_sensor_.publish_state_if_not_dup(new_detect_distance);
```

The repeats are skipped before the user's filters run, so filters only see changes. Keep `SUB_SENSOR` when a filter
needs every sample: after a `throttle` drops a change, the following equal values never reach it and the state stays
stale, and a `timeout` filter reports the sensor as unknown even while equal frames keep arriving.

The member `name##_sensor_` is a `sensor::SensorWithDedup<type>`, and the setter is the same `set_##name##_sensor()`,
so the Python side does not change. Choose `type` as the type of the raw reading, so the comparison is exact and the
stored value is small. `publish_state_unknown()` publishes `NAN`; calling it again before a real value arrives does
nothing. `has_sensor()` tells whether the sensor is configured, and `get_sensor()` returns the `sensor::Sensor *`. In
`dump_config()` use `LOG_SENSOR_WITH_DEDUP(prefix, type, member)` in place of `LOG_SENSOR`. A `SensorWithDedup` can
also be used directly, for example in a `std::array` of per-target sensors. `SensorWithDedup` was added in ESPHome
2026.11.0.

#### Numbered groups of sensors

Some devices report the same readings several times, such as one set per radar target or per channel. The user
configures them as numbered keys (`target_1` to `target_3`), each holding the same sub-keys. Define the key names once
with `cv.numbered_keys(template, count)`, which counts from 1 (pass `start=` to change that). Then
`cv.indexed_keys(keys, schema)` adds those optional keys to a schema. In `to_code`, `indexed()` on the bound helper
takes the same keys, creates each configured sub-key of each group and calls
`hub.set_<prefix>_<key>_<domain>(index, entity)`, where `index` is the group's position from 0. `hub` is the object
bound with `hub=` on the helper, or the `parent=` object when no hub is bound. Unlike a single call, `indexed()` builds
the setter names itself, so the name given to `SUB_SENSOR_INDEXED` below must be `<prefix>_<key>`; search for that to
find where it is set. For example, in `rd03d`:

```python
TARGET_KEYS = cv.numbered_keys("target_{}", MAX_TARGETS)

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(CONF_RD03D_ID): cv.use_id(RD03DComponent),
    }
).extend(cv.indexed_keys(TARGET_KEYS, TARGET_SCHEMA))


async def to_code(config: ConfigType) -> None:
    hub = await cg.get_variable(config[CONF_RD03D_ID])
    sensors = sensor.sub_sensors(config, hub=hub)
    await sensors.indexed(TARGET_KEYS, CONF_X, CONF_Y, CONF_SPEED, prefix="target")
```

On the C++ side, `SUB_SENSOR_INDEXED(name, array, field)` from `sensor.h` declares
`set_<name>_sensor(uint8_t index, sensor::Sensor *)`, which stores the sensor in `this->array[index].field`. The class
declares the array itself:

```cpp
struct TargetSensor {
  sensor::Sensor *x{nullptr};
  sensor::Sensor *y{nullptr};
  sensor::Sensor *speed{nullptr};
};

class RD03DComponent final : public Component, public uart::UARTDevice {
 public:
  SUB_SENSOR_INDEXED(target_x, targets_, x)
  SUB_SENSOR_INDEXED(target_y, targets_, y)
  SUB_SENSOR_INDEXED(target_speed, targets_, speed)

 protected:
  std::array<TargetSensor, MAX_TARGETS> targets_{};
};
```

When each group is a single entity rather than a set of sub-keys, call `indexed()` with only the groups and `prefix=`;
`rd03d` does this for its per-target binary sensors with `set_target_binary_sensor(index, entity)`. For fields that are
a `SensorWithDedup`, use `SUB_SENSOR_INDEXED_WITH_DEDUP(name, array, field)` from `sensor_with_dedup.h`.

`indexed()` creates each group's entities in the order of the keys it is given. Pass `config_order=True` to create them
in the order the user wrote them instead, so that a filter can use a sensor of the same group written above it. These
helpers are available in ESPHome 2027.1.0 and later (esphome/esphome#23917).

#### Publishing optional readings

A parser that fills a struct of `optional` fields, one per reading it found in a packet, publishes each field only
when it has a value and the entity is configured. `publish_optional()` from `esphome/core/entity_base.h` does both
checks, in one call per field. It works for any entity with a matching `publish_state()`, such as a binary sensor
with an `optional<bool>` field:

```cpp
// Before
if (res.temperature.has_value() && this->temperature_sensor_ != nullptr)
  this->temperature_sensor_->publish_state(*res.temperature);

// After
publish_optional(this->temperature_sensor_, res.temperature);
```

It takes an entity pointer, such as a `SUB_SENSOR` or `SUB_BINARY_SENSOR` member. A `SUB_SENSOR_WITH_DEDUP` member is
not a pointer and already skips an unset sensor, so check only the value:
`if (res.temperature.has_value()) this->temperature_sensor_.publish_state_if_not_dup(*res.temperature);`. Keep the `if`
when the value needs changing before it is published. `publish_optional` was added in ESPHome 2026.11.0.

### Choosing between them

Neither pattern is the "modern" one and neither is deprecated. They express different relationships between a device and
its readings, so let the hardware decide:

- **Sub-configs** fit when the readings are facets of one inseparable measurement cycle. `dht` reads temperature and
  humidity from a single bus transaction, so a single entry with two optional sub-keys mirrors what the chip actually
  does. This also keeps one physical device to one YAML block, which is easier to read.
- **A hub plus `type`** fits when the readings are genuinely independent things that happen to share a connection. If a
  hub component already exists because the device or transport must be configured once and shared, then each reading
  being its own entry is the more natural fit - especially when the set is large or open-ended, or when different
  readings need different C++ classes, polling intervals or update strategies.

If both descriptions fit your device equally well, follow whichever pattern the surrounding component already uses. In a
new component with no hub, sub-configs are usually the smaller change.

Equivalent `SUB_*` macros exist for the other entity types that are commonly exposed this way:
`SUB_BINARY_SENSOR`, `SUB_BUTTON`, `SUB_NUMBER`, `SUB_SELECT`, `SUB_SWITCH` and `SUB_TEXT_SENSOR`.

## Reading another sensor as an input

Some components take another sensor as an input, such as the temperature and humidity a gas sensor uses for
compensation. Read it with `sensor::source_value(sensor, min, max)` from `esphome/components/sensor/sensor.h`. It
returns the sensor's state when it lies in `[min, max]`, and `NAN` when the pointer is null, the sensor has no state
yet, its state is `NAN` or it is out of range. The caller decides how to handle `NAN` (skip the update or fall back
to a default) and what to log.

```cpp
float humidity = sensor::source_value(this->humidity_sensor_, 0.0f, 100.0f);
if (std::isnan(humidity))
  humidity = 50;  // the chip's default
```

This helper was added in ESPHome 2026.11.0.

## Filters that only compute a value

A filter that keeps no state between values, such as `offset` or `multiply`, does not need its own C++ class. Register
it on the domain's `APPLY_FILTER` (`sensor`, `binary_sensor` and `text_sensor` each define one in their `__init__.py`) and codegen emits one
function per filter, with the config values built in. The filter object is then only the `Filter` base, and filters
with identical constant settings share one function. A filter with a `!lambda` value always gets its own function, so
any `static` state in the lambda stays separate:

```python
from esphome import automation
import esphome.codegen as cg
from esphome.components.sensor import APPLY_FILTER
import esphome.config_validation as cv

APPLY_FILTER.register(
    "multiply",
    cv.templatable(cv.float_),
    automation.ApplyCall("return x * {};", ((automation.WHOLE_CONFIG, cg.float_),)),
)
```

```cpp
// generated for `multiply: 0.1`
static std::optional<float> esphome__sensor_applyfilter_id__fn(float x) { return x * 0.1f; }
```

- Each `ApplyCall` is one statement whose `{}` take config values. A constant is built in, and a `!lambda` value
  becomes its own function, so an id named like the filter's `x` still means that entity. `WHOLE_CONFIG` is the key for
  a filter whose schema is a single value. A statement whose keys are all missing is skipped, except the last: the
  function returns there, so code generation fails if it would be skipped.
- The function receives `x` and returns what the domain's filters return: `optional<float>` for sensors,
  `optional<bool>` for binary sensors (which also receive the filter, to schedule a delayed output), and `bool` after
  changing `x` in place for text sensors.
- When the statements depend on the shape of the config (a shorthand value or a mapping, for example), pick them in
  the filter's `to_code` and call `await APPLY_FILTER.build(name, config, filter_id, *statements, schema=SCHEMA)`.
  `schema` is the filter's config schema; it checks the statement keys, so a misspelled key is an error instead of
  a skipped statement.
- Keep a C++ filter class when the filter remembers anything between values (windows, throttling, the last value) or
  uses the scheduler on its own.

These helpers were added in ESPHome 2026.11.0.

## Following another entity

A sensor that only republishes what another entity or a hub reports needs no C++ class. Create a plain `sensor::Sensor`
and subscribe it to the source with `sensor.follow_sensor(entity, source)`:

```python
CONFIG_SCHEMA = sensor.sensor_schema(sensor.Sensor).extend(
    {
        cv.Required(CONF_SOURCE_ID): cv.use_id(sensor.Sensor),
    }
)


async def to_code(config):
    var = await sensor.new_sensor(config)
    sensor.follow_sensor(var, await cg.get_variable(config[CONF_SOURCE_ID]))
```

When the source is a sensor, its flash listener block calls the entity's `publish_state()` (see
[Automations](/architecture/components/automations/#entity-automations-and-listeners-in-flash)), so the entity keeps no
source pointer, no `Component` part and no slot in the component list, and nothing is allocated. The block is installed
before any component's `setup()` runs, so the entity sees every state the source publishes, including the first. Any
other source with the same `float` state callback, such as a `number::Number`, still works through its
`add_on_state_callback`, registered at run time. `text_sensor.follow_text_sensor()` always registers that way, for text
sensors and any other source with a `const std::string &` state callback.

For a hub or a source with a different callback, describe the callback with `FollowEntity` from
`esphome.core.entity_helpers`: the method name, its parameters and the value to publish. Arguments after the source
are passed before the callback:

```python
from esphome.core.entity_helpers import FollowEntity

_FOLLOW_DATAPOINT = FollowEntity("register_listener", ((cg.uint16, "x"),), "x * 0.1f")
_FOLLOW_DATAPOINT(var, hub, config[CONF_DATAPOINT])
# With datapoint: 7
# hub->register_listener(7, [](uint16_t x) -> void { ::var->publish_state(x * 0.1f); });
```

Keep a C++ class when the entity has to act in `setup()`. A state the source already holds before `setup()` runs
reaches no callback, so copying it needs a `setup()` that runs after the entity's own automations are wired. A binary
sensor deriving from `BinarySensorInitiallyOff` is one such source. These helpers were added in ESPHome
2026.11.0.

For everything else, the component implements the usual set of methods
[as described here](/architecture/components/index#common-methods).
