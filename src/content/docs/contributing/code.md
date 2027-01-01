---
title: "Contributing to ESPHome"
---

![logo](/images/logo-text.svg)

This is a guide to contributing to the ESPHome codebase.

## Use of AI for contributions

The [Open Home Foundation AI policy](https://contributors.home-assistant.io/start/ai-policy/)
applies to ESPHome. Please read this before contributing.

## Codebase standards

ESPHome's maintainers work hard to maintain a high standard for its code. We try our best to adhere to the standards
outlined below.

### C++ code style

We use the [Google C++ Style Guide](https://google.github.io/styleguide/cppguide.html) with a few modifications:

- Function, method and variable names are `lower_snake_case`
- Class/struct/enum names should be `UpperCamelCase`
- Constants should be `UPPER_SNAKE_CASE`
- Fields should be `lower_snake_case_with_trailing_underscore_` and:
  - **Prefer `protected`** for most fields to allow extensibility and testing
  - **Use `private`** for true implementation details, especially when direct access could lead to bugs:
    - **Pointer lifetime issues**: When a setter validates and stores a safe pointer from a known list (e.g., storing
          `current_option_` pointer that must point to an entry in `options_` vector, not a temporary string)
    - **Invariant coupling**: When multiple fields must stay synchronized (e.g., `data_` and `size_` must always match)
    - **Resource management**: When a setter performs cleanup/registration (e.g., unregistering old sensor before
          storing new one)
  - Provide `protected` accessor methods when derived classes need controlled access to `private` members
- It's preferred to use long variable/function names over short and non-descriptive ones.
- All uses of class members and member functions should be prefixed with `this->` to distinguish them from global
  functions/variables.
- Use two spaces, not tabs.
- Using `#define` for constants is discouraged and should be replaced with `const` variables or enums. Use `#define` only for:
  - Conditional compilation (`#ifdef`, `#ifndef`)
  - Compile-time sizes calculated during Python code generation (e.g., `cg.add_define("MAX_SERVICES", count)` for `std::array` sizing)
- Use `using type_t = int;` instead of `typedef int type_t;`
- Wrap lines in all files at no more than 120 characters. This makes reviewing PRs faster and easier. Exceptions
  should be made only for lines where wrapping them would result in a syntax issue.

#### When to use `private` vs `protected`

##### Example: Pointer lifetime safety

```cpp
class ClimateDevice : public Component {
 public:
  void set_custom_fan_modes(std::initializer_list<const char *> modes) {
    this->custom_fan_modes_ = modes;
    this->active_custom_fan_mode_ = nullptr;  // Reset when modes change
  }

  bool set_custom_fan_mode(const char *mode) {
    // Find mode in supported list and store that pointer (not the input pointer)
    for (const char *valid_mode : this->custom_fan_modes_) {
      if (strcmp(valid_mode, mode) == 0) {
        this->active_custom_fan_mode_ = valid_mode;
        return true;
      }
    }
    return false;  // Mode not in supported list
  }

 protected:
  // Protected: Simple state that derived classes can safely access
  bool has_state_{false};

 private:
  // Private: Pointer that MUST point to entry in custom_fan_modes_ vector
  std::vector<const char *> custom_fan_modes_;  // Pointers to string literals in flash
  const char *active_custom_fan_mode_{nullptr};
};

// If active_custom_fan_mode_ was protected, a derived class could do:
//   this->active_custom_fan_mode_ = some_temporary_string;  // Use-after-free bug!
// By making it private, we enforce it always points to a valid custom_fan_modes_ entry.
```

##### Example: Invariant coupling

```cpp
class Buffer {
 public:
  void resize(size_t new_size) {
    auto new_data = std::make_unique<uint8_t[]>(new_size);
    if (this->data_) {
      std::memcpy(new_data.get(), this->data_.get(), std::min(this->size_, new_size));
    }
    this->data_ = std::move(new_data);
    this->size_ = new_size;  // Must stay in sync with data_
  }

 private:
  // These MUST stay synchronized - making them private prevents:
  //   this->size_ = 1000;  // But data_ is still old allocation - buffer overflow!
  std::unique_ptr<uint8_t[]> data_;
  size_t size_{0};  // Must match allocated size of data_
};
```

#### Marking leaf classes as `final`

Mark a class with the C++ `final` specifier when nothing in the ESPHome tree derives from it. This applies to:

- **User-configurable component and platform classes** — the class the user instantiates through their YAML (a specific
  sensor, switch, display, etc.).
- **Automation primitives** — the `Action`, `Trigger`, and `Condition` subclasses a component registers.

```cpp
// Leaf component class — nothing in the tree derives from it
class MySensor final : public PollingComponent, public sensor::Sensor {
  // ...
};

// Automation primitives are leaves too
template<typename... Ts> class MyAction final : public Action<Ts...> { /* ... */ };
template<typename... Ts> class MyTrigger final : public Trigger<Ts...> { /* ... */ };
template<typename... Ts> class MyCondition final : public Condition<Ts...> { /* ... */ };
```

**Only mark a class `final` if it is never used as a base class anywhere in the ESPHome tree.** Hub classes, the
`*Component` base classes that platform classes extend, and any class with an in-tree subclass are *not* leaves and
must not be marked `final`. When in doubt, confirm that no other class derives from it before adding the keyword.

Why we do this:

- **It hardens the API surface.** External components can no longer subclass the class, so its undocumented
  `public`/`protected` members remain free to change without breaking out-of-tree code (see
  [What is Considered Public C++ API?](#what-is-considered-public-c-api)). Because external components *can* currently
  subclass these classes, adding `final` is a [developer breaking change](#what-constitutes-a-c-breaking-change).
- **It documents intent.** `final` states explicitly that the class is a terminal, configurable unit rather than an
  extension point.
- **It helps the compiler.** Marking a class `final` lets the compiler devirtualize calls made through it, which can
  reduce flash usage.

This was applied across the ESPHome tree in a series of PRs beginning with
[esphome/esphome#16952](https://github.com/esphome/esphome/pull/16952).

### Memory management and heap allocation

ESP devices run for months with small heaps shared between Wi-Fi, BLE, LWIP, and application code. Over time, repeated
allocations of different sizes fragment the heap. Failures happen when the largest contiguous block shrinks, even if
total free heap is still large. We have seen field crashes caused by this.

> [!NOTE]
> **Why this matters more now**
>
> Disabling update entities by default in Home Assistant has had an unintended side effect: devices now stay up much
> longer. That's great for stability, but it also makes heap fragmentation much more likely to surface. Over long
> uptimes, small allocations fragment the heap, so you can have lots of "free heap" but no large contiguous block
> left. When something like a preferences write or other larger allocation happens, it can't fit anywhere and the
> device resets.

**Heap allocation after `setup()` should be avoided unless absolutely unavoidable.** Every allocation/deallocation cycle
contributes to fragmentation. ESPHome treats runtime heap allocation as a long-term reliability bug, not a performance
issue. A buffer whose size comes from the configuration is a static array instead; see
[Static buffers](/architecture/overview/#static-buffers).

#### Avoiding hidden heap allocations

Helper functions that return `std::string` hide heap allocations. These are soft-deprecated and being replaced with
buffer-based APIs. When writing new code, use stack buffers instead.

**Examples of deprecated functions and their replacements:**

| Deprecated Function | Replacement |
| --------------------- | ------------- |
| `format_hex()` | `format_hex_to()` with stack buffer |
| `format_hex_pretty()` | `format_hex_pretty_to()` with stack buffer |
| `format_mac_address_pretty()` | `format_mac_addr_upper()` with stack buffer |
| `get_mac_address()` | `get_mac_address_into_buffer()` |
| `get_mac_address_pretty()` | `get_mac_address_pretty_into_buffer()` |

This is not an exhaustive list. Any function returning `std::string` that runs after `setup()` should be scrutinized.

**Example migration:**

```cpp
// Bad - heap allocation on every call
ESP_LOGD(TAG, "Data: %s", format_hex(data).c_str());

// Good - stack buffer, no heap allocation
char hex[64];  // Size appropriately for your data
ESP_LOGD(TAG, "Data: %s", format_hex_to(hex, data));
```

For formatting containers directly:

```cpp
// format_hex_to() has overloads for std::vector and std::array
std::vector<uint8_t> data = get_data();
char hex[256];
ESP_LOGD(TAG, "Received: %s", format_hex_to(hex, data));
```

For MAC addresses:

```cpp
char mac[MAC_ADDRESS_PRETTY_BUFFER_SIZE];
ESP_LOGD(TAG, "MAC: %s", format_mac_addr_upper(mac_bytes, mac));
```

For an unsigned integer, most significant byte first, without `snprintf`:

```cpp
uint32_t serial = 0x1A2B3C4D;
char hex[format_hex_size(sizeof(serial))];
format_hex_to(hex, serial);         // "1a2b3c4d"
format_hex_pretty_to(hex, serial);  // "1A2B3C4D", no separators
```

For parsing a number from text, `parse_number<T>()` (in `esphome/core/helpers.h`) takes an integer type or `float`
and returns an `optional<T>`, which is empty when the whole string is not a valid number in range. It accepts a
`StringRef` directly, such as an MQTT payload or a trigger's `StringRef` argument, so there is no need to call
`.c_str()` or convert to `std::string` first. Text up to 31 characters is parsed from a stack buffer without building a
`std::string`; longer text falls back to a temporary `std::string`:

```cpp
// payload is a StringRef
auto value = parse_number<float>(payload);
if (value.has_value())
  this->publish_state(*value);
```

The `StringRef` form is available in ESPHome 2027.1.0 and later (esphome/esphome#23788).

`StringRef` (`esphome/core/string_ref.h`) is a pointer and a length into text owned by someone else, such as an MQTT
payload or an entity's state. It reads like `std::string_view`: `c_str()`, `data()`, `size()`, `empty()`, `front()`,
`back()`, `[]` and `begin()`/`end()`, and it compares with `==` against a literal or another string. Read it without
copying; build a `std::string` only when the text must outlive the call.

A `StringRef` returned by an entity getter or by `App` points at a NUL-terminated string, so its `c_str()` can go
straight to `%s`. One made from a pointer and a length, such as an MQTT payload or a trigger argument, may not be
terminated, and an empty one in a generated API message holds a null pointer. When the source is not known, print with
`%.*s` and `size()`, and check `empty()` first, before printing it or calling `front()` or `back()`:

```cpp
// payload is a StringRef from a trigger argument
if (payload.empty())
  return;
ESP_LOGD(TAG, "Received %.*s", (int) payload.size(), payload.data());
if (payload.back() == '\n')
  this->handle_line_(payload);
```

`data()`, `front()` and `back()` are available in ESPHome 2027.1.0 and later (esphome/esphome#23974).

`StringRef` also has the read-only search and compare members of `std::string`: `find`, `rfind`, `find_first_of`,
`find_last_of`, `find_first_not_of`, `find_last_not_of`, `starts_with`, `ends_with`, `compare` and `at`. The `find`
members, `starts_with` and `ends_with` take a `StringRef`, a `std::string`, a C string or a single `char`, with the
same position defaults as `std::string`; `compare` takes the first three, also with a position and count, and `at`
takes a position. There are no `std::string_view` overloads. The `find` members return `std::string::npos` when
nothing is found, `starts_with` and `ends_with` return a `bool`, `compare` returns a negative, zero or positive `int`,
and `at` returns the character. The search and compare members never read past the end of the view, so they work on
text that is not NUL-terminated.
Code written for a `std::string` keeps working on a `StringRef` without a copy:

```cpp
// body is a StringRef
auto slash = body.rfind('/');
bool complete = body.ends_with("\r\n");
if (body.find_first_not_of(" \t") == std::string::npos)
  return;  // blank
```

`at()` and `compare()` never throw, because exceptions are off on the devices: `at()` is not bounds checked and, like
`operator[]`, needs `pos < size()`, and a `compare()` whose `pos` is past the end compares an empty string.

These members are available in ESPHome 2027.1.0 and later (esphome/esphome#24886).

#### STL container guidelines

Choose containers carefully on embedded systems:

1. **Compile-time-known sizes**: Use `std::array` instead of `std::vector` when size is known at compile time.

    ```cpp
    // Bad - generates STL realloc code
    std::vector<int> values;

    // Good - no dynamic allocation
    std::array<int, MAX_VALUES> values;
    ```

    Use `cg.add_define("MAX_VALUES", count)` to set the size from Python configuration.

1. **Fixed sizes with vector-like API**: Use `StaticVector` from `esphome/core/helpers.h` for compile-time fixed
   size with `push_back()` interface (no dynamic allocation).

    ```cpp
    // Bad - generates STL realloc code (_M_realloc_insert)
    std::vector<ServiceRecord> services;
    services.reserve(5);  // Still includes reallocation machinery

    // Good - compile-time fixed size, no dynamic allocation
    StaticVector<ServiceRecord, MAX_SERVICES> services;
    services.push_back(record1);
    ```

    A hub's list of child entities, listeners or triggers is the most common case: every `register_*()` call
    comes from code generation, so the count is known at build time. Declare the list with `SLOT_LIST` from
    `esphome/core/helpers.h`, and create its registration helper with `cg.slot_list()`, passing the hub
    component's `DOMAIN`. Each call of the helper reserves one slot for that hub and returns the register call;
    once every `to_code` has run, the define holds the largest count any one hub needs, so every instance of a
    `MULTI_CONF` hub fits. Whenever that domain is in the build the define exists, as 0 when nothing
    registered, so neither the list nor the code that walks it needs an `#ifdef`: a list of 0 takes no space,
    loops over it compile to nothing, and registering into a list of 0 fails to compile. Registrations past the
    count are dropped, so every registration must go through the helper.

    ```python
    # my_hub/__init__.py
    register_channel = cg.slot_list("MY_HUB_CHANNEL_COUNT", "register_channel", DOMAIN)


    # my_hub/binary_sensor.py
    async def to_code(config: ConfigType) -> None:
        var = await binary_sensor.new_binary_sensor(config)
        hub = await cg.get_variable(config[CONF_MY_HUB_ID])
        cg.add(register_channel(hub, var))
    ```

    ```cpp
    class MyHub : public Component {
     public:
      SLOT_LIST(MyHubChannel, channels_, register_channel, MY_HUB_CHANNEL_COUNT)

      void loop() override {
        for (auto *channel : this->channels_)
          channel->update();
      }
    };
    ```

    `SLOT_LIST` goes in a public section. It declares a protected `channels_` list and a public
    `register_channel()` that appends to it. The list is a `SlotList<T, N>`: a `StaticVector<T, N>`, or an empty
    list that takes no space when `N` is 0.

    - **`sub_*` helpers:** bind the helper to its hub to use it as their setter, for example
      `await sensors(CONF_TEMPERATURE, partial(register_channel, hub))` with `sensors = sensor.sub_sensors(config)`.
    - **Hand-written register method:** when registering takes more than a `push_back`, put
      `SLOT_LIST_REQUIRES(MY_HUB_CHANNEL_COUNT)` before the method and store the entries in a
      `[[no_unique_address]] SlotList<Entry, MY_HUB_CHANNEL_COUNT>` member. Keep the attribute, or an empty list
      still takes space. Register through `cg.slot_list()` as before.
    - **`#if` guards:** keep an `#if MY_HUB_CHANNEL_COUNT` only around code that needs a registered child's own
      component, such as its entity type.
    - **`cg.slot_counter()`:** use it instead when the C++ side adds itself to the list, or when the define
      gates more than the list. Its define is absent when nothing requested a slot.

1. **Runtime-known sizes**: Use `FixedVector` from `esphome/core/helpers.h` when the size is only known at runtime.

    ```cpp
    // Bad - generates STL realloc code
    std::vector<TxtRecord> txt_records;
    txt_records.reserve(5);

    // Good - single allocation, no reallocation machinery
    FixedVector<TxtRecord> txt_records;
    txt_records.init(record_count);
    ```

1. **Small datasets (1-16 elements)**: Use `std::vector` or `std::array` with simple structs instead of
   `std::map`/`std::set`/`std::unordered_map`.

    ```cpp
    // Bad - 2KB+ overhead for red-black tree/hash table
    std::map<std::string, int> small_lookup;

    // Good - simple struct with linear search
    struct LookupEntry {
      const char *key;
      int value;
    };
    std::vector<LookupEntry> small_lookup;
    ```

    Linear search on small datasets is often faster than hashing/tree overhead.

1. **Avoid `std::deque`**: It allocates in 512-byte blocks regardless of element size, guaranteeing at least 512 bytes
   of RAM usage immediately. This is a major source of crashes on memory-constrained devices.

1. **Queues**: Use a ring buffer from `esphome/core/helpers.h` instead of `std::queue` or `std::deque`.
   `StaticRingBuffer<T, N>` holds `N` elements inline, and `FixedRingBuffer<T>` allocates its capacity once with
   `init()`. Both have `push()`, `pop()`, `front()`, `size()`, `empty()`, `clear()` and iteration from oldest to newest;
   `push()` returns false when the buffer is full. `StaticRingBuffer` also has `push_front()`, for a queue that puts
   work back to run next (ESPHome 2026.12.0 and later, esphome/esphome#22262). To pass pointers between tasks, see
   [Queue slots outside the object](/architecture/overview/#queue-slots-outside-the-object).

    ```cpp
    // Good - one allocation in setup(), none after
    // In the class:
    FixedRingBuffer<uint8_t> rx_buffer_;

    // In setup():
    this->rx_buffer_.init(256);
    ```

    `FixedRingBuffer` also has `push_overwrite()`, which drops the oldest element when full, `capacity()`, `full()`
    and `free_space()`. For trivially copyable types it moves many elements at once:

    ```cpp
    // Store as many bytes as fit; returns how many were stored
    size_t stored = this->rx_buffer_.push(data, len);

    // Take up to sizeof(out) of the oldest bytes; returns how many were taken
    uint8_t out[64];
    size_t taken = this->rx_buffer_.pop(out, sizeof(out));
    ```

    The bulk `push()`, `pop()` and `free_space()` are available in ESPHome 2026.11.0 and later
    (esphome/esphome#21474). Neither buffer is thread safe.

1. **Byte buffers**: Avoid `std::vector<uint8_t>` unless the buffer needs to grow. Use `std::unique_ptr<uint8_t[]>`.

    ```cpp
    // Bad - STL overhead for simple byte buffer
    std::vector<uint8_t> buffer;
    buffer.resize(256);

    // Good - minimal overhead, single allocation
    std::unique_ptr<uint8_t[]> buffer = std::make_unique<uint8_t[]>(256);
    ```

**Prioritize optimization effort for:**

- Core components (API, network, logger)
- Widely-used components (mdns, wifi, ble)
- Components causing flash size complaints

Note: Avoiding heap allocation after `setup()` is always required regardless of component type. The prioritization above
is about the effort spent on container optimization (e.g., migrating from `std::vector` to `StaticVector`).

#### Registering a method as a callback

A subscriber registers one of its own methods with `bind_method<&MyComponent::method>(this)` from
`esphome/core/helpers.h`, instead of a lambda that repeats the callback's argument types:

```cpp
// Before: the subscriber copies the hub's signature, and breaks if it changes
parent->add_connect_state_callback(
    [this](StringRef ssid, std::span<const uint8_t, 6> bssid) { this->on_connect_state_(ssid, bssid); });

// After: only the handler's own signature matters
parent->add_connect_state_callback(bind_method<&MyComponent::on_connect_state_>(this));
```

It is one pointer, so a `Callback` stores it inline instead of on the heap, and it compiles to the same code as the
lambda. A callback manager still allocates its own list when callbacks are added. The handler gets each argument the way
the callback's signature passes it: a reference in the signature gives it the caller's object, a value gives it a copy.
The handler may be `protected`, since `&MyComponent::on_connect_state_` is written inside the class. When the handler
ignores the arguments, a generic lambda is shorter: `[this](auto &&...) { this->update(); }`. `bind_method` is available
in ESPHome 2027.1.0 and later (esphome/esphome#24454).

#### Single callback slots

A component that hands one subscriber (a listener, a filter) a pointer to call back stores it in an
`InstanceCallback<R(Args...)>` from `esphome/core/helpers.h` instead of writing its own `{instance, fn}` struct. It is
two words, an instance pointer and a plain function pointer, and it can return a value, so it also fits a filter that
answers `bool`. The subscriber fills it with `bind_method`:

```cpp
// In the hub
using AdvertisementFilter = InstanceCallback<bool(const RawAdvertisement &)>;
AdvertisementFilter filter_{};  // {} is "no subscriber"

if (this->filter_.is_set() && !this->filter_.invoke(adv))
  return;

// In the subscriber
hub->set_filter(bind_method<&MyComponent::accept_>(this));
```

A slot written `{}` is unset; check `is_set()` before `invoke()`. Always declare the member as `filter_{}`: the members
have no default initialisers, so a member written without `{}` holds indeterminate pointers, and `is_set()` can return
true. They are left out on purpose, so an array of slots (a `StaticVector` of listeners) is not zeroed in its
constructor, which would cost flash for every slot. For registrations that take any callable, use `Callback` or
`CallbackManager` with a `template<typename F>` setter instead. `InstanceCallback` is available in ESPHome 2027.1.0 and
later (esphome/esphome#23953).

#### Callbacks that are freed

`Callback<void(Args...)>` from `esphome/core/helpers.h` is two words. `Callback::create()` stores a callable that is at
most one pointer, trivially copyable and not `mutable` (a `[this]` lambda) inside the `Callback` itself, and copies
anything else to the heap, where it stays for the life of the device. That is right for a callback registered once
in `setup()`, but a callback made per operation (one per send, request or transfer) must be freed when the operation
ends.

Such an owner makes the callback with `create_boxed()` when it does not fit inline, and calls `free_if_boxed()` when it
is done. `free_if_boxed()` frees the heap copy and leaves the `Callback` unset; for an inline or unset callback it does
nothing, so the owner needs no flag of its own. `is_boxed()` tells the two apart.

```cpp
// In the owner
template<typename F> void send(const uint8_t *data, size_t len, F &&callback) {
  using Cb = Callback<void(bool)>;
  auto cb = Cb::fits_inline<F>() ? Cb::create(std::forward<F>(callback)) : Cb::create_boxed(std::forward<F>(callback));
  this->queue_(data, len, cb);
}

// When the operation completes
packet->callback.call(success);
packet->callback.free_if_boxed();
```

A per-operation callback that boxes allocates on every operation, so callers should capture only `this` and keep the
rest of their state in members. `is_boxed()` and `free_if_boxed()` are available in ESPHome 2027.1.0 and later
(esphome/esphome#24307); `free_boxed()` frees without unsetting and is kept for older code.

#### Constant data in flash on the ESP8266

On the ESP8266, `const` tables and string literals live in RAM unless they are marked `PROGMEM`; the other platforms
keep them in flash either way. Mark constant arrays `PROGMEM` and read them with `progmem_memcpy()` or
`progmem_read_byte()` from `esphome/core/hal.h`, which are a plain `memcpy` and dereference elsewhere, so no `#ifdef`
is needed.

A struct in flash cannot be read directly on the ESP8266: only aligned 32-bit reads work there, and the byte and
16-bit reads of its smaller fields fault. To read one whole table entry or config struct, use `progmem_load()`, which
works on every platform and takes any trivially copyable type with a default constructor. On the ESP8266 it returns a
copy; on the other platforms `PROGMEM` is ordinary memory, so it returns a `const` reference to the object itself and
copies nothing. Bind the result with `const auto &`:

```cpp
const auto &entry = progmem_load(&PRESETS[i]);
```

A helper that passes the result on returns `progmem_ref_t<T>`, which is `T` on the ESP8266 and `const T &` elsewhere:

```cpp
// Before
ThermostatPresetEntry ThermostatClimate::preset_entry_(uint8_t index) const {
  ThermostatPresetEntry entry;
  progmem_memcpy(&entry, &this->preset_config_[index], sizeof(entry));
  return entry;
}

// After
progmem_ref_t<ThermostatPresetEntry> ThermostatClimate::preset_entry_(uint8_t index) const {
  return progmem_load(&this->preset_config_[index]);
}
```

Bytes handed to a bus or to DMA must be in RAM, so copy the entry into a local first. Off the ESP8266 the reference
points into flash, which some chips cannot DMA from:

```cpp
const I2CRegValue entry = progmem_load(&table[i]);
```

Do not return `&table[i]` or a `const T *` to save the copy: callers would read through it directly and fault on the
ESP8266. Return `progmem_ref_t<T>` instead. `progmem_load()` is available in ESPHome 2027.1.0 and later
(esphome/esphome#23899).

#### String tables in flash

A fixed set of strings looked up by index, such as mode or state names, goes in a `PROGMEM_STRING_TABLE`. It packs
the strings into one blob, in flash on ESP8266 and in `.rodata` elsewhere, so nothing is copied to RAM and no pointer
table is kept:

```cpp
#include "esphome/core/progmem.h"

PROGMEM_STRING_TABLE(FanModeStrings, "AUTO", "LOW", "MEDIUM", "HIGH", "UNKNOWN");

// mode is a FanMode enum; a value past the end returns the last entry, the usual "unknown" text
ESP_LOGD(TAG, "Fan mode: %s", LOG_STR_ARG(FanModeStrings::get_log_str(mode)));
```

The index can be an enum or any integer type except `bool`, so it needs no cast. A value outside the table, including a
negative one or one above 255, returns the fallback, which is the last entry unless you pass another index or enum value
as the second argument. The fallback itself is not checked, so it must be inside the table. Declare the table at
namespace scope, such as just above the function that uses it; the macro defines a struct with template members, which a
function body cannot hold:

```cpp
enum Range : uint8_t { RANGE_DEFAULT, RANGE_2000, RANGE_5000, RANGE_10000 };

// RANGE_DEFAULT is 0, so entry 0 is its name and also the text for any value outside the table
PROGMEM_STRING_TABLE(RangeStrings, "default", "0-2000 ppm", "0-5000 ppm", "0-10000 ppm");

void MySensor::dump_config() {
  ESP_LOGCONFIG(TAG, "  Range: %s", LOG_STR_ARG(RangeStrings::get_log_str(this->range_, RANGE_DEFAULT)));
}
```

`get_log_str()` returns a `const LogString *` for logging and `get_progmem_str()` a `ProgmemStr` for code that reads flash
strings, such as ArduinoJson. A table holds up to 255 strings. While the strings total 255 bytes or less, each entry
has a one-byte offset; a larger table has no offset table and is walked at lookup time, which costs less flash than
wider offsets for the rarely read message tables that get this big.
`Name::MAX_LENGTH` is the longest string, which sizes a RAM copy on ESP8266 when the text goes to code that expects an
ordinary `const char *` rather than a flash string:

```cpp
char message[AlarmMessages::MAX_LENGTH + 1];
ESPHOME_strncpy_P(message, reinterpret_cast<const char *>(AlarmMessages::get_progmem_str(code)), sizeof(message));
```

A name that a device or Home Assistant sends arrives in RAM and is matched against the table with
`progmem_string_table_find()`, which returns the index of the matching string or `-1`:

```cpp
PROGMEM_STRING_TABLE(ColorModeNames, "onoff", "brightness", "white", "color_temp");

// value is what Home Assistant or the device sent, in RAM
const int16_t index = progmem_string_table_find<ColorModeNames>(value.c_str(), value.size());
if (index < 0) {
  ESP_LOGW(TAG, "Unknown color mode '%s'", value.c_str());
  return;
}
```

The lookup takes a pointer and a length rather than a `StringRef`, because `string_ref.h` includes `progmem.h`. It
walks the blob once whatever the table size, so it suits a name that arrives now and then, not a hot path.

### Saved settings on the ESP8266

A component that saves large values, or one value per configured entity, reserves them from its `to_code` with
`preferences.reserve_preferences()`: the count, the size of one value in bytes, and whether the value is saved to
flash, the same flag the component passes to `make_preference()` (the `storage:` option described under
[Persisting Component State](/architecture/components/advanced/#persisting-component-state)). Leave the flag out
for a component that calls `make_preference()` without an `in_flash` argument, which follows `restore_from_flash`.
On platforms with room to spare the call does nothing.

```python
from esphome import preferences

ZONE_SAVED_BYTES = 94  # sizeof(Polygon), pinned by a static_assert in polygon.h


async def to_code(config):
    ...
    preferences.reserve_preferences(
        len(zones), ZONE_SAVED_BYTES, preferences.is_in_flash(config[CONF_STORAGE])
    )
```

After all code generation the esp8266 component adds up every component's reservations, because the space is
shared and no component can judge its own share. Each value takes its size rounded up to 4-byte words plus one
checksum word, so a 94-byte value takes 25 words. RTC memory holds 110 words in two regions of 78 and 32 that a
single value cannot span, and the flash store holds 128 words with `restore_from_flash` or 64 without. The build
fails when the reserved values cannot fit in any order. It only warns once reservations spill past the first RTC
region, because the fit then depends on setup order, and saved values that do not reserve, such as a switch's
restore state, also use that space and are not counted.

### Helpers for raw device data

`esphome/core/helpers.h` has small helpers for the byte work that device protocols need. Use them instead of writing
the same bit and byte handling again in each component.

#### Checksums

Many serial and I2C devices end a frame with a simple checksum. These helpers cover the common kinds; most take a
pointer, a length and an optional starting value, while `crc32()` takes the running CRC first, in zlib's argument
order:

| Helper | Result |
| ------ | ------ |
| `sum_bytes(data, len, sum = 0)` | Sum of the bytes, kept to 8 bits |
| `sum16_bytes(data, len, sum = 0)` | Sum of the bytes, kept to 16 bits |
| `xor_bytes(data, len, init = 0)` | XOR of the bytes |
| `crc8()`, `crc16()`, `crc16be()` | CRCs with a choice of polynomial and bit order |
| `crc32(crc, data, len)` | Standard reflected CRC-32 (zlib-compatible); seed with 0, or with a previous return value to continue across chunks |

```cpp
// Before
uint8_t checksum = 0;
for (uint8_t i = 0; i < 5; i++)
  checksum ^= this->buffer_[i];

// After
const uint8_t checksum = xor_bytes(this->buffer_, 5);
```

Other checksums are built from these. An inverted XOR is `static_cast<uint8_t>(~xor_bytes(data, len))`, and
`dfplayer`'s negated 16-bit sum is `static_cast<uint16_t>(-sum16_bytes(buffer + 1, 6))`. Keep the cast: `~` and `-`
widen the result to `int`, so comparing it to a received byte without the cast always fails. Pass the starting value
to include bytes that are not next to the data, such as a header sent separately.

#### Writing integers into a buffer

Byte order is the most common mistake in device code: the datasheet says big-endian or little-endian, and a
hand-written row of shifts splits the value the other way round. Use the helper whose name matches the datasheet
instead. `put_be16()`, `put_be24()` and `put_be32()` write a value most significant byte first (big-endian),
`put_le16()` and `put_le32()` least significant byte first (little-endian). Each takes a pointer into an existing
buffer and returns the pointer just past the bytes it wrote:

```cpp
// Before
address[1] = (addr >> 8) & 0xFF;
address[2] = addr & 0xFF;
address[3] = (reg_cnt >> 8) & 0xFF;
address[4] = reg_cnt & 0xFF;

// After
put_be16(address + 1, addr);
put_be16(address + 3, reg_cnt);
```

The return value lets a frame be written in order without counting offsets, as in `p = put_be16(p, length);`. The
width is part of the name, not taken from the argument: each helper writes exactly that many bytes and drops any
higher bits, so `put_be16(p, x >> 8)` writes 2 bytes even when `x >> 8` is an `int`, and `put_be24()` drops the top
byte of its `uint32_t`. A signed value is written as two's complement. The functions are plain byte stores, so
the buffer does not need to be aligned. To go the other way, from bytes to a value, use `encode_uint16()`,
`encode_value<T>()` and `encode_value_le<T>()`.

#### Signed values of unusual widths

Sensors often report a signed value in a width that is not a C++ type, such as 12 or 24 bits. `sign_extend<BITS>()`
turns the low `BITS` bits of a `uint32_t` into an `int32_t`; any higher bits are ignored:

```cpp
// Before
int32_t raw = (int32_t) (raw_energy << 8) >> 8; /* Sign-extend */

// After
int32_t raw = sign_extend<24>(raw_energy);
```

`sign_extend<24>(0xFFFFFE)` is `-2`. `BITS` can be from 1 to 32, which is checked when the code compiles. It is
`constexpr`, so it also works in constants.

#### Nibbles and 12-bit values

Many chips pack two 4-bit fields into one byte, or split a 12-bit value into an 8-bit part and a nibble. Touch
controllers are a common case: each coordinate is 12 bits, and the low 4 bits of X and Y share one byte. Spelled out
as shifts and masks this is hard to read, so name the fields with `high_nibble()`, `low_nibble()` and
`encode_uint12()`:

```cpp
// Before
return {static_cast<uint8_t>(r[0] >> 4), static_cast<uint8_t>(r[0] & 0x0F),
        static_cast<uint16_t>(r[1] << 4 | r[3] >> 4), static_cast<uint16_t>(r[2] << 4 | (r[3] & 0x0F)), r[4]};

// After
return {
    .id = high_nibble(r[0]),
    .event = low_nibble(r[0]),
    .x = encode_uint12(r[1], high_nibble(r[3])),
    .y = encode_uint12(r[2], low_nibble(r[3])),
    .z = r[4],
};
```

`high_nibble(b)` is the top 4 bits of a byte and `low_nibble(b)` the bottom 4. `encode_uint12(high_bits, low_bits)`
puts 8 high bits above a 4-bit low part, ignoring anything above the low 4 bits of its second argument. When the
nibble holds the top 4 bits instead, use `encode_uint16(low_nibble(b0), b1)`. For a signed 12-bit field, combine it
with `sign_extend`: `sign_extend<12>(encode_uint12(msb, low_nibble(lsb)))`. All three are `constexpr` and available
in ESPHome 2026.12.0 and later (esphome/esphome#22760).

#### Setting or clearing register bits

`assign_bits(reg, mask, on)` sets the bits of `mask` in `reg` when `on` is true and clears them otherwise. It changes
`reg` in place:

```cpp
// Before
if (value) {
  this->output_mask_ |= (1 << pin);
} else {
  this->output_mask_ &= ~(1 << pin);
}

// After
assign_bits(this->output_mask_, 1 << pin, value);
```

The mask is converted to the register's type first. For a register wider than `int`, use an unsigned mask: a negative
`int` mask such as `1 << 31` is sign-extended, so it sets or clears the higher bits too. Write `1u << 31`,
or `1ULL << n` for a 64-bit register. `assign_bits()` is available in ESPHome
2026.11.0 and later (esphome/esphome#21184).

### Smart pointers shared between tasks

When one task replaces a `std::shared_ptr` or `std::weak_ptr` member while another task copies or locks it, use
`locked_copy()`, `locked_lock()`, `locked_replace()` and `locked_take()` (`esphome/core/helpers.h`) with one file-level
`Mutex` per component. Without the lock the copy is undefined: the assignment can free the old control block while the
other task still uses it.

```cpp
static Mutex pointer_lock;  // NOLINT(cppcoreguidelines-avoid-non-const-global-variables)

// Audio task
std::shared_ptr<ring_buffer::RingBuffer> buffer = locked_lock(pointer_lock, this->ring_buffer_);

// Main loop
locked_replace(pointer_lock, this->ring_buffer_, new_buffer);
```

- `locked_copy()` copies a `shared_ptr` or `weak_ptr`, and `locked_lock()` turns a `weak_ptr` into a `shared_ptr`.
- `locked_replace()` swaps in a new value, including `{}` to clear it. The new value is copied before the lock is
  taken, so a source that another task replaces must come from `locked_copy()` first.
- `locked_take()` clears the pointer and returns what it held, so a task can take a value under one lock.
- The old value is released after the lock, so a destructor that frees memory never runs while it is held.
- Reads on the task that is the only writer need no lock.
- Do not use `std::atomic<std::shared_ptr>` or a spinlock instead. libstdc++'s atomic spins with a yield, which never
  lets a preempted lower priority writer finish, and on chips without atomic instructions (ESP32-C3, C2) every count
  change takes a pthread mutex, which must not be taken with interrupts off.

The helpers are available in ESPHome 2027.1.0 and later (esphome/esphome#24717).

### Knowing when a TCP peer has acknowledged sent data

`Socket::all_sent_acked()` (`esphome/components/socket/socket.h`) says whether the peer has acknowledged everything
written to a socket: nothing is left unsent or waiting for an ACK. Poll it from the main loop after a write, and stop
at a fixed limit:

```cpp
// After a successful write: check every 100 ms, at most 8 times
this->ack_polls_ = 0;
this->set_interval(ACK_POLL_ID, 100, [this]() {
  if (this->sock_->all_sent_acked() || ++this->ack_polls_ >= 8)
    this->cancel_interval(ACK_POLL_ID);
});
```

For example, a sleepy Thread child can poll its parent after a write, so the peer's ACK arrives at once instead of a
whole `poll_period` later, and stop polling as soon as the ACK is in.

- **False when it cannot check.** It reads lwIP's state directly, which needs lwIP fast select and TCP/IP core locking.
  Without them, or for a socket that is not loop monitored (made with a `*_loop_monitored()` factory or
  `open(..., true)`), it returns `false`, so the caller stops at its own limit. The API sockets are monitored. The raw
  TCP sockets used on ESP8266 and RP2 always return `false`.
- **True is not proof of delivery.** It is also `true` when nothing on the socket can still be acknowledged: a socket
  that is not TCP, a listening socket, or a connection that is gone.
- **Always bound the wait.** A peer may never acknowledge.
- **Nothing to enable.** There is no build flag; code that never calls it costs nothing.

C code holding the lwIP core lock can call `esphome_lwip_tcp_all_acked(struct lwip_sock *sock)`
(`esphome/core/lwip_fast_select.h`), next to `esphome_lwip_set_nodelay()`. It returns `true` for a socket that is not a
live TCP connection (not TCP, listening, or gone), since nothing on it can still be acknowledged.

Both are available in ESPHome 2027.1.0 and later (esphome/esphome#24250).

### Gating optional features behind conditional compilation

ESPHome runs on devices with very limited RAM and flash. Every byte added to a base class, core component, or widely
used entity is paid by **every user**, on **every device**, whether they use the feature or not. Bloat is cumulative:
a 24 byte field here, a 200 byte method there, and over a few releases we have pushed users off the edge of what their
hardware can hold. This shows up as out of memory crashes, failed OTA updates on nearly full flash, and heap exhaustion
on devices that have been up for a long time.

**Rule of thumb:** if a new feature does not provide a clear, demonstrable benefit to the large majority of users of
the affected component, it must be gated behind a `USE_*` `#ifdef`. PRs that add such features without gating to base
entity classes, core components, or other widely used code paths will not be accepted until they are gated.

Exceptions are rare. Do not assume your feature qualifies; the default answer is "gate it."

Gating is a hard requirement, but it is not on its own a guarantee that the feature will be merged. The bar gets
higher as the user base for the feature gets smaller, and for truly niche features (those used by only a small
fraction of users) that touch base entity classes or shared component infrastructure, we also weigh the size of the
gated code path itself, the maintenance surface it introduces, and whether the same need could be met by a standalone
component, a lambda, or an external component.

We try to flag this concern early in review so contributors don't invest heavily in a direction we won't merge, but it
isn't always apparent right away, and we don't always have a good read on how many people will use a feature. PRs in
that gray area sometimes go stale because we can't reach a clear answer. The best way to avoid that is to ask in the
`#devs` channel on the [ESPHome Discord](https://esphome.io/chat) before writing the PR, so we can talk through the
design and gauge interest before code is written. When in doubt, gate aggressively and start the conversation early.

This applies with particular force to:

- **Base entity classes** (`Sensor`, `BinarySensor`, `Light`, `Switch`, `Climate`, `Cover`, `Fan`, and so on). Every
  entity instance carries the cost, so adding 16 bytes to `Sensor` multiplies across every sensor on every device.
- **Shared base classes** such as `Component`, `LightOutput`, `AddressableLight`, and similar infrastructure.
- **Core components** (`api`, `wifi`, `mdns`, `logger`, `network`).

**How to gate a feature:**

1. Add a plain `#define USE_*` line to `esphome/core/defines.h` (follow the alphabetical / surrounding pattern in
   that file). The checked-in `defines.h` deliberately defines every `USE_*` macro unconditionally so static analysis
   tools, IDEs, and `clangd` can resolve every guarded code path. **It is not consulted at firmware build time** —
   the comment at the top of the file says as much: the runtime build uses a separate, generated `defines.h` that
   contains only the macros the user's codegen actually emitted (via `cg.add_define()`). Adding your entry here makes
   the symbol visible to tooling without enabling it on real devices.
1. Set the define from the component's `to_code()` function only when the user actually configures the feature, e.g.
   `cg.add_define("USE_LIGHT_COLOR_TINT")` inside an `if config.get(CONF_COLOR_TINT) is not None:` branch (see the
   full Python example below). Use `cg.add_define()` for anything that changes the layout, size, or members of a
   header-visible class — it writes to the central defines header consumed by every translation unit, so the gated
   field exists or does not exist consistently across the whole build. Per-target `cg.add_build_flag("-D...")` is
   reserved for flags that don't affect header layout (e.g. tuning thresholds inside a `.cpp`), because if different
   translation units see the same class header with different `#ifdef` state you'll get silent ODR violations. If you
   need to set a CMake configure args for ESP-IDF or another `CMakeLists.txt`, use `cg.add_cmake_arg("NAME", "value")`.
1. Wrap the C++ fields, methods, and call sites in `#ifdef USE_LIGHT_COLOR_TINT` / `#endif`.

**Example, gating new fields on a base class** (hypothetical color tint overlay on `LightState`):

```cpp
class LightState : public EntityBase {
 public:
#ifdef USE_LIGHT_COLOR_TINT
  void set_color_tint(uint8_t r, uint8_t g, uint8_t b, uint8_t amount) {
    this->tint_r_ = r;
    this->tint_g_ = g;
    this->tint_b_ = b;
    this->tint_amount_ = amount;
  }
#endif
  void apply_output(Color &c) {
#ifdef USE_LIGHT_COLOR_TINT
    if (this->tint_amount_ > 0)
      c = c.blend(Color(this->tint_r_, this->tint_g_, this->tint_b_), this->tint_amount_);
#endif
    // ...remaining output processing...
  }

 protected:
#ifdef USE_LIGHT_COLOR_TINT
  uint8_t tint_r_{0};
  uint8_t tint_g_{0};
  uint8_t tint_b_{0};
  uint8_t tint_amount_{0};
#endif
};
```

```python
# components/light/__init__.py  (imports and CONF_COLOR_TINT / CONF_RED / CONF_GREEN /
# CONF_BLUE / CONF_AMOUNT constants omitted)
async def to_code(config):
    var = await light.new_light(config)
    if (tint := config.get(CONF_COLOR_TINT)) is not None:
        # Both cg.add_define() and the setter call live inside the same `if` block, so the
        # define is set exactly when the setter is called. If the user didn't configure the
        # tint, neither runs and the gated fields/methods don't exist in this build.
        cg.add_define("USE_LIGHT_COLOR_TINT")
        cg.add(var.set_color_tint(tint[CONF_RED], tint[CONF_GREEN], tint[CONF_BLUE], tint[CONF_AMOUNT]))
```

The setter only exists when the define is set, so calling it unconditionally — outside the `if` — would fail to
compile in builds that do not enable the feature.

Without the `#ifdef`, every `LightState` instance on every device carries the four bytes and the blend code in the
output path, even on the vast majority of configurations that never enable it.

**Why we enforce this:**

- **RAM is shared.** Wi-Fi, networking stacks, BLE on chips that have it, and the application all draw from the same
  heap. Unused features that occupy RAM reduce the contiguous block available for everything else and bring users
  closer to the fragmentation cliff described above.
- **Flash fills up.** Many supported chips ship with as little as 1 MB of flash, much of it consumed by the partition
  table and OTA slot. New code paths that 95% of users never use still cost flash for 100% of users.
- **The cost is invisible to the contributor.** A feature looks "free" if it compiles and the contributor's device
  still boots, but the contributor is not the one running it on a 1 MB ESP8266 with 30 sensors.
- **We cannot remove bloat after the fact.** Once a field exists on a public base class, removing it is a breaking
  change that requires the deprecation process documented below.

If you are unsure whether a feature clears the bar to remain ungated, gate it. Gating is cheap, removing is expensive.

### YAML language features are frozen

ESPHome plans to move its configuration files to yaml.rocks. Until that move is done, we do not accept new YAML
language features ([esphome/backlog#201](https://github.com/esphome/backlog/issues/201)):

- new YAML tags (ESPHome has `!include`, `!include_dir_*`, `!secret`, `!env_var`, `!lambda`, `!literal`, `!extend` and
  `!remove`)
- new behaviour in `packages:` or `substitutions:`, including new functions or filters for Jinja expressions
- new ways to merge, override or remove parts of a configuration

Bug fixes to the existing features are still welcome. This is only about how YAML files are read, included and
combined; a component's own configuration options are not affected.

Every feature of this kind would have to be carried over to yaml.rocks, and every tool that reads or edits
configurations, such as the device builder, has to handle it as well.

### Use of external libraries

In general, we try to avoid use of external libraries.

- If the component you're developing has a simple communication interface, please consider implementing it natively in
  ESPHome.
- Libraries which use hardware interfaces (I²C, for example), should be configured/wrapped to use ESPHome's own
  communication abstractions.
- Libraries which directly manipulate pins or don't do any I/O generally do not cause problems.
- Libraries which access/maintain a global variable/state (`Wire` is a good example) are likely to cause a problem
  because the component won't be modular. Put another way, this approach generally means that it's not possible to
  create multiple instances of the component for use within ESPHome.

### ESPHome-specific idiosyncrasies

#### Python

- Configuration keys (those that appear as keys in YAML):
  - Should be defined as constants--even if used only once--in the form `CONF_XYZ` where `XYZ` is the upper-case
      version of the YAML key. For example: `CONF_SUPERBUS_ID = "superbus_id"`
  - When used in only a single component, they should be defined within that component.
  - If a key is used in two or more components, it should be migrated to `esphome/components/const/__init__.py`.
  - If a key appears in three or more components, it **must** be migrated to `esphome/components/const/__init__.py` or CI checks will fail.
  - Many constants used in components are already defined in `esphome/const.py`; no new constants
      should be added there unless used in core code.
  - Create a separate PR if/when you wish to move a constant into `esphome/components/const/__init__.py`.
  - The option names of a model's image input, `CONF_FRAME_HEIGHT`, `CONF_FRAME_WIDTH`, `CONF_INPUT_ORDER`,
      `CONF_MEAN` and `CONF_STD`, are in `esphome/components/const/__init__.py`. Import them from
      `esphome.components.const`. They are available in ESPHome 2027.1.0 and later (esphome/esphome#24799).
- Every component's `__init__.py` **must** define `DOMAIN = "<name>"`, where `<name>` is the component's folder name,
  or CI checks will fail. Use `DOMAIN` (or `from esphome.components.<name> import DOMAIN as <NAME>_DOMAIN` from another
  component) instead of repeating the component name as a string, for example `CORE.data[DOMAIN]`.
- Keep a component's code generation state in a `@dataclass` under `CORE.data[DOMAIN]`, and read it through a getter
  made by `core_data_accessor()` instead of writing the getter by hand. The getter creates the entry on first use, and
  `CORE.data` is cleared between runs:

  ```python
  from dataclasses import dataclass, field

  from esphome.core import core_data_accessor


  @dataclass
  class MyComponentData:
      sources: list[str] = field(default_factory=list)


  _get_data = core_data_accessor(DOMAIN, MyComponentData)
  ```

  The factory can also be a container type, such as `core_data_accessor(DOMAIN, set[str])`. It is available in
  ESPHome 2026.12.0 and later (esphome/esphome#23603).
- Create and register a component in `to_code` with `var = await cg.new_component(config)` instead of
  `cg.new_Pvariable()` followed by `cg.register_component()`; further arguments go to the constructor. See
  [Code generation](/architecture/components/#code-generation) (ESPHome 2027.1.0 and later, esphome/esphome#23782).
- Read the target's framework version with `CORE.framework_version`, a `cv.Version` that sits next to
  `CORE.target_platform` and `CORE.target_framework`, instead of `CORE.data[KEY_CORE][KEY_FRAMEWORK_VERSION]`
  (ESPHome 2026.12.0 and later, esphome/esphome#22881). For example:
  `if CORE.framework_version >= cv.Version(3, 2, 0):`
- Using `AUTO_LOAD` to load main platform components (`sensor`, `binary_sensor`, `switch`, etc.) is not permitted.
- Use Python's walrus operator for optional config gathering, except for boolean values. For example:
  `sensor_config := config.get(CONF_SENSOR)`

#### C++

- Components **must** use the provided abstractions like `sensor`, `switch`, etc. and should inherit from either
  `Component` or `PollingComponent`.
- Components should **not** directly access other components -- for example, to publish to MQTT topics.
- Use of `static` variables within component/platform classes is not permitted, as this is likely to cause problems
  when multiple instances of the component/platform are created.
- Components are required to dump their configuration using `ESP_LOGCONFIG` in the `dump_config()` method. This method
  is used **exclusively** to **print values** determined during `setup()` -- nothing more.
- For time tracking, use `App.get_loop_component_start_time()` rather than `millis()`. Hardware time reads are slow
  and repeated calls from multiple components degrades loop performance. The cached loop start time is sufficient for
  most timing needs. For work that may run at most once per interval, use `RateLimiter` (see
  [Quick rule of thumb](/architecture/components/advanced/#quick-rule-of-thumb)).

    > [!WARNING]
    > **Time Caching**
    >
    > The time is cached at the start of each loop iteration. For long-running operations, you may need to call
    > `millis()` to get fresh values. However, if your code runs long enough to need fresh time readings, consider
    > breaking it into smaller operations to avoid blocking the main loop.

- Code in `loop()`, `update()` and `setup()` **must not block**. Because ESPHome uses a single-threaded loop for all
  components, if your component blocks, it will delay the whole loop, negatively impacting other components. This can
  result in a variety of problems such as network connections being lost. As such:
  - Avoid using methods such as `delay()` and note that **delays longer than 10 ms are not permitted**.
  - If your code **must** wait for something to happen (for example, your sensor requires hundreds of milliseconds to
      initialize and/or take a reading), then you'll need to implement a state machine to facilitate this. For example,
      your code can send the "take reading" command, return, and, when the next iteration of `loop()` or `update()` is
      called, it then attempts to read back the measurement from the sensor.
    - `loop()` is called every 16 ms (assuming no other components delay this, which may occasionally happen).
    - `update()` is called at an interval defined in the user configuration for the component, but note that this
          method is only available for [`PollingComponent`](https://esphome.io/api/classesphome_1_1_polling_component).
  - For any [`Component`](https://esphome.io/api/classesphome_1_1_component) (which is nearly everything), the
      well-known `set_timeout` method is also available; this can be a handy alternative to implementing a state
      machine.
  - ESPHome warns in the log when a component holds the loop for too long; see
      [The Loop Blocking Warning](/architecture/components/advanced#the-loop-blocking-warning) for how the warning
      works and the narrow case where `UnavoidableBlockingScope` may be used.

#### Components/platforms and entities

- Components/platforms should pass data from hardware directly through to the respective entities presented in the
  front end (Home Assistant, MQTT, web, etc.). If the raw data requires grooming, this should be left to the user to do
  by way of the various types of filters available
  ([sensor](https://esphome.io/components/sensor/#sensor-filters),
  [binary sensor](https://esphome.io/components/binary_sensor/#binary-sensor-filters),
  [text sensor](https://esphome.io/components/text_sensor/#text-sensor-filters)).
- Components/platforms should facilitate the creation of entities only when there is a corresponding hardware feature
  which the entity may control. Put another way, in general, do not introduce platforms which allow tuning
  component/platform behavior when there is no corresponding feature implemented in the hardware the
  component/platform is for.

#### General

- All entities must be *optional* in the configuration.
- Avoid "hard-coding" values -- use constants instead. In particular:
  - Any literal string used more than once should be defined as a constant.
  - Constants should be used in C++ as much as possible to aid with readability. For example, it's easier to
      understand code which refers to registers using constants instead of "hard-coded" values.
- Implementations for new devices should contain reference links for the datasheet and/or other sample
  implementations.
- Comments in code should be used as appropriate:
  - Comments which explain some complexity or provide a brief summary of what a class, method, etc. is doing are
      generally helpful and encouraged.
  - Single lines of commented code may be useful from time to time (for example, to call out something which was
      deliberately omitted for some reason) but should generally be avoided.
  - **PRs which include large blocks of commented-out code will not be accepted.**
- ESPHome uses a unified formatting tool for all source files (but this tool can be difficult to install).
  When creating a new PR in GitHub, be sure to check the [GitHub Actions](/contributing/submitting-your-work#automated-checks)
  output to see what formatting needs to be changed and what potential problems are detected.
- Please test your changes :)

> [!NOTE]
> For testing, you can use [external components](https://esphome.io/components/external_components).

Please be sure your work is consistent with the standards outlined above before
[submitting your work for integration into ESPHome](/contributing/submitting-your-work).

## Public API and Breaking Changes

Understanding what constitutes ESPHome's "public API" is crucial for maintaining backward compatibility and
managing user expectations. This section covers both C++ and Python APIs, and how to handle breaking changes.

### What is Considered Public C++ API?

"Documented" means documented on [esphome.io](https://esphome.io) or
[developers.esphome.io](https://developers.esphome.io). A comment, docstring or Doxygen note in the source code does
not make a member documented.

#### Core and Base Entity Classes

For core functionality (anything in `esphome/core/`) and the base entity classes (`Component`, `EntityBase`, `Sensor`,
`BinarySensor`, `Switch`, etc.), **every `public` C++ member is public API**. Many external components inherit from
or call these classes, so they form the contract everything else builds on.

- **Public API**: every `public` method or member in `esphome/core/` and the base entity classes
- **Internal Implementation**: `protected` and `private` members

The platform components count as core: `esp32`, `esp8266`, `rp2`, `libretiny` (with `bk72xx`, `rtl87xx` and
`ln882x`), `nrf52`, `zephyr` and `host`. Every other component builds on them, so their `public` C++ members and the
Python helpers other components call (such as `esp32.add_idf_sdkconfig_option()`) are public API, documented or not.
A new helper in core or a platform component that other components call is new public API: add it in its own PR,
shaped so every existing site doing the same thing can use it, and convert those sites in a follow-up PR. A helper a
component uses only inside itself is not covered.

Changing or removing one needs a 6-month `ESPDEPRECATED` window, or, when a clean break is unavoidable, a
**Developer breaking change** with a migration note in the PR description.

#### Components, Including Those With a Global Accessor

For individual components (sensors, switches, displays, etc.), **only documented members are public API**. This
includes components that expose a global accessor (`global_wifi_component`, `global_api_server`,
`global_preferences`, ...): being reachable through a global pointer does not make a member stable.

- **Public API**: methods, actions and behavior documented on esphome.io or developers.esphome.io. Changing one is a
  breaking change.
- **Undocumented API**: every other `public` member that is meant to be called at run time, by lambdas, other
  components or helper classes. It may change or be removed with the **Undocumented C++ API change** box ticked;
  no deprecation is required.
- **Code generation only**: a `public` member that exists solely for code generation to call (a configuration setter
  that `to_code` emits) and is not meant to be called at run time. Changing it needs neither box.
- **Internal Implementation**: `protected` and `private` members.

> [!NOTE]
> **Example**
>
> ```cpp
> // In esphome/components/wifi/wifi_component.h
> class WiFiComponent : public Component {
>  public:
>   bool is_connected() const;          // PUBLIC API - documented on the esphome.io wifi page
>   bool is_ap_active() const;          // PUBLIC API - documented on the esphome.io wifi page
>   void set_sta(const WiFiAP &ap);     // PUBLIC API - documented on developers.esphome.io (wifi)
>   void start_scanning();              // UNDOCUMENTED - may change with the checkbox ticked
>   void set_reboot_timeout(uint32_t);  // CODE GENERATION ONLY - no box needed
>
>  protected:
>   bool connected_;                    // INTERNAL - can change
> };
>
> extern WiFiComponent *global_wifi_component;
> ```
>
> Changing `is_connected()` is a breaking change, because lambdas on esphome.io call it as
> `wifi::global_wifi_component->is_connected()` and `id(wifi_id).is_connected()`, and so is changing `set_sta()`,
> which the wifi page on this site documents. `start_scanning()` is documented on neither site, so a PR may change it
> by ticking **Undocumented C++ API change**. `set_reboot_timeout()` is only called by code
> generation, so changing it needs neither box.

#### Which PR Template Box to Tick

- **Developer breaking change**: a change to public API as defined above, including marking a class `final` (see
  [Marking leaf classes as `final`](#marking-leaf-classes-as-final)). Not for build changes that leave every
  documented call working.
- **Undocumented C++ API change**: a change to an undocumented `public` member that lambda users or external
  components may depend on. Not for `protected` or `private` members, or for pure additions.
- Code that has not been in a release yet needs neither box, and neither does a member only code generation calls.
- A change to a documented member also updates its esphome.io or developers.esphome.io page in the same release, so
  published examples keep compiling.

### What Constitutes a C++ Breaking Change?

A breaking change is any change to public API (see above) that could cause existing external components or
configurations to stop compiling or behaving correctly. Breaking changes must be:

1. **Documented** in the PR description (which generates release notes)
1. **Justified** with clear reasoning for why the change is necessary
1. **Accompanied** by deprecation warnings when possible (for gradual migration)

#### C++ Breaking Changes Include

- Changing the signature of a documented method, or of a `public` method in core, a platform component or a base
  entity class
- Removing a documented method, or a `public` method from core, a platform component or a base entity class
- Changing the behavior of a documented feature in an incompatible way
- Renaming public classes or methods from core, platform components or base entity classes
- Changing virtual method signatures that components override
- Changing the inheritance hierarchy of core, platform component or base classes

#### Not C++ Breaking Changes

- Refactoring internal implementation details
- Changing `protected` or `private` members
- Changing or removing undocumented `public` members of a component other than a platform component, including one
  with a global accessor (tick **Undocumented C++ API change** instead)
- Adding new public methods (as long as they don't conflict with existing usage)
- Adding new optional parameters with default values
- Adding new virtual methods with default implementations

### C++ User Expectations

> [!WARNING]
> **Use at Your Own Risk**
>
> Users are free to call any `public` C++ method from lambdas and external components, but only documented methods
> are guaranteed to stay stable. Undocumented `public` methods of a component, including one reached through a global
> accessor, may change or be removed in any release.
>
> For core, the platform components and base entity classes, all `public` members are considered stable API.

### C++ Deprecation Process

When you need to make a C++ breaking change:

1. **Migrate all in-tree usage to the new API first.** Update every caller in the ESPHome repository (core,
   components, tests) to use the new pattern before any deprecation warning is added. Marking something deprecated
   while internal callers still use it produces a stream of warnings from our own codebase, which drowns out the
   warnings users actually need to see, churns across dev cycles, and erodes the signal that deprecation warnings
   are supposed to carry.
1. **Add the deprecation warning** using compile-time warnings or runtime logs (when possible; see compatibility
   window note), only after step 1 is complete and the codebase is clean.
1. **Maintain the old behavior** alongside the new for 6 months when possible (note: for C++ changes, maintaining
   backward compatibility is not always possible, especially for signature changes or refactorings).
1. **Document the migration path** in the PR description (which generates release notes) and code comments.

> [!NOTE]
> **Should I mark something deprecated in one PR and migrate callers later?**
>
> No. Migrate every in-tree caller to the new API in the same PR, or in PRs that land before the deprecation PR.
> The deprecation warning should not fire on any code we ship. This is especially important when a migration may
> span multiple dev cycles; if the codebase is left to migrate itself gradually, the warnings linger across
> releases and the cleanup tends to stall.
>
> This rule applies to in-tree code only. External components and user configurations are exactly who the
> deprecation warning is for, and the 6-month compatibility window gives them time to react.

> [!NOTE]
> **C++ Compatibility Window**
>
> ESPHome aims to maintain backward compatibility for 6 months when possible. However, some C++ breaking changes
> cannot maintain backward compatibility:
>
> - **Signature changes**: Changes to virtual method signatures, template parameters, or function signatures
> - **Deep refactorings**: Architectural changes that affect the class hierarchy or design patterns
> - **Resource constraints**: When the old design uses excessive RAM/flash and requires a complete redesign
>
> In these cases, a clean break is necessary. Skip the deprecation warning and clearly document the breaking change
> with migration examples in the PR description.

```cpp
// Example: Deprecating a method
// Remove before 2026.6.0
class MySensor : public Component {
 public:
  // New method
  void set_filter_mode(FilterMode mode) { this->filter_mode_ = mode; }

  // Deprecated method - kept for backward compatibility
  // ESPDEPRECATED(message, when_deprecated)
  //   message: Description of what to use instead and when it will be removed
  //   when_deprecated: Version when the deprecation was added (not when it will be removed)
  ESPDEPRECATED("Use set_filter_mode() instead. Will be removed in ESPHome 2026.6.0", "2025.12.0")
  void set_mode(int mode) { this->set_filter_mode(static_cast<FilterMode>(mode)); }

 protected:
  FilterMode filter_mode_;
};
```

### What is Considered Public Python API?

The Python side of ESPHome handles configuration validation and C++ code generation. Understanding what constitutes
the public Python API is important for maintaining compatibility with user configurations and external components.

#### Configuration Schema

**All configuration options documented at [esphome.io](https://esphome.io)** are considered part of the public Python
API. This includes:

- **Configuration keys**: Any YAML key that appears in documentation (e.g., `update_interval`, `pin`, `name`)
- **Configuration validators**: Expected types, ranges, and validation behavior for config values
- **Configuration structure**: Nesting requirements, required vs optional keys
- **Platform names**: The names used to reference components (e.g., `sensor.dht`, `switch.gpio`)

#### Schema-driven UI hints (`visibility`)

Some configuration keys are valid YAML but a poor fit for a visual editor (the dashboard's
add-component form, the section editor, third-party schema-driven tooling, …). ESPHome's
`cv.Optional` and `cv.Required` accept a single opt-in `visibility=` keyword argument backed by
the `cv.Visibility` `StrEnum` that lets the field's author decide how editors should render it.
The kwarg is **purely advisory** — it doesn't affect validation in any way; ESPHome itself
ignores it at runtime — it just flows through the schema dump
(`script/build_language_schema.py`) so downstream consumers can act on it.

| Value | Semantics | Use when |
| --- | --- | --- |
| *(unset, the default)* | Render the field on the editor's main form. | The field is normal config — the user genuinely wants to see it. |
| `cv.Visibility.ADVANCED` | Render the field, but tuck it under the editor's "advanced settings" disclosure. | The default is right for ~all users; power users can still tune the YAML directly without crowding the form. |
| `cv.Visibility.YAML_ONLY` | Never render the field in a visual editor. | The knob is dangerous to expose in a UI even as advanced — a casual click could break boot or otherwise misconfigure the component. |

The values are points along a single axis of strictness:
`YAML_ONLY` > `ADVANCED` > *unset*. The single-axis shape encodes "yaml-only is strictly stronger
than advanced" at the type level — there's no way to ask for both at once, and no way to set a
contradictory state.

> [!NOTE]
> **Visibility kwarg in practice**
>
> ```python
> # Field belongs on the editor's "advanced settings" section
> cv.Optional(CONF_FOO, default=42, visibility=cv.Visibility.ADVANCED): cv.int_
>
> # Field never shows in a visual editor — YAML escape hatch
> # stays available for the rare power-user override.
> cv.Optional(CONF_BAR, visibility=cv.Visibility.YAML_ONLY): cv.string
>
> # Required accepts the same kwarg for symmetry. Use it
> # cautiously: hiding a Required field behind an advanced
> # disclosure can let users submit with the field unfilled.
> cv.Required(CONF_BAZ, visibility=cv.Visibility.ADVANCED): cv.boolean
> ```

For helpers that produce schemas behind a function call (like `cv.polling_component_schema`), prefer
adding an opt-in kwarg to the helper so callers stay declarative — for example,
`polling_component_schema` exposes `visibility=` so a time-platform call site can opt the inherited
`update_interval` into the advanced section without affecting sensors and other polling components.

##### Cascading

A stricter parent forces every descendant at least as strict. Schema consumers (the device-builder
catalog generator and similar) walk the parent chain when computing the *effective* visibility for
each field — a child can only ever be **stricter** than its parent, never more visible:

- A NESTED block marked `ADVANCED` puts every inner field under the same disclosure. An inner field
  with no `visibility` setting still ends up in the "advanced" section because the parent is.
- A NESTED block marked `YAML_ONLY` hides every descendant — otherwise the editor would render an
  unrooted control with no surrounding context to interpret it.
- An inner field marked `YAML_ONLY` under an `ADVANCED` parent stays hidden — the strictness
  ordering is monotonic.

The schema marker itself is per-field as the author wrote it; the cascade is a consumer concern,
not a mutation of the schema. This keeps the dump faithful to what's at each call site.

When in doubt:

- Don't set `visibility`. The default keeps the field on the main form, which is the right answer
  for the long tail of normal config keys.
- Reach for `Visibility.ADVANCED` when the field is *valid* but you'd be answering the user's
  question with a question if you led with it ("How often should I sync time?" — they don't know,
  the default is fine).
- Reach for `Visibility.YAML_ONLY` only when surfacing the field in a UI is actively unsafe.
  `setup_priority` is the canonical example: it exists on every component (via
  `core.COMPONENT_SCHEMA`'s extends), the default is correct in essentially every case, and a
  visual editor putting "Setup Priority" on every component's Advanced section is a foot-gun even
  there.

Adding a `visibility` value to an existing field is **not** a breaking change for YAML users — the
YAML still validates the same way. It can be a meaningful change for a visual editor, though, so
coordinate with downstream catalog consumers (e.g. esphome/device-builder) before flipping a
previously-shown field to `Visibility.YAML_ONLY`.

#### Sensitive field marker (`cv.sensitive`)

`cv.sensitive` is a sibling to `visibility`: another opt-in, advisory marker an author attaches to a
schema field that flows through to tooling without changing validation. It flags a field as holding
a secret — a password, encryption key, PSK, or token — so that frontends mask the input and
ESPHome's config dump redacts the value.

Wrap any validator in `cv.sensitive(...)`; the inner validator does all the actual validation (it
defaults to `cv.string`). The wrapper only tags the *result*: a validated `str` comes back as a
`SensitiveStr` marker subclass so `esphome config` can conceal it. Non-string results and
already-tagged values pass through unchanged, which keeps nested or repeated applications
idempotent.

> [!NOTE]
> **Sensitive marker in practice**
>
> ```python
> import esphome.config_validation as cv
>
> # Plainest form — validate as a string, mark it sensitive.
> cv.Optional(CONF_PASSWORD): cv.sensitive()
>
> # Any inner validator works; validation behavior is unchanged.
> cv.Optional(CONF_PASSWORD): cv.sensitive(cv.string_strict)
> cv.Required(CONF_KEY): cv.sensitive(validate_encryption_key)
>
> # Composes with other wrappers such as cv.templatable.
> cv.Optional(CONF_PASSWORD): cv.sensitive(cv.templatable(cv.string))
> ```

`esphome config` redacts sensitive values by default, wrapping them in ANSI conceal codes (rendered
as literal `\033[8m…\033[28m` text that downstream parsers such as device-builder understand). Pass
`--show-secrets` to print the real values. A value sourced from a `!secret` tag keeps its `!secret`
rendering instead of being concealed, so the dump still reflects how the user wrote it.

Until every secret-bearing field is migrated, ESPHome also runs a substring fallback: validators
that *aren't* wrapped still get masked when their key matches a known fragment (`password`, `token`,
`api_key`, `psk`, …). This is a safety net for unmigrated and third-party schemas, and it logs a
warning naming the field. Prefer the explicit marker — the heuristic is slated for removal in
2026.12.0.

Adding `cv.sensitive` to an existing field is **not** a breaking change for YAML users: validation
is identical, only the dump and editor presentation change.

#### Python Functions and Classes

Unlike C++, most Python code in ESPHome is **internal implementation** unless explicitly documented:

- **Public API**: Only functions and classes documented in developer documentation or explicitly intended for use by
  external components, plus the helpers of `esphome/core/` and the platform components that other components call
- **Internal Implementation**: All other Python code, even if not prefixed with underscore

> [!NOTE]
> **Python API Example**
>
> ```python
> # In esphome/components/my_component/__init__.py
> import esphome.codegen as cg
> import esphome.config_validation as cv
> from esphome.const import CONF_ID
>
> DOMAIN = "my_component"
>
> # PUBLIC - documented configuration schema
> CONF_CUSTOM_PARAM = "custom_param"
>
> CONFIG_SCHEMA = cv.Schema({
>     cv.GenerateID(): cv.declare_id(MyComponent),
>     cv.Required(CONF_CUSTOM_PARAM): cv.int_,  # PUBLIC - documented config key
> })
>
> async def to_code(config):
>     # INTERNAL - can change implementation
>     var = cg.new_Pvariable(config[CONF_ID])
>     cg.add(var.set_custom_param(config[CONF_CUSTOM_PARAM]))
> ```

### What Constitutes a Python Breaking Change?

A Python breaking change is any modification that could cause existing user YAML configurations or external components
to stop working.

#### Python Breaking Changes Include

- Removing a documented configuration key
- Renaming a documented configuration key
- Changing validation requirements (e.g., making optional key required, tightening accepted value ranges)
- Changing default values in ways that alter behavior
- Removing a platform or component
- Changing the generated C++ code in ways that break documented C++ API
- Changing configuration inheritance (e.g., removing schema extensions)
- Removing, renaming or changing the signature of a public Python function or class (see
  [Python Functions and Classes](#python-functions-and-classes))

#### Not Python Breaking Changes

- Refactoring internal Python functions
- Changing how code generation works internally (as long as output behavior is preserved)
- Renaming internal Python variables or helper functions
- Optimizing configuration validation (as long as validation behavior is unchanged)
- Adding new optional configuration keys
- Adding new components or platforms

### Python User Expectations

> [!WARNING]
> **External Components**
>
> External components that rely on ESPHome's Python implementation may break between releases. Documented
> configuration schemas, documented Python API and the helpers of `esphome/core/` and the platform components that
> other components call are stable API. Other Python code is internal implementation and may change at any time.

### Python Deprecation Process

When you need to make a Python breaking change:

1. **Add a deprecation warning** during configuration validation
1. **Maintain backward compatibility** for 6 months when possible
1. **Document the migration path** clearly in warnings and the PR description (which generates release notes)
1. **Update all examples** in esphome.io to use the new configuration format

> [!NOTE]
> **Python Compatibility Window**
>
> ESPHome aims to maintain backward compatibility for Python/configuration changes for 6 months. Python changes
> are generally easier to maintain backward compatibility for compared to C++, so deprecation periods should be
> provided whenever possible.

```python
# Example: Deprecating a configuration key
import logging
_LOGGER = logging.getLogger(__name__)

CONF_OLD_KEY = "old_key"
CONF_NEW_KEY = "new_key"

def validate_config(config):
    if CONF_OLD_KEY in config:
        _LOGGER.warning(
            "'%s' is deprecated and will be removed in ESPHome 2026.6.0. "
            "Please use '%s' instead. "
            "See migration guide: https://developers.esphome.io/blog/...",
            CONF_OLD_KEY,
            CONF_NEW_KEY
        )
        # Provide automatic migration
        if CONF_NEW_KEY not in config:
            config[CONF_NEW_KEY] = config[CONF_OLD_KEY]
    return config

# During deprecation period (6 months) - keep both keys
CONFIG_SCHEMA = cv.Schema({
    cv.Optional(CONF_OLD_KEY): cv.string,  # Still accepted but deprecated
    cv.Optional(CONF_NEW_KEY): cv.string,
}).add_extra(validate_config)

# After deprecation period - remove old key and make cv.invalid to give clear error
# CONFIG_SCHEMA = cv.Schema({
#     cv.Optional(CONF_OLD_KEY): cv.invalid(
#         f"'{CONF_OLD_KEY}' has been replaced by '{CONF_NEW_KEY}'"
#     ),
#     cv.Required(CONF_NEW_KEY): cv.string,
# })
```

```python
# Example: Deprecating a configuration key with value transformation (based on ethernet component)
import logging
_LOGGER = logging.getLogger(__name__)

CONF_OLD_MODE = "clk_mode"
CONF_CLK = "clk"
CONF_MODE = "mode"
CONF_PIN = "pin"

# Map old values to new format
OLD_MODE_MAPPING = {
    "GPIO0_IN": ("CLK_EXT_IN", 0),
    "GPIO0_OUT": ("CLK_OUT", 0),
    "GPIO16_OUT": ("CLK_OUT", 16),
    "GPIO17_OUT": ("CLK_OUT", 17),
}

CLK_SCHEMA = cv.Schema({
    cv.Required(CONF_MODE): cv.enum({"CLK_EXT_IN", "CLK_OUT"}, upper=True),
    cv.Required(CONF_PIN): cv.int_,
})

def validate_config(config):
    # Remove before 2026.6.0
    if CONF_OLD_MODE in config:
        _LOGGER.warning(
            "The 'clk_mode' option is deprecated and will be removed in ESPHome 2026.6.0. "
            "Please update your configuration to use 'clk' instead."
        )
        mode_info = OLD_MODE_MAPPING[config[CONF_OLD_MODE]]
        config[CONF_CLK] = {CONF_MODE: mode_info[0], CONF_PIN: mode_info[1]}
        del config[CONF_OLD_MODE]
    elif CONF_CLK not in config:
        raise cv.Invalid("'clk' is a required option for this component.")
    return config

CONFIG_SCHEMA = cv.All(
    cv.Schema({
        cv.Optional(CONF_OLD_MODE): cv.enum(OLD_MODE_MAPPING, upper=True),  # Deprecated
        cv.Optional(CONF_CLK): CLK_SCHEMA,  # New format
    }),
    validate_config
)
```

> [!TIP]
> **Deprecation Best Practices**
>
> - Always include a "Remove before YYYY.MM.0" comment at the deprecation site
> - Calculate the removal date as 6 months from the deprecation merge date
> - Include in the warning message:
>   - What is deprecated
>   - What to use instead
>   - When it will be removed (version number)
>   - A link to migration documentation (blog post or developers docs, if applicable)
>   - For external components: guidance to report to component author
> - Provide automatic migration when possible
> - Keep the old behavior working during the deprecation period

> [!NOTE]
> **When to Write a Blog Post**
>
> Blog posts are required for:
>
> - **Significant architectural changes** (e.g., changes to the build system, code generation, or core runtime)
> - **Changes to core functions** that affect multiple components
> - **Significant changes to core entity classes** (`Component`, `Sensor`, `BinarySensor`, `Switch`, etc.)
> - **Breaking changes that affect many users** or external components
>
> For simple component changes, the PR description is usually sufficient. The PR description will be used to
> generate release notes, so ensure it includes clear migration instructions for any breaking changes.
>
> Blog posts should be submitted to the [developers.esphome.io](https://github.com/esphome/developers.esphome.io)
> repository in the `src/content/docs/blog/` directory, under a `YYYY/MM/DD/` folder matching the post's date.

### Breaking Changes Checklist

Before making a breaking change (C++ or Python), ensure you:

- [ ] Have a clear justification for why the change is necessary (e.g., excessive RAM usage, architectural improvement)
- [ ] Have explored non-breaking alternatives
- [ ] Added deprecation warnings in the current release (if possible)
- [ ] Documented the migration path clearly in the PR description
- [ ] Included migration instructions in the PR description (they will be used to generate release notes)
- [ ] Updated all internal usage to the new API
- [ ] Updated esphome.io examples and documentation
- [ ] Tested that existing configurations still work (for deprecations)
- [ ] Considered the impact on external components
- [ ] Written a blog post (if the change affects core functions, core entity classes, or represents a significant architectural change)

### PR Description Template for Breaking Changes

When submitting a PR with breaking changes, structure your description to include:

1. **Summary Section** - High-level overview of the change and migration timeline
1. **Justification** - Why the breaking change is necessary (RAM savings, architectural improvement, etc.)
1. **Breaking Changes Section** - Clear statement of what will break and when
1. **Migration Guide** - Concrete before/after examples for each affected use case:
   - YAML lambda examples
   - C++ external component examples
   - Common patterns (callbacks, logging, comparisons, etc.)
1. **Timeline** - Specific version when deprecated code will be removed
1. **Backward Compatibility** - What still works during the deprecation period
1. **Components Updated** - List of components already migrated (if applicable)

> [!NOTE]
> **Breaking Change with Deprecation Period**
>
> See [PR #11623](https://github.com/esphome/esphome/pull/11623) - `select` refactor to index-based operations:
>
> - Clearly documents the 6-month migration window
> - Provides concrete before/after code examples
> - Lists all affected components
> - Explains the resource constraint justification (28-32 bytes RAM per instance)
> - Shows deprecation warnings users will see
> - Includes migration patterns for YAML, C++, callbacks, and logging
> - Maintains backward compatibility during deprecation period

> [!NOTE]
> **Clean Break (No Deprecation)**
>
> See [PR #11466](https://github.com/esphome/esphome/pull/11466) - `climate` migration to `FiniteSetMask`:
>
> - **Why no deprecation:** Changing from `std::set<EnumType>` to `FiniteSetMask<T>` requires signature changes
>   that cannot maintain backward compatibility
> - Clear justification: ~440 bytes heap + significant flash savings per climate entity
> - Comprehensive migration guide with before/after examples
> - Mechanical find-replace patterns for external components
> - Quantified benefits: Flash, heap, and O(1) vs O(log n) performance improvements
> - Should have a blog post (affects core entity class)
> - All existing YAML configurations continue to work (C++ API change only)

## Running CI checks locally

The lint checks run as git hooks on every commit. `script/setup`, from
[Setting up a development environment](/contributing/development-environment/), installs them using
[prek](https://prek.j178.dev/). To run the same checks over the whole tree, with the virtual environment activated:

```bash
prek run --all-files
```

This covers Ruff, Ruff's formatter, pyupgrade, yamllint, clang-format, pylint and `script/ci-custom.py`, the same
set the lint jobs in CI run.

The remaining CI jobs are separate commands:

```bash
# C++ static analysis over the files you changed, headers included; the first run downloads the toolchains it needs
script/clang-tidy --changed --all-headers

# Python unit tests
pytest tests/unit_tests

# Build a component's test configurations; see the component tests page for -e config and the platform options
script/test_build_components -e compile -c <component>
```

The last one is described in more detail under
[Component/platform test configurations](/architecture/ci/component_tests#running-the-tests).

On Windows, run `script/setup.bat` instead of `script/setup`, and invoke the scripts through Python, since PowerShell
cannot execute them directly and `script/test_build_components` is a symlink to the `.py` file:

```powershell
python script/clang-tidy --changed --all-headers
python script/test_build_components.py -e compile -c <component>
```

The `ghcr.io/esphome/esphome-lint` Docker image and the `script/quicklint` and `script/fulltest` wrappers it ran
have been retired. The last image, 2025.4.2, ships Python 3.11, which cannot parse the current scripts.
