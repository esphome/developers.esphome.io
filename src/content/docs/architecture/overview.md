---
title: "Architectural Overview"
---

ESPHome itself uses two languages: Python and C++.

As you may already know:

- The Python side of ESPHome reads a YAML configuration file, validates it and transforms it into a custom firmware
  which includes only the code needed to perform as defined in the configuration file.
- The C++ part of the codebase is what's actually running on the microcontroller; this is called the "runtime". This
  part of the codebase should first set up the communication interface to a sensor/component/etc. and then communicate
  with the ESPHome core via the defined interfaces (like `Sensor`, `BinarySensor` and `Switch`, among others).

## Directory structure

ESPHome's directory structure looks like this:

```text
esphome
├── __main__.py
├── automation.py
├── codegen.py
├── config_validation.py
├── components
│   ├── __init__.py
│   ├── dht12
│   │   ├── __init__.py
│   │   ├── dht12.cpp
│   │   ├── dht12.h
│   │   ├── sensor.py
│   ├── restart
│   │   ├── __init__.py
│   │   ├── restart_switch.cpp
│   │   ├── restart_switch.h
│   │   ├── switch.py
│  ...
├── tests
│   ├── components
│   │   ├── dht12
│   │   │   ├── common.yaml
│   │   │   ├── test.esp32-ard.yaml
│   │   │   ├── test.esp32-c3-ard.yaml
│   │   │   ├── test.esp32-c3-idf.yaml
│   │   │   ├── test.esp32-idf.yaml
│   │   │   ├── test.esp8266-ard.yaml
│   │   │   ├── test.rp2040-ard.yaml
│  ...
```

All components are in the "components" directory. Each component is in its own subdirectory which contains the Python
code (`.py`) and the C++ code (`.h` and `.cpp`).

In the "tests" directory, a second "components" directory contains configuration files (`.yaml`) used to perform test
builds of each component. It's structured similarly to the "components" directory mentioned above, with subdirectories
for each component.

Consider a YAML configuration file containing the following:

```yaml
hello1:

sensor:
  - platform: hello2
```

In both cases, ESPHome will automatically look for corresponding entries in the "components" directory and find the
directory with the given name. In this example, the first entry causes ESPHome to look for the
`esphome/components/hello1/__init__.py` file and the second entry tells ESPHome to look for
`esphome/components/hello2/sensor.py` or `esphome/components/hello2/sensor/__init__.py`.

Let's leave the content of those files for [the next section](#config-validation), but for now you should also know
that, whenever a component is loaded, all the C++ source files in the directory of the component are automatically
copied into the generated PlatformIO project. All you need to do is add the C++ source files in the component's directory
and the ESPHome core will copy them with no additional code required by the component developer.

## Config validation

The first task ESPHome performs is to read and validate the provided YAML configuration file. ESPHome has a powerful
"config validation" mechanism for this purpose. Each component defines a config schema which is used to validate the
provided configuration file.

To do this, all ESPHome Python modules that can be configured by the user define a special variable named
`CONFIG_SCHEMA`. An example of such a schema is shown below:

```python
import esphome.config_validation as cv

CONF_MY_REQUIRED_KEY = 'my_required_key'
CONF_MY_OPTIONAL_KEY = 'my_optional_key'

CONFIG_SCHEMA = cv.Schema({
  cv.Required(CONF_MY_REQUIRED_KEY): cv.string,
  cv.Optional(CONF_MY_OPTIONAL_KEY, default=10): cv.int_,
}).extend(cv.COMPONENT_SCHEMA)
```

This variable is automatically loaded by the ESPHome core and is used to validate the provided configuration. The
underlying system ESPHome uses for this is [Voluptuous](https://github.com/alecthomas/voluptuous). How validation works
is out of scope for this guide; the easiest way to learn is to look at how similar components validate user input.

A few notes on validation:

- ESPHome puts a lot of effort into **strict validation**. All validation methods should be as strict as possible and
  detect incorrect user input at the validation stage, mitigating compiler warnings and/or errors.
- All default values should be defined in the schema -- not in C++ codebase.
- Prefer naming configuration keys in a way which is descriptive instead of short. Put another way, if the meaning of a
  key is not immediately obvious, don't be afraid to use `long_but_descriptive_keys`. There is no reason to use
  obscure shorthand. As an example, `scrn_btn_inpt` is indeed shorter but more difficult to understand, particularly
  for new users; do not name keys and variables in this way.

## Code generation

The last step the Python codebase performs is called *code generation*. This runs only after the user input has been
successfully validated.

As you may know, ESPHome "converts" the user's YAML configuration into C++ code (you can see the generated code under
`<NODE_NAME>/src/main.cpp`). Each component must define its own `to_code` method that "converts" the user input to
C++ code.

This method is also automatically loaded and invoked by the ESPHome core. Here's an example of such a method:

```python
import esphome.codegen as cg

async def to_code(config):
    var = await cg.new_component(config)

    cg.add(var.set_my_required_key(config[CONF_MY_REQUIRED_KEY]))
```

The details of ESPHome code generation is out-of-scope for this document. However, ESPHome's code generation is 99%
syntactic sugar - and (again) it's probably best to study similar components and just copy what they do.

There's one important concept for the `to_code` method: coroutines with `await`.

The problem that necessitates coroutines is this: in ESPHome, components can declare (via `cg.Pvariable`) and access
variables (`cg.get_variable()`) -- but sometimes, when one part of the codebase requests a variable, it has not been
declared yet because the code for the component creating the variable has not yet run.

To allow for ID references, ESPHome uses so-called `coroutines`. When you see an `await` statement in a `to_code`
method, ESPHome will call the provided method and, if that method needs to wait for a variable to be declared first,
`await` will wait until that variable has been declared. After that, `await` returns and the method will execute on
the next line.

Next, there's a special method - `cg.add` - that you will often use. `cg.add()` performs a very simple task: Any
C++ declared in the parentheses of `cg.add()` will be added to the generated code. Note that, if you do not call
"add" to insert a piece of code explicitly, it will not be added to the `main.cpp` file!

### Generated functions

`cg.static_function(name, return_type, parameters, body, add_global_=None)` emits
`static <return_type> <name>(<parameters>) { <body> }` and returns an expression naming the function, for use as a
template argument or a function pointer. The declaration goes with the other globals, so the function can be named at
once; the body goes after the user includes, where every id is in scope. `body` is a list of C++ statements.

```python
fn = cg.static_function("esphome__my_script__fn", cg.void, [(cg.int32, "x")], ["ESP_LOGD(\"main\", \"x=%d\", x);"])
```

`add_global_` is a callable that takes the declaration statement in place of `cg.add_global`, for a declaration that
must come before a global emitted earlier, such as `late.global_slot.add` for a `LatePvariable` (below).

### Objects whose class is known later

`cg.Pvariable` and `cg.new_Pvariable` need the object's class up front. Sometimes the class depends on code that is only
generated afterwards, while that code must already refer to the object. A script, for example, can be a
`FunctionScript` templated on a generated function when all of its actions are inline (a queued one is a
`FunctionPointerScript` given the function in its constructor), and otherwise is the class of its mode (such as
`SingleScript` or `QueueingScript`) with an `Automation`. A script with inline actions still keeps an `Automation`
when it has a manual automation id, or when another script with the same mode and parameter types needs one. Which
class it gets is only known after its actions are built, and those actions can execute or stop the script itself.

`cg.LatePvariable(id_)` registers the variable at once and reserves its place in the globals and in `setup()`:

- `var` is the variable, used like the result of `cg.new_Pvariable` (method calls, `cg.get_variable()` elsewhere,
  lambdas) before the class is known.
- `id` is the ID; its `type` is the class so far, and the final one after `define()`.
- `global_slot.add(statement)` puts a global declaration in its place. The place is filled in order and `define()`
  adds the variable to it, so call `global_slot.add()` before `define()` for a declaration the variable needs.
- `define(type_, *args)` creates it in its place as `type_`, the final class with any template arguments already
  applied (`Final.template(cg.int32)`), passing `args` to its constructor.

Abridged from the script component (esphome/esphome#22037, on the helpers of esphome/esphome#23309), where `template`
holds the script's parameter types. `automation.plan_automation()` builds the actions first; `plan.direct` says whether
it can run as a function (every action inline and no manual automation id), and the caller then emits them either as
one function (`plan.run_function()`) or as an `Automation` on the script (`plan.build()`):

```python
id_ = conf[CONF_ID].copy()
id_.type = id_.type.template(template)  # e.g. script::SingleScript<int>
late = cg.LatePvariable(id_)
cg.add(late.var.set_name(cg.LogStringLiteral(id_.id)))
...
plan = await automation.plan_automation(func_args, conf)
script_class = late.id.type  # the mode's class unless direct; the shared-mode check is left out here
ctor_args = []
if not plan.direct:
    plan.build(late.var)
else:
    # The function is declared in the script's place, so the class can name it
    fn = plan.run_function(late.var, late.global_slot.add)
    # All inline, e.g. SingleMode<FunctionBody<int>, int>
    mode_class = MODES[conf[CONF_MODE]][1].template(FunctionBody.template(template), *template)
    if conf[CONF_MODE] == CONF_QUEUED:
        # One class for all queued scripts, given fn as a constructor argument
        script_class = FunctionPointerScript.template(mode_class, *template)
        ctor_args = [fn]
    else:
        script_class = FunctionScript.template(mode_class, fn, *template)
late.define(script_class, *ctor_args)
```

Use `cg.new_Pvariable` whenever the class is known when the object is created; use `cg.LatePvariable` only when it is
not. Every `LatePvariable` must be defined, and code in `setup()` may only use its pointer, not the object, before its
place there.

`cg.LatePvariable` and the `add_global_` argument of `cg.static_function` are available in ESPHome 2027.1.0 and later
(esphome/esphome#23309); `cg.static_function` itself is available since 2026.10.0.

### Static buffers

A buffer whose size comes from the configuration belongs in static memory (BSS), not on the heap.
`cg.static_buffer(owner, type_, size)` emits `static <type_> <name>[<size>];` and returns it, ready to pass to the
constructor:

```python
size = config[CONF_MAX_PACKET_SIZE]
rx_buffer = cg.static_buffer(config[CONF_ID], cg.uint8, size)
var = cg.new_Pvariable(config[CONF_ID], rx_buffer, size)  # MyComponent(uint8_t *buffer, size_t size)
```

`owner` is the ID of the component the buffer belongs to. The name is made from it, unique against every configured
id, and follows the placement new storage convention, so `esphome analyze-memory` lists the buffer under the owner's
component as `storage for <owner>_buffer`. A second buffer for the same owner is `<owner>_buffer_2`, and so on.

A buffer that used to be allocated with `RAMAllocator`, which places it in PSRAM when the board has it, should stay
there. Pass `psram=True`: builds with PSRAM enabled (`psram:` configured and not disabled) then get a
`psram_buffer<type_>(size)` call (`esphome/core/helpers.h`) instead of a static buffer, which allocates `size` elements
with `RAMAllocator` and zeroes them, so both paths start all zero. The component needs no PSRAM code of its own:

```python
buffer = cg.static_buffer(config[CONF_ID], cg.uint8, size, psram=True)
cg.add(var.set_buffer(buffer))
```

The call allocates each time it runs, so pass the result once. It returns `nullptr` when the allocation fails, so check
the pointer in `setup()` and mark the component failed.

Two more things cover the common cases without casts or hand-built strings:

- `align=4` emits `alignas(4)`, for a byte buffer that DMA or a word copy reads, so the C++ keeps a `uint8_t *`. With
  `psram=True` the heap allocation guarantees no more than 4, so a larger `align` is rejected.
- `size` may be a C++ expression. `Class.static_("member")` renders `ns::Class::member`, for a `static constexpr`
  constant. For a `static constexpr` function, call the result; its arguments go through `safe_exp`:

```python
size = MyComponent.static_("frame_size")(config[CONF_MODEL])
buffer = cg.static_buffer(config[CONF_ID], cg.uint8, size, align=4)
```

### Word-only buffers

The original ESP32 keeps its spare instruction RAM (IRAM) in a separate bank. A normal `malloc()` never uses it,
because that memory allows only aligned 32-bit loads and stores: an 8-bit or 16-bit access crashes with
`LoadStoreError`. On a typical build 23 KB to 53 KB of it is unused. A buffer that the code only ever reads and writes
one whole 32-bit word at a time can live there and leave that much DRAM free. The other ESP32 variants share one RAM
pool for code and data, so their spare IRAM is already normal heap.

`cg.word_only_buffer(owner, words)` returns a `uint32_t *` buffer of `words` words, all zero. On the original ESP32 it
comes from the 32-bit-only IRAM heap, or from internal DRAM when that heap is full. On every other target it is the
same static buffer that `cg.static_buffer(owner, cg.uint32, words)` gives. With `psram=True`, a build with PSRAM enabled
gets a PSRAM buffer instead, as with `cg.static_buffer()`. `words` is a Python `int` of at least 1; anything else is a
code generation error:

```python
buffer = cg.word_only_buffer(config[CONF_ID], words)
cg.add(var.set_buffer(buffer))
```

On the original ESP32, and for a PSRAM buffer, the returned expression allocates each time it runs, so pass it to one
setter only. It is `nullptr` when the allocation fails: check it in `setup()` and mark the component failed.
`cg.word_only_heap_used(psram=...)` returns `True` when the buffer comes from `word_only_alloc()`, that is, on the
original ESP32 unless it is a PSRAM buffer.

In C++, `word_only_alloc<T>(count)` and `word_only_calloc(words)` (`esphome/core/word_access.h`) allocate the same
memory directly: `count` zeroed `uint32_t` or pointer elements, from the 32-bit-only IRAM heap first on the original
ESP32, from the IRAM left after the code first on the ESP8266 (see
[Word-only memory on the ESP8266](#word-only-memory-on-the-esp8266)), and with plain `malloc()` elsewhere. They also
return `nullptr` when the heap is full. The memory is never freed, on any platform: allocate it once, in `setup()`,
and keep it for the whole run.

```cpp
#include "esphome/core/word_access.h"

void MyComponent::setup() {
  this->slots_ = word_only_alloc<Item *>(SLOT_COUNT);
  if (this->slots_ == nullptr) {
    this->mark_failed();
    return;
  }
}
```

Access the `uint32_t` data in a word-only buffer only through these helpers. The compiler may turn a plain
`buffer[i] & 0xFF` into a byte load, and a plain loop into `memcpy()` or `memset()`. Only a slot that holds a pointer
may also be read or written directly, as one whole pointer:

- `word_load(ptr)` and `word_store(ptr, value)` read and write one 32-bit word. On Xtensa each is a single `l32i` or
  `s32i` in inline assembly, so the compiler can never split it into smaller accesses or merge it with others.
- `word_copy(dst, src, words)` copies whole words in either direction between the buffer and ordinary RAM, which may
  hold any type but must be aligned to 4 bytes.

```cpp
word_store(&this->buffer_[i], value);
uint32_t value = word_load(&this->buffer_[i]);
```

Never use `memcpy()`, `memset()`, string functions or a byte pointer on the buffer, because they may access single
bytes. Never hand it to DMA, and never pass it to SDK or library code, which may read it byte by byte.

These helpers are available in ESPHome 2027.1.0 and later (esphome/esphome#24548).

### Static lists

A list of objects whose count codegen knows (one entry per configured sensor, valve or address) is a
`StaticFixedVector<T>` (`esphome/core/helpers.h`) backed by `cg.static_storage(owner, type_, count)`, instead of a
`FixedVector<T>` that allocates its array at setup. The storage is raw and aligned, so `push_back` and `emplace_back`
build the elements in place, and it is never freed. Both refuse to go past the capacity: `push_back` ignores the
value and `emplace_back` returns `nullptr`:

```python
storage = cg.static_storage(config[CONF_ID], SensorSource, len(config[CONF_SOURCES]))
cg.add(var.set_source_storage(storage))
```

```cpp
void set_source_storage(std::span<SensorSource> storage) { this->sources_.init(storage); }
```

`init()` is called once, before any element is added, and the capacity is at most 65535.

The storage is named like a static buffer, so `esphome analyze-memory` counts it under the owner. A count of 0 gives an
empty span and no storage. A list that only ever exists once per configuration can instead be a `StaticVector<T, N>`
sized by a codegen define.

### Features that need spare IRAM

On the original ESP32, the instruction RAM (IRAM) left after the code is a heap that allows only aligned 32-bit access.
`word_only_alloc()` and `word_only_calloc()` (`esphome/core/word_access.h`) take memory from it first, and from DRAM
when it is full. Some data can move there only with extra code that copies it in and out a word at a time. That code
is worth it only when the data really lands in IRAM; when the IRAM is full, the data ends up in DRAM anyway and the
copies buy nothing. `cg.word_only_feature()` turns such a feature on only when the linked firmware has the free IRAM
for it.

In `to_code`, ask for a define and say how much memory the feature allocates, as `count` blocks of `nbytes` bytes
each:

```python
# USE_MY_COMPONENT_WORD_ONLY_POOL only when 32 blocks of 84 bytes fit in the free IRAM
cg.word_only_feature("USE_MY_COMPONENT_WORD_ONLY_POOL", 84, count=32)
# Memory the component always takes from the same heap, whatever the decision
cg.word_only_reserve(132, count=2)
```

- `cg.word_only_feature(define, nbytes, *, count=1, min_count=None, psram=False)` asks for `define`. Calls for the
  same define add up.
- Pass `min_count` when the feature is still worth it with only part of its blocks in IRAM. It is then on when that
  many blocks fit, and the blocks that do not fit go to DRAM. Without it, or when it is larger than `count`, every
  block must fit. When several calls share a define, their minimums add up as well:

  ```python
  # On when at least 8 of the 32 blocks fit
  cg.word_only_feature("USE_MY_COMPONENT_WORD_ONLY_POOL", 84, count=32, min_count=8)
  ```

- `cg.word_only_reserve(nbytes, *, count=1, psram=False)` counts memory that is always allocated from this heap, so
  the features are only granted what is left. `cg.word_only_buffer()`, which creates one buffer in this heap that is
  never freed, counts it this way itself, so its size (in 32-bit words) must be a plain `int` too.
- `nbytes`, `count` and, when given, `min_count` must be plain, non-negative `int` values, worked out in Python.
  Anything else fails at code generation, on every platform.
- Pass `psram=True` when the data goes to PSRAM on boards that have it. When PSRAM is enabled, the feature is then
  never on and the reserved memory is not counted.

On the C++ side, include `esphome/core/word_only_features.h` and test the define. The gated code copies its data
with `word_copy(dst, src, words)`, which copies whole words in either direction between the word-only memory and
ordinary RAM. The RAM side may hold any type but must be aligned to 4 bytes. `word_only_calloc()` and `word_copy()`
take their size in 32-bit words, not bytes, and `word_only_alloc<T>()` takes a number of elements. The blocks are
allocated once and reused, never freed:

```cpp
#include "esphome/core/word_only_features.h"
#ifdef USE_MY_COMPONENT_WORD_ONLY_POOL
#include "esphome/core/word_access.h"
#endif

struct alignas(4) Event {
  static constexpr size_t WORDS = 21;  // 84 bytes
  uint8_t data[84];
};

#ifdef USE_MY_COMPONENT_WORD_ONLY_POOL
  // In setup(): the 32 blocks, kept for the whole run
  for (auto &block : this->blocks_) {
    block = word_only_calloc(Event::WORDS);
    if (block == nullptr) {
      this->mark_failed();  // both heaps are full
      return;
    }
  }
  // Store an event in a free block
  word_copy(this->blocks_[i], &event, Event::WORDS);
  // ... later, on the main loop
  word_copy(&event, this->blocks_[i], Event::WORDS);
#else
  // the ordinary path, with the data in DRAM
#endif
```

Code may access the word-only memory only through these helpers or as whole `uint32_t` values and pointers. Never use
`memcpy()`, `memset()`, string functions or a byte pointer on it, never hand it to DMA, and never pass it to SDK or
library code. Add the define to `esphome/core/defines.h` too, so static analysis compiles the gated code.

How the build decides:

- It applies only to native ESP-IDF builds for the original ESP32. On other variants and other platforms, and in
  PlatformIO builds, the define is never set.
- After linking, the build reads the free IRAM from the ELF file. The reserved memory and a 2 KB margin for the
  heap's own data come first. Then each feature is turned on, in the order it was requested, if it still fits. A
  feature that does not fit is off, and a later, smaller one can still be on. With `min_count`, only that part has to
  fit; a feature that fits partly takes all the IRAM left, so later ones are off.
- Each block counts its size (at least 12 bytes), plus 12 bytes when heap poisoning is enabled and 4 when heap task
  tracking is enabled. The heap rounds that up to its next size class, in steps of up to 1/8 of the size, or up to
  1/16 when more than about 16 KB of IRAM is free. A 4 byte heap header comes on top.
- When a decision differs from the one the code was compiled with, the build rewrites the header and runs again.
  Only the files that include `word_only_features.h` are compiled again. The next build starts from the stored
  decisions, so it does not repeat this.
- If the ELF file cannot be read, every feature is off and the build shows a warning. The build fails only when
  the linker symbols that mark the free IRAM are missing or have two different values.
- A feature that is off costs nothing: its define is not set, so the gated code is not compiled.
- In testing mode (CI), the define is always on for the original ESP32 with native ESP-IDF, so CI compiles the gated
  code.

The gated code must run from flash, not from IRAM (no `IRAM_ATTR`), so turning it on does not shrink the free IRAM it
was granted. The build log shows every decision on one line:

```text
INFO Word-only IRAM: 23116 B free after code, 712 B reserved, 2048 B margin; USE_ESP32_BLE_WORD_ONLY_EVENTS on (7656 B)
```

The word-only allocator, `word_copy()` and `cg.word_only_buffer()` (esphome/esphome#24548), and
`cg.word_only_feature()` and `cg.word_only_reserve()` (esphome/esphome#24557), are available in ESPHome 2027.1.0 and
later. `min_count` was added in the same release (esphome/esphome#24739).

## Runtime

At this point, the Python part of the codebase has completed its work. Let's move on and discuss the C++ part of
components.

Most components consist of two primary parts/steps:

- Setup Phase
- Run Phase

When you create a new component, your new component will inherit from the
[`Component`](https://esphome.io/api/classesphome_1_1_component) class. This class has a special `setup()` method that
will be called once to set up the component. At the time the `setup()` method is called, all the setters generated by
the Python codebase have already run and the all fields are set for your class.

The `setup()` method should set up the communication interface for the component and check if communication works (and,
if not, it should call `mark_failed()`).

Again, look at examples of other components to learn more.

The next method that will be called with your component is `loop()` (or `update()` for a
[`PollingComponent`](https://esphome.io/api/classesphome_1_1_polling_component). These methods should retrieve the
latest data from your component and publish them with the provided methods.

Finally, your component must have a `dump_config` method that prints the complete user configuration.

### Word-only memory on the ESP8266

The ESP8266 has spare instruction RAM (IRAM) after the code, usually a few kilobytes. Its SDK gives no way
to allocate it, and it allows only aligned 32-bit loads and stores: an 8-bit or 16-bit access crashes with
`LoadStoreError`. `word_only_calloc(words)` (`esphome/core/word_access.h`) works the same way as
[on the original ESP32](#word-only-buffers): it returns `words` zeroed 32-bit words from the spare IRAM, and from
DRAM with `malloc()` when the request does not fit. It returns `nullptr` when DRAM is full too, when `words` is 0,
or when the size in bytes does not fit a `size_t`. This works in native and PlatformIO builds.

```cpp
#include "esphome/core/word_access.h"

void MyComponent::setup() {
  this->buffer_ = static_cast<uint32_t *>(word_only_calloc(WORDS));
  if (this->buffer_ == nullptr) {
    this->mark_failed();
    return;
  }
}
```

As on every platform, the memory is never freed: allocate it once, in `setup()`, and never call `free()` on it,
even when it came from DRAM.

The ESP8266 differs in these ways:

- Each request takes the next free part of the spare IRAM, and that part cannot be given back.
- The spare IRAM starts at the end of the code and ends where the IRAM ends, before the flash cache, which a build
  check keeps clear.
- When the Arduino core's own IRAM heap is enabled (`MMU_IRAM_HEAP`), that heap already uses this memory, and
  `word_only_calloc()` takes its zeroed block from `malloc()` instead.
- `word_only_iram_free()` returns how many bytes of spare IRAM are still free, for example to log in `dump_config()`.
  It is always 0 on other platforms and with `MMU_IRAM_HEAP`, where it does not mean that the IRAM is full.

Code must access the buffer only as whole 32-bit words, on every path, because the same code runs whether the buffer
is in IRAM or DRAM. Use `word_load()`, `word_store()` and `word_copy()`, and follow the rules in
[Word-only buffers](#word-only-buffers).

This is available in ESPHome 2027.1.0 and later (esphome/esphome#24553).

### Threading

Almost everything runs only on the main loop, one thing at a time: `setup()`, `loop()`, `update()`, scheduler
callbacks, automations, and every entity and its traits, none of which is thread-safe. The scheduler is how code on
another task or in a network callback gets work onto the loop, and a component's `setup()` or `loop()` is never called
from outside the loop. RP2's lwIP callbacks run in a low-priority interrupt that the scheduler supports, so they use
`defer()` like any other network callback. A hardware interrupt handler (ISR) must not call the scheduler: it records
the work and calls `enable_loop_soon_any_context()`, and the component does the work in `loop()`.

Options such as a fan's preset modes or a select's options are usually set during setup, and when they change later (a
Home Assistant select receiving new options, for example) that happens on the loop too. Code on another task or in a
network callback hands its change to the main loop through the scheduler with `defer()`.

The web server is the model to follow. Its request handlers run outside the main loop on every platform: on the ESP-IDF
HTTP server's task on ESP32, and from the async TCP library's task or network callbacks on ESP8266, RP2040 and
LibreTiny. A handler fills a `*Call` (`FanCall`, `NumberCall` and so on), which is a plain value, and defers
`call.perform()`, so the entity only changes on the main loop. Filling the call only reads the entity off the loop (its
options, or its current state for a toggle), which is accepted because only the loop changes it. Component code
therefore needs no locks or revalidation against an entity changing under a pending call, whether from another task or
from a callback that runs inside `perform()`. The one exception: a call that stores an index into options a runtime
setter can replace (such as `Fan::set_supported_preset_modes()`) checks that index before `perform()` applies it.

### Queue slots outside the object

`LockFreeQueue<T, SIZE>` (`esphome/core/lock_free_queue.h`) passes pointers between two tasks, or from an interrupt to
the main loop, with exactly one producer and one consumer. `EventPool<T, SIZE>` (`esphome/core/event_pool.h`) hands out
reusable objects for such a queue. Give the pool one object less than the queue's `SIZE`, because the queue always
keeps one slot empty; with more, `push()` can fail and the object is lost to the pool.

On the original ESP32, the spare instruction RAM (IRAM) allows only aligned 32-bit access and a normal `malloc()`
never uses it. Both classes can keep their memory there: slot arrays come from `word_only_alloc()` and pooled objects
from `word_only_calloc()`. Both use that memory while it has room and internal DRAM after that. On other targets,
pooled objects are in a normal heap buffer, and slot arrays go to PSRAM when the build has it enabled and there is room,
otherwise to internal RAM (esphome/esphome#24854). A queue or pool with such a slot array must not be used by an
interrupt that can run while the flash cache is off, because PSRAM cannot be reached then.

For a queue, set the third template parameter, `HEAP_SLOTS`, to `true`. The slot array then moves out of the object: to
word-only memory on the original ESP32, and to PSRAM or internal RAM on other targets. PSRAM has no access size limit,
and word-only memory is safe too because the slots only ever hold whole pointers. The indices and the drop counter stay
in the object. `NotifyingLockFreeQueue` does not take the parameter.

For a pool, the third template parameter is an `EventPoolStorage`:

- `EventPoolStorage::EVENT_POOL_STORAGE_INLINE` (the default) keeps the free list slots inside the pool and the
  objects in internal RAM, unless the fourth parameter allows [PSRAM](#pooled-objects-in-psram).
- `EventPoolStorage::EVENT_POOL_STORAGE_WORD_ONLY_SLOTS` moves the free list slot array out of the pool, as
  `HEAP_SLOTS` does for a queue. The objects are placed as with `EVENT_POOL_STORAGE_INLINE`.
- `EventPoolStorage::EVENT_POOL_STORAGE_WORD_ONLY` also takes every object from the word-only heap. `T` must then be a
  trivial type whose size is a whole number of 32-bit words and whose alignment is 4 bytes (host builds also accept a
  larger alignment); a type that breaks either rule fails to compile. The pool zeroes an object a word at a time when it
  first creates it, and never constructs it, destroys it or calls its `release()`. An object that is used again keeps
  what its last user stored, so set every field that is read. Code may access an object only with `word_load()` and
  `word_store()`, or copy it in and out of ordinary RAM with `word_copy()` (`esphome/core/word_access.h`).

```cpp
// Slots inside the object, as before (the default)
LockFreeQueue<Event, 32> queue_;
// Slots in word-only memory on the original ESP32, PSRAM or internal RAM elsewhere
LockFreeQueue<Event, 32, true> word_queue_;
EventPool<Event, 31, EventPoolStorage::EVENT_POOL_STORAGE_WORD_ONLY_SLOTS> pool_;
```

With `EVENT_POOL_STORAGE_WORD_ONLY`, fill or read a copy in ordinary RAM and move it with `word_copy()`, whose last
argument counts 32-bit words, not bytes:

```cpp
// In the class
EventPool<Event, 31, EventPoolStorage::EVENT_POOL_STORAGE_WORD_ONLY> word_pool_;

// In the producer
Event *slot = this->word_pool_.allocate();
if (slot == nullptr)
  return;
Event event{};
event.type = type;
word_copy(slot, &event, sizeof(Event) / sizeof(uint32_t));
this->word_queue_.push(slot);
```

With a slot array on the heap, the array is allocated when the queue or pool is constructed, and that can fail.
`slots_allocated()` returns `false` then, and the queue or pool must not be used. Check it in `setup()`:

```cpp
void MyComponent::setup() {
  if (!this->word_queue_.slots_allocated() || !this->word_pool_.slots_allocated()) {
    this->mark_failed();
    return;
  }
}
```

`EventPool::warm()` also returns `false` in that case. The defaults compile to the same code as before.

These options, and slot arrays in PSRAM, are available in ESPHome 2027.1.0 and later (esphome/esphome#24551,
esphome/esphome#24854).

### Pooled objects in PSRAM

A pool of large objects can use several kilobytes of internal RAM at its busiest, and it keeps that memory until the
next restart. The fourth template parameter of `EventPool` takes `RAMAllocator` flags for the objects. The default is
`ALLOC_INTERNAL`. With `NONE`, objects come from PSRAM when the board has it, and from internal RAM when it does not or
when PSRAM is full:

```cpp
EventPool<Packet, 15, EventPoolStorage::EVENT_POOL_STORAGE_INLINE, RAMAllocator<Packet>::NONE> packet_pool_;
```

Objects are still created when they are first needed, or all at once by `warm()`. Before you allow PSRAM, check that:

- `Packet` has no `std::atomic` members. The original ESP32 has no atomic operations in PSRAM.
- No interrupt handler that can run while the flash cache is off touches an object. PSRAM cannot be reached then.
- No peripheral uses DMA on a buffer inside an object. The original ESP32 cannot use DMA with PSRAM.

The pool keeps its own indices inside the pool object. The flags have no effect with `EVENT_POOL_STORAGE_WORD_ONLY`.

This parameter is available in ESPHome 2027.1.0 and later (esphome/esphome#24822).

## Further reading

If you are preparing your code for [integration into ESPHome](/contributing/submitting-your-work), you'll need to
create tests; please see [test configurations](/architecture/ci/component_tests) for more detail.
