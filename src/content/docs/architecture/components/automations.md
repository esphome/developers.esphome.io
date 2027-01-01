---
title: "Implementing Automations"
---

ESPHome automations consist of three building blocks:

- **Triggers** fire when something happens (state change, button press, etc.)
- **Actions** do something (set a value, call a service, etc.)
- **Conditions** check whether something is true (is the component on? is the value above a threshold?)

This page covers how to implement all three in a component. For a minimal working example, see the [empty_automation starter component](https://github.com/esphome/starter-components/tree/main/components/empty_automation).

> [!NOTE]
> **Mark primitives `final`**
>
>
> The `Action`, `Trigger`, and `Condition` subclasses shown below are leaf classes — nothing in ESPHome derives from them — so they are marked `final`. See [Marking leaf classes as `final`](/contributing/code/#marking-leaf-classes-as-final) for the rationale.

> [!NOTE]
>
> All Python examples below assume the standard ESPHome imports are present: `esphome.codegen as cg`, `esphome.config_validation as cv`, relevant constants from `esphome.const`, and typing imports (`ConfigType` from `esphome.types`, `MockObj` from `esphome.cpp_generator`, `TemplateArgsType` from `esphome.automation`).

## Triggers

There are two ways to connect a trigger to an automation. Use the **callback method** (preferred) for simple cases where the forwarder only needs a single pointer; a trigger that fires on a change or an edge uses its [grouped form](#triggers-that-fire-on-a-change-or-an-edge). Use the **Trigger class method** when the forwarder needs extra state beyond a single pointer.

### Callback method (preferred)

The callback method eliminates a separate Trigger C++ class entirely. Instead, a lightweight forwarder struct is registered directly as a callback on the parent component. The forwarder must be **pointer-sized** (a single `Automation*` field) so it fits inline in `Callback::ctx_` without heap allocation.

Built-in forwarders in `esphome/core/automation.h`:

| Forwarder | Callback signature | Behavior |
| ----------- | ------------------- | ---------- |
| `TriggerForwarder<Ts...>` | `void(const Ts&...)` | Forwards all args to `Automation<Ts...>::trigger()` |
| `TriggerOnTrueForwarder` | `void(bool)` | Triggers `Automation<>` only when `true` |
| `TriggerOnFalseForwarder` | `void(bool)` | Triggers `Automation<>` only when `false` |

#### Python

No trigger class declaration is needed. The schema uses an empty dict:

```python
from esphome import automation

CONFIG_SCHEMA = cv.Schema({
    cv.GenerateID(): cv.declare_id(MyComponent),
    cv.Optional(CONF_ON_STATE): automation.validate_automation({}),
}).extend(cv.COMPONENT_SCHEMA)
```

In `to_code`, use `build_callback_automation`:

```python
async def to_code(config: ConfigType) -> None:
    var = await cg.new_component(config)
    for conf in config.get(CONF_ON_STATE, []):
        await automation.build_callback_automation(
            var, "add_on_state_callback", [(bool, "x")], conf
        )
```

The arguments to `build_callback_automation`:

1. `parent` -- the component variable
1. `callback_method` -- name of the C++ method to register the callback (e.g. `"add_on_state_callback"`)
1. `args` -- template args as `[(type, name)]` tuples, exposed as variables in the user's `then:` block. This controls the `Automation<Ts...>` template parameters, **not** the callback signature. When using a custom forwarder, the forwarder's `operator()` signature must match the callback, but `args` can differ (e.g. `args=[]` with `TriggerOnTrueForwarder` which receives `bool` but triggers `Automation<>`)
1. `config` -- the automation config dict
1. `forwarder` (optional) -- override the default `TriggerForwarder<Ts...>`
1. `params`, `forward`, `when` (optional) -- reshape or filter the callback arguments, see [Different callback arguments or a filter](#different-callback-arguments-or-a-filter); they cannot be combined with `forwarder`

For boolean filtering (e.g. `on_press` / `on_release` on a `void(bool)` callback), pass a forwarder. Note that the forwarder receives the `bool` from the callback but triggers `Automation<>` with no args:

```python
for conf_key, forwarder in (
    (CONF_ON_PRESS, automation.TriggerOnTrueForwarder),
    (CONF_ON_RELEASE, automation.TriggerOnFalseForwarder),
):
    for conf in config.get(conf_key, []):
        await automation.build_callback_automation(
            var, "add_on_state_callback", [], conf, forwarder=forwarder
        )
```

Several callback automations on one parent go in a module-level `_CALLBACK_AUTOMATIONS` tuple; each `CallbackAutomation` entry takes the config key, the method name, the args and, optionally, the same `forwarder`, `params`, `forward` and `when` keywords:

```python
_CALLBACK_AUTOMATIONS = (
    automation.CallbackAutomation(
        CONF_ON_CONNECT, "set_on_connect", [(cg.bool_, "session_present")]
    ),
    automation.CallbackAutomation(
        CONF_ON_DISCONNECT, "set_on_disconnect", [(MQTTClientDisconnectReason, "reason")]
    ),
)


async def to_code(config: ConfigType) -> None:
    ...
    await automation.build_callback_automations(var, config, _CALLBACK_AUTOMATIONS)
```

#### C++

No C++ trigger class is needed -- the component just needs the callback registration method:

```cpp
class MyComponent : public Component {
 public:
  // Templatized to accept both std::function and lightweight forwarder structs
  template<typename F> void add_on_state_callback(F &&callback) {
    this->state_callback_.add(std::forward<F>(callback));
  }

 protected:
  CallbackManager<void(bool)> state_callback_;
};
```

When the state changes, call the callback:

```cpp
void MyComponent::publish_state(bool value) {
  this->state_ = value;
  this->state_callback_.call(value);
}
```

#### Custom forwarders

For state-specific filtering (e.g. trigger only when entering a particular enum state), define a custom forwarder in the component's `automation.h`. The forwarder receives the enum value as a callback argument and only triggers when it matches the compile-time template parameter:

```cpp
#include "esphome/core/automation.h"

// Must be pointer-sized (single Automation* field) to avoid heap allocation.
template<MyState State> struct StateEnterForwarder {
  Automation<> *automation;
  void operator()(MyState state) const {
    if (state == State)
      this->automation->trigger();
  }
};

static_assert(sizeof(StateEnterForwarder<MY_STATE_ACTIVE>) <= sizeof(void *));
static_assert(std::is_trivially_copyable_v<StateEnterForwarder<MY_STATE_ACTIVE>>);
```

Then in Python:

```python
StateEnterForwarder = my_ns.class_("StateEnterForwarder")

# In to_code:
await automation.build_callback_automation(
    var, "add_on_state_callback", [], conf,
    forwarder=StateEnterForwarder.template(cg.RawExpression("MY_STATE_ACTIVE")),
)
```

#### Different callback arguments or a filter

When the parent callback's parameters are not the automation's arguments, or the trigger should only fire for some values, pass `params`, `forward` and `when` to `build_callback_automation`. The helper then generates a capture-less lambda instead of a forwarder struct; being empty, the lambda is stored inline by `Callback` and `std::function` alike, so nothing is allocated and no Trigger class is needed.

- `params` are the parent callback's parameters as `[(type, name)]`, rendered as `const T &`.
- `forward` are the expressions passed to `trigger()`; the default is the parameter names. Write the parent as `automation.parent_ref(var)`, which names it from global scope so a parameter cannot shadow it, and compose lookups on it with `MockObj` calls rather than f-strings of C++.
- `when` is a filter the callback returns early on: a plain string, or an `ApplyCall` that compares against config values as conditions do. An `ApplyCall` whose config keys are absent is skipped, so an optional filter needs no `if`. The filter names the parent as `{parent}`, see [Filters on the parent's state](#filters-on-the-parents-state).

A select's callback carries only the index, while `on_value` exposes the option text and the index:

```python
parent = automation.parent_ref(var)
index = cg.RawExpression("index")
await automation.build_callback_automation(
    var,
    "add_on_state_callback",
    [(cg.StringRef, "x"), (cg.size_t, "i")],
    conf,
    params=[(cg.size_t, "index")],
    forward=[cg.StringRef(parent.option_at(index)), index],
)
```

Generated:

```cpp
select_test_select->add_on_state_callback([](const std::remove_cvref_t<size_t> & index) -> void {
    ::automation_id->trigger(StringRef(::select_test_select->option_at(index)), index);
});
```

#### Filters on the parent's state

A filter that checks the parent writes it as `{parent}`, which renders as the parent named from global scope. The entry then needs nothing from `to_code` and sits in the module-level table. Valve `on_open` and `on_closed` fire only in their end state:

```python
_CALLBACK_AUTOMATIONS = (
    automation.CallbackAutomation(
        CONF_ON_OPEN, "add_on_state_callback", when="{parent}->is_fully_open()"
    ),
    automation.CallbackAutomation(
        CONF_ON_CLOSED, "add_on_state_callback", when="{parent}->is_fully_closed()"
    ),
)
```

Generated for a valve with the id `the_valve`:

```cpp
the_valve->add_on_state_callback([]() -> void {
    if (!(::the_valve->is_fully_open()))
      return;
    ::automation_id->trigger();
});
```

A filter that mixes the callback's parameters and the parent is one expression, for example `"state == improv::STATE_STOPPED && !{parent}->is_failed()"`. `build_trigger_callback` has no parent unless it is given one with `parent=`, and a filter that names `{parent}` without it is rejected.

#### Automations that receive the parent

A callback that carries nothing while the automation receives the parent (fan `on_state`, the display menu triggers) is one line. The third argument is a single `(type, name)` tuple for the automation's one argument, not a list:

```python
await automation.build_parent_callback_automation(
    var, "add_on_state_callback", (Fan.operator("ptr"), "x"), conf
)
```

Generated for a fan with the id `the_fan`:

```cpp
the_fan->add_on_state_callback([]() -> void {
    ::automation_id->trigger(::the_fan);
});
```

#### Registration with extra arguments

When the registration takes extra arguments, use `build_trigger_callback` with the same keywords. It builds the automation and returns the lambda, and the component writes the registration call itself, so constant arguments such as a topic and qos are ordinary call arguments. `mqtt.on_message` with its optional `payload` filter:

```python
for conf in config.get(CONF_ON_MESSAGE, []):
    callback = await automation.build_trigger_callback(
        [(cg.std_string, "x")],
        conf,
        params=[(cg.std_string, "topic"), (cg.std_string, "payload")],
        forward=["payload"],
        when=automation.ApplyCall(
            "StringRef(payload) == {}",
            ((CONF_PAYLOAD, cg.std_string, automation.string_ref_literal),),
        ),
    )
    cg.add(var.subscribe(cg.progmem_string(conf[CONF_TOPIC]), callback, conf[CONF_QOS]))
```

Generated for `payload: "ON"` on ESP8266, where `cg.progmem_string` keeps the topic literal in flash and `string_ref_literal` renders the payload as a flash literal (`StringRef("ON", 2)` on other platforms):

```cpp
mqtt_client->subscribe(progmem_string(ESPHOME_F("livingroom/ota_mode")), [](const std::remove_cvref_t<std::string> & topic, const std::remove_cvref_t<std::string> & payload) -> void {
    if (!(StringRef(payload) == ESPHOME_F("ON")))
      return;
    ::automation_id->trigger(payload);
}, 1);
```

### Triggers that fire on a change or an edge

A trigger that has to remember the previous value (on_turn_on fires only when the light goes from off to on,
on_speed_set only when the speed changes) does not need a `Trigger` class either. Describe each on_* key as a
`GroupedAutomation` and pass them to `build_grouped_callback_automations`, which keeps zero-initialised copies of the
watched values and registers every automation of the callback as one generated function:

```python
_TRIGGER_AUTOMATIONS = (
    automation.GroupedAutomation(
        CONF_ON_TURN_ON, lambda light: light.remote_values.is_on(), automation.ENTERED
    ),
    automation.GroupedAutomation(
        CONF_ON_TURN_OFF,
        when="!{parent}->current_values.is_on()",
        callback_method="add_target_state_reached_callback",
    ),
    automation.GroupedAutomation(CONF_ON_STATE),
)

# In to_code:
await automation.build_grouped_callback_automations(
    var, config, "add_remote_values_callback", _TRIGGER_AUTOMATIONS
)
```

- `watched` gets the parent and returns the value the filter reads; `last_type` is the type of the kept copy
  (by default the type of the first of `args`, else `cg.bool_`).
- The edge filters are `automation.ENTERED` (edge into true), `automation.LEFT` (edge out of true) and
  `automation.enters(X)` (edge into the value X; a non-bool X needs `last_type` or `args`, and pointer types are
  rejected). Edges on one callback list with the same watched value and copy type share one copy, so the on_play,
  on_pause and on_idle of a media player keep one previous state between them.
- `automation.CHANGE_TRIGGER.changed` runs on any change and keeps one copy per automation (text is watched as a
  null-terminated `const char *` and compared as text). It renders as `esphome::internal::change_trigger::changed()`
  from `esphome/core/automation.h`, under `internal`, so no YAML id has to be reserved for it. A non-owning `last_type`
  such as `StringRef` points at the watched value's bytes, which must stay valid and unchanged until the next state
  change replaces the copy: freed bytes leave it dangling. The `const char *` copy keeps the pointer, not the text: the
  text must stay unchanged until the watched value points somewhere else. In both cases a buffer rewritten in place
  compares equal to itself and the change is not reported.
- The kept copy is a function-local static, so it starts at zero (`false`, `0`, an empty `StringRef`, `nullptr`), not
  at the parent's value. The first callback compares against that: `ENTERED` fires if the watched value is already
  true, `LEFT` cannot fire, `enters(X)` fires if the value is already X and X is not zero, and `changed` fires unless
  the first value is zero or empty text. A `Trigger` class that seeds its copy from the parent in its constructor
  compares against the value at construction instead.
- `args` passes a copy of the watched value to the automation (`x` in its actions), so `watched` must be a plain read
  with no side effects; a filter or `args` needs `watched`. `when` adds a filter that keeps nothing and may name
  `{parent}`. It is tested after the filter.
- `callback_method` registers an entry on another callback list than the builder's, as on_turn_off does above. That
  list must take a `void()` callback. Entries are built in entry order, so a lambda can name the `automation_id` of an
  earlier entry's automation, and each list is registered once.
- `params` gives the parameters of the builder's own callback when it passes arguments, such as media_player's
  `add_on_state_callback`, which passes the new state: `params=[(MediaPlayerState, "state")]`. The generated function
  takes them; the automations are called without them. Read the value from the parent in `watched`, as an argument is
  stale once an action publishes again from inside the callback.
- Automations run in entry order from one function per list, named like `esphome__<id>__remote_values_callback`. A list
  without `params` that has a single automation with no filter registers it directly, with or without a `when`.
- Edge copies are stored before any automation runs, and each edge automation runs only while its value is still the
  one this call read. An action that publishes again from inside the callback runs the generated function inside this
  one, which runs every edge it sees; the outer call then skips the edges whose value has moved, so none runs twice.
  This also skips the later automations on the edge the outer call read, since that value is gone. If the value moved
  away and came back, the outer call still runs its edge: it entered twice.

These are available in ESPHome 2027.1.0 and later: the builder
([esphome/esphome#23285](https://github.com/esphome/esphome/pull/23285)), `params`
([esphome/esphome#24701](https://github.com/esphome/esphome/pull/24701)) and the shared edge copies
([esphome/esphome#24710](https://github.com/esphome/esphome/pull/24710)).

### Trigger class method

Use this when the trigger needs **mutable state beyond a single `Automation*` pointer** (e.g. timing logic). A trigger that fires on a change or an edge needs no class: use [grouped callback automations](#triggers-that-fire-on-a-change-or-an-edge). A forwarder struct must be pointer-sized with only an `Automation*` field, so any additional state requires a full `Trigger` subclass.

#### Python

Declare the trigger class and reference it in the schema:

```python
ReleaseTrigger = my_ns.class_(
    "ReleaseTrigger", automation.Trigger.template(cg.uint32)
)

CONFIG_SCHEMA = cv.Schema({
    cv.GenerateID(): cv.declare_id(MyComponent),
    cv.Optional(CONF_ON_RELEASE): automation.validate_automation(
        {
            cv.GenerateID(CONF_TRIGGER_ID): cv.declare_id(ReleaseTrigger),
        }
    ),
}).extend(cv.COMPONENT_SCHEMA)
```

In `to_code`, use `build_automation`:

```python
async def to_code(config: ConfigType) -> None:
    var = await cg.new_component(config)
    for conf in config.get(CONF_ON_RELEASE, []):
        trigger = cg.new_Pvariable(conf[CONF_TRIGGER_ID], var)
        await automation.build_automation(trigger, [(cg.uint32, "duration")], conf)
```

Several such triggers on one parent go in a module-level `_TRIGGER_AUTOMATIONS` tuple of `(conf_key, args)` pairs. `build_trigger_automations` instantiates each entry's class from its `CONF_TRIGGER_ID`, passing `var` to the constructor (nothing when `var` is `None`), and builds the automations:

```python
_TRIGGER_AUTOMATIONS = (
    (CONF_ON_RELEASE, [(cg.uint32, "duration")]),
    (CONF_ON_DOUBLE_CLICK, []),
)


async def to_code(config: ConfigType) -> None:
    ...
    await automation.build_trigger_automations(var, config, _TRIGGER_AUTOMATIONS)
```

#### C++

Define the trigger class in `automation.h`. This example fires on release with how long the parent was on, so it
keeps the time the parent turned on (`on_since_`):

```cpp
class ReleaseTrigger final : public Trigger<uint32_t> {
 public:
  explicit ReleaseTrigger(MyComponent *parent) {
    parent->add_on_state_callback([this](bool state) {
      if (state == this->on_)
        return;
      this->on_ = state;
      const uint32_t now = millis();
      if (state) {
        this->on_since_ = now;
      } else {
        this->trigger(now - this->on_since_);
      }
    });
  }

 protected:
  uint32_t on_since_{0};
  bool on_{false};
};
```

The trigger needs to track mutable state (`on_since_`) across callback invocations, and the grouped form keeps only a
copy of the watched value, not a time. A forwarder struct must contain only a single `Automation*` field -- it cannot
store extra state. When the trigger logic requires additional fields, use a `Trigger` subclass instead. The `Trigger`
base class manages the connection to the `Automation` object.

#### Triggers that are components

A trigger with no arguments that is also a `Component`, fired from `setup()`, `on_shutdown()` or `loop()` like the core `on_boot`, `on_shutdown` and `on_loop`, is built with `build_component_automation`. It creates and registers `component_class`, templated on a generated function and, when `priority` is given, on the priority's float bit pattern. The function runs the actions directly when they are all inline and no `automation_id` was set by hand, with no `Automation` or action objects; otherwise it triggers their `Automation`. A `trigger_id` set by hand keeps the `CONF_TRIGGER_ID` Trigger, so lambdas can still use it:

```python
StartupCallback = cg.esphome_ns.class_("StartupCallback", cg.Component)

for conf in config.get(CONF_ON_BOOT, []):
    await automation.build_component_automation(conf, StartupCallback, conf[CONF_PRIORITY])
```

`StartupCallback`, `ShutdownCallback` and `LoopCallback` are in `esphome/core/base_automation.h`. Generated:

```cpp
// on_boot with priority: 800; 0x44480000 is 800.0f
new(startuptrigger_id) StartupCallback<esphome__startuptrigger_id__fn, 0x44480000u>();
App.register_component_(startuptrigger_id, 3);
```

The component is registered before the actions are built, so it keeps its place among components with the same setup priority.

A trigger whose id is under another key, or whose class takes more template arguments, passes `id_key` and `template_args`; they come after the function and the priority bits. A hand-set id keeps its declared Trigger, or becomes `trigger_class` when that is given, and is built with `trigger_args` as its constructor arguments instead of `template_args`. `interval` builds a `PollingComponent` this way, templated on its startup delay (its schema keeps the delay below `UINT32_MAX` ms, so it fits the `uint32_t` template argument), and a hand-set id with a delay becomes a `DelayedIntervalTrigger` that takes the delay in its constructor:

```python
IntervalTrigger = interval_ns.class_(
    "IntervalTrigger", automation.Trigger.template(), cg.PollingComponent
)
DelayedIntervalTrigger = interval_ns.class_("DelayedIntervalTrigger", IntervalTrigger)
IntervalCallback = interval_ns.class_("IntervalCallback", cg.PollingComponent)
DelayedIntervalCallback = interval_ns.class_("DelayedIntervalCallback", IntervalCallback)

for conf in config:
    if startup_delay := conf[CONF_STARTUP_DELAY].total_milliseconds:
        component_class, template_args = DelayedIntervalCallback, [startup_delay]
        trigger_class = DelayedIntervalTrigger
    else:
        component_class, template_args = IntervalCallback, []
        trigger_class = None
    var = await automation.build_component_automation(
        conf,
        component_class,
        id_key=CONF_ID,
        template_args=template_args,
        # A hand-set id keeps a trigger, which takes the delay as a constructor argument
        trigger_class=trigger_class,
        trigger_args=template_args,
    )
    cg.add(var.set_update_interval(conf[CONF_INTERVAL]))
```

### Triggers on a value range

An `on_value_range` style trigger (fire when a float state enters `above`/`below`) does not need its own bound members.
`automation.new_value_range_trigger(trigger_id, parent, config)` creates the trigger with one generated function that
returns both bounds as an `esphome::ValueRange` for the current value:

```python
async def to_code(config: ConfigType) -> None:
    ...
    for conf in config.get(CONF_ON_VALUE_RANGE, []):
        trigger = await automation.new_value_range_trigger(conf[CONF_TRIGGER_ID], var, conf)
        await cg.register_component(trigger, conf)
        await automation.build_automation(trigger, [(float, "x")], conf)
```

```cpp
// generated for `above: 10` / `below: 90`
static ValueRange esphome__range_trigger__fn(const float x) { return ValueRange{10.0f, 90.0f}; }
```

The trigger class takes `ValueRange (*)(float x)` in its constructor and calls
`range_(state).contains(state, previous)`, where `previous` is the trigger's last in-range result; it fires only when
that goes from false to true. A missing bound is `NAN` and is not checked; with both bounds `NAN` the previous result
is kept. Constant bounds are written as literals in the generated function, as above. A `!lambda` bound is called with
its own copy of the state as `x`, so one bound cannot change what the other sees, and the trigger is declared before
its bounds, so a bound may refer to its own trigger id.

### Hub that fires its own automations

Use this when the component itself decides when an event fires and passes the values, for example a keypad hub that fires `on_key` with the key code, and nothing else listens for that event. The hub keeps an `AutomationList` sized at build time and triggers it directly: each automation costs one pointer-sized slot (4 bytes on 32-bit chips), there is no `Trigger` object and no heap vector, and an unused list compiles out.

#### Python

List each event once with its count define and trigger arguments, then call `build_automation_lists`:

```python
_AUTOMATION_LISTS = (
    automation.AutomationList(CONF_ON_KEY, "MY_HUB_ON_KEY_COUNT", [(cg.uint8, "x")]),
)


async def to_code(config: ConfigType) -> None:
    var = await cg.new_component(config)
    await automation.build_automation_lists(var, config, _AUTOMATION_LISTS)
```

The schema uses plain `automation.validate_automation()` with no trigger class. For each automation, the helper calls `add_<conf_key>_automation(automation)` on the hub (`add_on_key_automation` above). The count define is the largest number of automations any one hub instance has for that event; it is not emitted when no hub uses the event. Add each define to `esphome/core/defines.h` for static analysis.

#### C++

```cpp
class MyHub : public Component {
 public:
#ifdef MY_HUB_ON_KEY_COUNT
  void add_on_key_automation(Automation<uint8_t> *automation) { this->key_automations_.add(automation); }
#endif

 protected:
  void on_key_(uint8_t key) {
#ifdef MY_HUB_ON_KEY_COUNT
    this->key_automations_.trigger(key);
#endif
  }

#ifdef MY_HUB_ON_KEY_COUNT
  AutomationList<MY_HUB_ON_KEY_COUNT, uint8_t> key_automations_;
#endif
};
```

`trigger()` runs every automation in the order they were added. It shares one copy of its loop between lists of different sizes with the same arguments. When building an argument costs something, such as formatting a string, check `empty()` first and build it once per event, not once per automation.

Prefer a callback (above) when the parent already has a callback list for the event, or when other code listens to it too.

When each automation needs its own stored value next to it, such as a threshold the hub compares against, build the automations one at a time with `automation.new_automation(args, conf)` and pass each one to the hub's own setter with that value. It returns the `Automation<args>` with its actions and no trigger.

### Automations the component stops

Use `automation.build_trigger_target` when the component itself fires an automation and also stops it, such as the
template switch `turn_on_action`, which stops the previous action before the next one starts. If the component only
fires the automation, use `build_trigger_callback` or `build_callback_automation` instead.

The component keeps a `TriggerTarget<Ts...>` member, which is one function pointer, the same size as the `Trigger`
member it replaces. It has the same `trigger()` and `stop_action()` as `Trigger`, and `has_value()` says whether codegen
set an automation, so no flag is needed to mirror it. A default constructed target does nothing.

The template switch:

```cpp
class TemplateSwitch final : public switch_::Switch, public Component {
 public:
  void set_turn_on_action(TriggerTarget<> target) { this->turn_on_action_ = target; }
  void set_turn_off_action(TriggerTarget<> target) { this->turn_off_action_ = target; }

 protected:
  void write_state(bool state) override {
    this->prev_action_.stop_action();
    this->prev_action_ = state ? this->turn_on_action_ : this->turn_off_action_;
    this->prev_action_.trigger();
  }

  TriggerTarget<> turn_on_action_;
  TriggerTarget<> turn_off_action_;
  TriggerTarget<> prev_action_;  // a copy, not a pointer: same size, no null checks
};
```

```python
async def to_code(config: ConfigType) -> None:
    ...
    if (conf := config.get(CONF_TURN_ON_ACTION)) is not None:
        cg.add(
            var.set_turn_on_action(
                await automation.build_trigger_target([], conf, stoppable=True)
            )
        )
```

The first argument is the automation's arguments, as for `build_automation`, for example `[(float, "x")]`. The target
passes each one on as a `const T *`, and C++ has no pointer to a reference, so give the plain type rather than `T &`;
`trigger()` still takes it by `const` reference.

- Pass the target to a setter, never to the parent's constructor. An action that refers to the parent waits for the
  parent's id, so the parent must exist first.
- Pass `stoppable=True` when the component records the target as its previous action, or stops it, before calling
  `trigger()`, as `write_state()` does above. Then an action that stops the automation from inside it (a
  `turn_on_action` that turns the same switch off) skips the actions after it, as with an `Automation`. It costs one
  byte of RAM for each automation made only of inline actions that has two or more steps, a loop, or a condition that
  can stop; an automation that keeps its `Automation` (see below) needs no extra byte. Leave it out when the component
  records the previous action only after `trigger()`.

An automation made only of inline actions becomes one generated function with no `Automation` or action objects, and
a small template in `automation.h` calls it on `trigger()`. An automation with a deferring action (`delay`,
`wait_until`, ...) or an automation id set by hand keeps its `Automation`, and the target forwards to it.

It is available in ESPHome 2027.1.0 and later ([esphome/esphome#24136](https://github.com/esphome/esphome/pull/24136),
pending).

`trigger_if_idle()` runs the automation unless a kept `Automation` is still running from an earlier trigger. Use it
where a `Trigger` member was asked `is_action_running()` before `trigger()`. An automation made only of inline actions
is never still running, so it runs every time. The light automation effect calls it from `apply()`, which runs every
loop, so a sequence with a `delay` finishes before it starts again:

```cpp
void apply() override { this->sequence_.trigger_if_idle(); }
```

It is available in ESPHome 2027.1.0 and later
([esphome/esphome#24383](https://github.com/esphome/esphome/pull/24383)).

### Entity automations and listeners in flash

Use this for an entity type whose automations and listeners are known at build time, such as a button's `on_press`,
a switch's `on_state` or a sensor's `on_value`. Code generation puts the listeners of each callback list of each entity
into a constant block in flash and points the entity's `LazyCallbackManager` at it after every automation is built.
Nothing is allocated for them, and the entity calls the list exactly as before:

```cpp
// Generated (entity addresses shortened): one block per callback list with listeners, installed once, just
// before the components are set up
ESPHOME_FLASH_CONSTINIT static const struct { esphome::FlashCallbackRecord<void(bool), 1> r0; } esphome__listener_blocks PROGMEM = {
    {&static_cast<switch_::Switch *>(::source)->state_callback_, {esphome::CallbackBlockHeader::FLASH | 1},
     {{&esphome::callback_method_thunk<copy::CopySwitch, &copy::CopySwitch::on_source_state, bool>,
       static_cast<copy::CopySwitch *>(::the_copy)}}}};
esphome::install_flash_callbacks(&esphome__listener_blocks, 1);
```

#### Python

Declare the listeners once per manager with `cg.EntityListeners`, pass them to the automation entries in place of the
callback method name, and give other components a `register_*_listener()` wrapper:

```python
STATE_LISTENERS = cg.EntityListeners(Switch, "state_callback_", [(cg.bool_, "state")])

_CALLBACK_AUTOMATIONS = (
    automation.CallbackAutomation(CONF_ON_STATE, STATE_LISTENERS, args=[(bool, "x")]),
    automation.CallbackAutomation(
        CONF_ON_TURN_ON, STATE_LISTENERS, forwarder=automation.TriggerOnTrueForwarder
    ),
)
```

With listeners, the only `forwarder` allowed is `TriggerOnTrueForwarder` or `TriggerOnFalseForwarder`, on its own;
give any other filter as `params`, `forward` and `when`. `member_without=(define, member)` sends the listeners to
another member when `define` is not set, as a sensor's `on_raw_value` uses `callback_` in builds without filters.

The entity must be made with `cg.new_Pvariable`, as every registered entity is; code generation fails otherwise.

A component that follows an entity registers one of its own member functions from `to_code`; it is called with the
callback's parameters (for a switch, the new state):

```python
source = await cg.add_variable(var.set_source_switch, config[CONF_SOURCE_ID])
switch.register_state_listener(source, method=(var, CopySwitch, "on_source_state"), follower=True)
```

When the listener is not one member function taking the parameters as they are, pass a call built with
`automation.parent_ref()` and the listener's `param()` instead, for example when a lambda changes the value first; it
runs from its own generated function:

```python
from esphome.cpp_generator import CallExpression

entity = await cg.get_variable(config[CONF_SENSOR_ID])  # the sensor it follows
zb_attr = await cg.get_variable(config[CONF_ID])  # the component that receives the value
value_type = cg.float_  # the C++ type the attribute stores
lambda_ = await cg.process_lambda(config[CONF_LAMBDA], [(cg.float_, "x")], return_type=value_type)
state = sensor.VALUE_LISTENERS.param("state")
call = automation.parent_ref(zb_attr).set_attr(cg.TemplateArguments(value_type), CallExpression(lambda_, state))
sensor.register_value_listener(entity, call)
```

Each entry is called with the list's parameters. The blocks are installed at the end of the generated code, before any
component's `setup()` runs, so a listener can be called before its own component is set up. A listener that needs
its component set up should return early until `this->is_ready()`.

Listeners run in two groups. First come the YAML automations and the other entries registered without `follower=True`,
in the order code generation added them. Then come the entries registered with `follower=True`, in the order they were
registered. Which component registers first depends on the order code generation runs them, so a follower must not
depend on running before or after another follower of the same entity. Pass `follower=True` for a listener that must
run after the entity's automations, such as one a component's `setup()` used to add (the copy switch) or an MQTT
companion. Callbacks a `setup()` still adds at run time run after the whole block.

An MQTT companion registers through `mqtt.register_companion_listener()`, which passes `follower=True` for it:

```python
mqtt.register_companion_listener(STATE_LISTENERS, var, mqtt_, mqtt.MQTTSwitchComponent, "on_switch_state")
```

#### C++

The callback list must be a `LazyCallbackManager` (switch and sensor changed theirs from `EntityCallbackManager`), and
the entity lets the generated `setup()` reach it:

```cpp
class Switch : public EntityBase {
  ESPHOME_FRIEND_GENERATED_SETUP;  // friend void ::setup() and ::original_setup()
  ...
 protected:
  LazyCallbackManager<void(bool)> state_callback_{};
};
```

`add_on_state_callback()` keeps working: the first runtime add on an entity copies its flash entries into a heap block,
so RAM is never more than with runtime registration alone. When generated code has already added callbacks before the
blocks are installed (from an external component's `to_code` or a setter it calls), the install keeps them: it builds
one heap block with the flash entries first and those callbacks after them. A **new** entity type has no existing
callers, so it gets only `cg.EntityListeners` and `register_*_listener()`, with no `add_on_*_callback()` method.

`cg.EntityListeners` is available in ESPHome 2027.1.0 and later
([esphome/esphome#23806](https://github.com/esphome/esphome/pull/23806)), with the button, switch and sensor listeners
from [esphome/esphome#23807](https://github.com/esphome/esphome/pull/23807),
[esphome/esphome#23815](https://github.com/esphome/esphome/pull/23815) and
[esphome/esphome#23820](https://github.com/esphome/esphome/pull/23820).

### When to use which method

| Scenario | Method | Example |
| ---------- | -------- | --------- |
| Simple forwarding | Callback | [`button on_press`](https://github.com/esphome/esphome/blob/dev/esphome/components/button/__init__.py) -- `TriggerForwarder<>` forwards directly |
| Boolean filtering | Callback with built-in forwarder | [`binary_sensor on_press/on_release`](https://github.com/esphome/esphome/blob/dev/esphome/components/binary_sensor/__init__.py) -- `TriggerOnTrueForwarder` / `TriggerOnFalseForwarder` |
| Enum state filtering | Callback with custom forwarder | `lock on_lock/on_unlock` -- `LockStateForwarder<State>` checks enum, single pointer ([esphome/esphome#15199](https://github.com/esphome/esphome/pull/15199), pending) |
| Different callback arguments or a constant filter | Callback with `params`, `forward`, `when` | [`select on_value`](https://github.com/esphome/esphome/blob/dev/esphome/components/select/__init__.py) -- forwards the option text looked up from the index |
| Callback carries nothing, automation gets the parent | `build_parent_callback_automation` | [`fan on_state`](https://github.com/esphome/esphome/blob/dev/esphome/components/fan/__init__.py) -- forwards `::the_fan` |
| Registration takes extra arguments | `build_trigger_callback` | [`mqtt on_message`](https://github.com/esphome/esphome/blob/dev/esphome/components/mqtt/__init__.py) -- the component passes the lambda to `subscribe(topic, callback, qos)`, filtered on the configured payload |
| Trigger with no arguments that is a component | `build_component_automation` | `esphome on_boot` -- `StartupCallback` calls the generated function from `setup()` ([esphome/esphome#21989](https://github.com/esphome/esphome/pull/21989), pending) |
| Fire when a float enters `above`/`below` | `new_value_range_trigger` | `sensor on_value_range` -- the trigger keeps `previous`, the bounds come from one generated `ValueRange` function ([esphome/esphome#21817](https://github.com/esphome/esphome/pull/21817), pending) |
| An entity type's automations and listeners, all known at build time | `cg.EntityListeners` | `switch on_state` -- the switch's listeners in one block in flash ([esphome/esphome#23815](https://github.com/esphome/esphome/pull/23815), pending) |
| Hub fires the event itself, no other listeners | `AutomationList` | [`wiegand on_key`](https://github.com/esphome/esphome/blob/dev/esphome/components/wiegand/wiegand.h) -- `AutomationList<WIEGAND_ON_KEY_COUNT, uint8_t>` ([esphome/esphome#21790](https://github.com/esphome/esphome/pull/21790), pending) |
| Component stops its automation | `build_trigger_target` | `template switch turn_on_action` -- `write_state()` stops the previous `TriggerTarget<>` before it triggers the next ([esphome/esphome#24136](https://github.com/esphome/esphome/pull/24136), pending) |
| Previous value or edge (on_turn_on, on_speed_set) | Grouped callback automations | `light on_turn_on` -- `automation.ENTERED` keeps one bool per watched value ([esphome/esphome#23285](https://github.com/esphome/esphome/pull/23285), [esphome/esphome#24710](https://github.com/esphome/esphome/pull/24710)) |
| Complex logic (timing, state machine) | Trigger class | [`binary_sensor on_multi_click`](https://github.com/esphome/esphome/blob/dev/esphome/components/binary_sensor/automation.h) -- `MultiClickTrigger` with timing, cooldown, and multiple state fields |

### Triggers with short-lived arguments

Some triggers pass arguments that are only valid while the callback runs: a `StringRef` into a receive buffer that the next message overwrites, a `JsonObject` into a document freed when the callback returns, a span into a buffer the hub reuses. Deferring actions (`delay`, `wait_until`, `script.wait`, ...) keep the trigger arguments and use them later — `DelayAction` copies them by value, which copies the pointer but not the data — so a lambda that runs after them reads stale or freed memory.

A byte payload argument is `cg.byte_span`, the `std::span<const uint8_t>` type, for example `[(cg.byte_span, "data")]`. It points into the caller's buffer, so it is one of these short-lived arguments.

If the argument cannot be copied cheaply, reject deferring actions at config validation. `automation.validate_synchronous_automation()` is `validate_automation()` with that check added:

```python
cv.Optional(CONF_ON_JSON): automation.validate_synchronous_automation(
    "on_json and on_data", "the received data"
),
```

The first argument says where the automation is and the second what is short-lived; both go into the error message:

```text
Deferring actions (delay, wait_until, script.wait, ...) are not allowed in on_json and on_data: the
received data is only valid while the automation runs. Copy what you need into globals first, then
defer in a separate script or automation.
```

The other parameters (`extra_schema`, `extra_validators`, `single`) are passed to `validate_automation()`.

When the automation is one alternative among others, for example inside `cv.Any(...)`, chain `automation.validate_no_deferring_actions()` after it with `cv.All(...)` so the check runs on the validated value; it ignores values without an action list, such as a returning lambda:

```python
cv.Optional(CONF_ON_NO_RESPONSE): cv.All(
    cv.Any(cv.returning_lambda, automation.validate_automation(single=True)),
    automation.validate_no_deferring_actions(
        "modbus_client handlers", "the request/response data"
    ),
),
```

Both helpers use `automation.has_non_synchronous_actions()`, which also finds deferring actions nested in `if`, `repeat` and similar actions. It depends on the `synchronous=` flag each action is registered with, see [Actions](#actions); an action registered without the flag is treated as `synchronous=False` (with a warning at registration), so it counts as deferring.

## Actions

Actions are template classes that perform an operation when invoked by an automation.

### Actions that only forward values

Most actions do nothing but pass configured values on to their parent. Register those with `automation.register_apply_action`; no C++ class and no builder are written, and the action is always synchronous:

```python
automation.register_apply_action(
    "my_component.set_gains",
    cv.Schema({
        cv.Required(CONF_ID): cv.use_id(MyComponent),
        cv.Required(CONF_KP): cv.templatable(cv.float_),
        cv.Optional(CONF_KI): cv.templatable(cv.float_),
    }),
    automation.ApplyField(CONF_KP, "set_kp", cg.float_),
    automation.ApplyField(CONF_KI, "set_ki", cg.float_),
)
```

The action is the core `ApplyAction<Ts...>`, which stores one function pointer. Code generation folds the parent and every configured field into one stateless function: constants become immediates, user lambdas are called inline with the trigger arguments, and an absent optional key emits nothing, so the action costs one pointer however many fields it has. With `kp: 1.5` in the config the generated function body is `my_component->set_kp(1.5f);`.

- `ApplyField(conf_key, target, type_)` forwards one key:
  - `target` is a setter name, or a statement template when it contains `{}` (for example `"position = {}"`; double a literal brace). A template may name the parent as `{parent}`.
  - `type_` is the C++ type a user lambda must return. A plain string is raw C++ type text and may use `{parent}` when the type is only known per instance.
  - `conf_key` may be a tuple of keys to read a nested section.
  - `std::string` constants are emitted as a plain literal, or as `progmem_string(ESPHOME_F(...))` on ESP8266 so the literal stays in flash.
  - `const_fn=` renders a constant when `cg.safe_exp` is not the right spelling; it receives the action config and the value. A `!lambda` value bypasses it, so the target must also accept a plain `type_` argument.
  - The generated function takes a value trigger argument by `const &` and a `T &` argument as declared, and a user lambda gets them the same way; a lambda that is a single `return` is reduced to a plain expression. A lambda whose body names a value trigger argument gets that argument by value instead and is called as a lambda, not reduced to an expression, so a body that modifies it, such as `x *= 2; return x;` or `return x *= 2;`, still compiles as it did when the action stored a `TemplatableValue`. There is nothing to opt into.
- `ApplyCall("set_range({}, {})", ((CONF_LOW, cg.float_), (CONF_HIGH, cg.float_)))` folds several keys into one statement; each arg may carry a third `const_fn` element. It is skipped when none of the keys is set and a partial set is a config error. A call with no keys, such as `ApplyCall("stop()")` or a trailing `ApplyCall("publish_state()")`, is always emitted, in the order given. An `ApplyCall` template may name the parent as `{parent}` too. `ApplyCall` lambdas get their arguments the same way as `ApplyField` ones, also in a condition or a `when` filter.
- `ApplyBytes(CONF_DATA, "transmit_packet({})")` forwards a byte payload. The key is validated with `cv.templatable(...)` over a byte list or string, and the target's single `{}` expands to `data, len`. A constant payload is a shared `PROGMEM` table passed directly, so it costs no RAM; on ESP8266 it is first copied out, to the stack up to `stack=` bytes (default 64) and to the heap beyond that, unless `progmem_target=` names a call that reads flash itself, such as `uart`'s `write_array_progmem`. A user lambda returns `std::vector<uint8_t>` and its data and size are passed. The template may name the parent as `{parent}`.
- `call="make_call"` is for actions that build a call object: every statement, follow-up calls included, targets the call object returned by `parent->make_call()`, and `perform()` on it is appended last.

When the statements do not fit those shapes, such as values bound in a set order before a call, write the builder
yourself, register it with `automation.ApplyAction` as its class, and return
`automation.apply_statements_action(action_id, template_arg, args, statements)`. The statements are C++ text for the
body of the generated function. Start generated names with `esphome__` so a trigger argument cannot shadow them. Call
a config lambda with `await automation.call_user_lambda(value, args, return_type)`, which calls it the same way
`register_apply_action` does: a lambda that names no trigger argument becomes its plain expression, and one that names
a by-value argument gets its own copy of it, which it may change. Reference arguments keep their reference type.

```python
from esphome.core import Lambda

SET_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.use_id(MyComponent),
        cv.Required(CONF_VALUE): cv.templatable(cv.int_),
    }
)


@automation.register_action("my_component.set", automation.ApplyAction, SET_SCHEMA, synchronous=True)
async def set_to_code(config, action_id, template_arg, args):
    parent = automation.parent_ref(await cg.get_variable(config[CONF_ID]))
    value = config[CONF_VALUE]
    if isinstance(value, Lambda):
        value = await automation.call_user_lambda(value, args, cg.int32)
    text = str(cg.statement(parent.set(value)))
    return automation.apply_statements_action(action_id, template_arg, args, [text])
```

Build the statements from codegen expressions, as above, rather than formatting C++ text. The result of
`call_user_lambda` is safe as a function argument or initializer; put it in parentheses before using it as an operand.

`cover.control` and `cover.template.publish` in the ESPHome repository are in-tree examples; `sx127x.send_packet` and `uart.write` show `ApplyBytes`. The hand-written class below is for actions whose `play()` has logic beyond forwarding values.

For a hand-written action with a byte payload, see [Byte payloads](#byte-payloads) below.

### Python

When `play()` has its own logic but the builder only needs to look up the parent component and construct the C++ object, register the action with one call and no builder function:

```python
MyAction = my_ns.class_("MyAction", automation.Action)

automation.register_simple_action(
    "my_component.do_something",
    MyAction,
    cv.Schema({cv.GenerateID(): cv.use_id(MyComponent)}),
    synchronous=True,
)
```

`register_simple_action` passes the object named by `config[CONF_ID]` to the constructor. Two sibling helpers cover the other constructor shapes:

- `register_parented_action` for a class deriving from `Parented<T>`: the object is constructed without arguments and `set_parent()` receives the parent.
- `register_bare_action` for a constructor that takes no arguments at all, typically an action that reaches a global singleton.

Set `synchronous=True` if the action completes immediately (no async operations like delays or waits). Set `synchronous=False` if the action defers `play_next_()` to a later point (e.g. after a delay or async operation completes).

These helpers are available in ESPHome 2026.10.0 and later ([esphome/esphome#19321](https://github.com/esphome/esphome/pull/19321)). When the builder must also set fields, or on earlier versions, use the `@automation.register_action` decorator on a builder function instead (see the templatable example below). The builder body that matches each helper is:

- `register_simple_action`: await `cg.get_variable(config[CONF_ID])` and return `cg.new_Pvariable(action_id, template_arg, parent)`.
- `register_parented_action`: create `var = cg.new_Pvariable(action_id, template_arg)`, then `await cg.register_parented(var, config[CONF_ID])` and return `var`.
- `register_bare_action`: return `cg.new_Pvariable(action_id, template_arg)` with no lookup.

### C++

```cpp
template<typename... Ts> class MyAction final : public Action<Ts...> {
 public:
  explicit MyAction(MyComponent *parent) : parent_(parent) {}

  void play(const Ts &...) override {
    this->parent_->do_something();
  }

 protected:
  MyComponent *parent_;
};
```

The `register_parented_action` shape derives from `Parented<T>` instead, which supplies `set_parent()` and the `parent_` member, so the class declares no constructor:

```cpp
template<typename... Ts> class MyAction final : public Action<Ts...>, public Parented<MyComponent> {
 public:
  void play(const Ts &...) override { this->parent_->do_something(); }
};
```

For a hand-written action class that accepts templatable values:

```cpp
template<typename... Ts> class SetValueAction final : public Action<Ts...> {
 public:
  explicit SetValueAction(MyComponent *parent) : parent_(parent) {}
  TEMPLATABLE_VALUE(bool, state)

  void play(const Ts &...x) override {
    this->parent_->set_state(this->state_.value(x...));
  }

 protected:
  MyComponent *parent_;
};
```

Values passed to a `TEMPLATABLE_VALUE` setter from Python codegen should always be wrapped with `cg.templatable()`, even when the value is a literal constant. The setter's storage is `TemplatableFn` for trivially copyable types (`bool`, `int`, `float`, enums, pointers) and `TemplatableValue` otherwise; `TemplatableFn` holds only a function pointer and will not accept a raw C++ value, so failing to wrap compiles on 2026.3.x and earlier only when the setter type is `TemplatableValue`, which accepts raw constants:

```python
@automation.register_action(
    "my_component.set_state",
    SetValueAction,
    cv.Schema({
        cv.GenerateID(): cv.use_id(MyComponent),
        cv.Required(CONF_STATE): cv.templatable(cv.boolean),
    }),
    synchronous=True,
)
async def set_state_to_code(
    config: ConfigType, action_id: MockObj, template_arg: MockObj, args: TemplateArgsType
) -> MockObj:
    parent = await cg.get_variable(config[CONF_ID])
    var = cg.new_Pvariable(action_id, template_arg, parent)
    template_ = await cg.templatable(config[CONF_STATE], args, cg.bool_)
    cg.add(var.set_state(template_))
    return var
```

Same imports as the earlier Python snippets on this page apply (`cg`, `cv`, `automation`, constants, typing aliases); `CONF_STATE` and `SetValueAction` are defined by the component itself.

Passing a raw value such as `cg.add(var.set_state(config[CONF_STATE]))` worked on 2026.3.x and earlier for literal constants but fails to compile on 2026.4.0 and later, because trivially copyable types use `TemplatableFn` (pointer-sized function-pointer storage, 4 bytes on 32-bit platforms), for which implicit conversion from raw values is not possible. See the [TemplatableFn blog post](/blog/2026/04/09/templatablefn-4-byte-templatable-storage-for-trivially-copyable-types/) for details.

### Byte payloads

A hand-written action takes a byte payload with `TEMPLATABLE_BYTES(data)`:

- In the builder, `await automation.templatable_bytes(config[CONF_DATA], args, var.set_data_template, var.set_data_static, "my_data")` sets either the user lambda or a shared constant table.
- In `play()`, `visit()` passes the payload as a pointer and length:

  ```cpp
  void play(const Ts &...x) override {
    this->data_.visit([this](const uint8_t *data, size_t len) { this->parent_->send(data, len); }, x...);
  }
  ```

- A user lambda returns `std::vector<uint8_t>`, so each run allocates.

When the payload has a fixed maximum size, declare `TEMPLATABLE_BUFFER(data, Type)` instead and pass the same type as `return_type=`. The lambda then returns `Type` on the stack. `Type` needs `data()`, `size()` and `resize()`, such as a `StaticVector`; a constant payload longer than its capacity is cut, so cap it in the schema. `canbus.send` does this with its `CanPayload`:

```cpp
template<typename... Ts> class CanbusSendAction final : public Action<Ts...>, public Parented<Canbus> {
 public:
  TEMPLATABLE_BUFFER(data, CanPayload)
  // ...
};
```

```python
await automation.templatable_bytes(
    config[CONF_DATA], args, var.set_data_template, var.set_data_static, "canbus_data",
    return_type=CanPayload,
)
```

`TEMPLATABLE_BUFFER` and `return_type=` are available in ESPHome 2026.11.0 and later ([esphome/esphome#22043](https://github.com/esphome/esphome/pull/22043)).

### Sharing generated functions

Codegen that emits one function per instance and templates a class on it (`ApplyAction<fn>`, a filter templated on its function) gets one class, vtable and method per instance, even when two instances generate the same body. GCC already folds identical plain functions, but not the template instantiations built on them. Pass `share=True` to `automation.apply_static_function(id_, return_type, params, body, share=True)`, or call `cg.shared_static_function(name, return_type, params, body)` directly, to emit one function per distinct return type, parameter list and body and reuse it for every instance that asks for the same one:

```python
fn = automation.apply_static_function(
    filter_id, cg.bool_, [(cg.float_, "x")], ["return x > 0.5f;"], share=True
)
```

Do not share a body that contains user lambda code: a `static` local in it would then be shared between the instances. Names are made unique the same way as other globals, so two instances may pass the same name. These helpers are available in ESPHome 2026.11.0 and later ([esphome/esphome#21837](https://github.com/esphome/esphome/pull/21837)).

## Conditions

Conditions are template classes that return a boolean to control automation flow.

### Conditions that only test the parent

Most conditions are one expression on their parent. Register those with `automation.register_apply_condition`; no C++ class and no builder are written:

```python
automation.register_apply_condition(
    "my_component.is_active",
    cv.Schema({cv.GenerateID(): cv.use_id(MyComponent)}),
    "is_active()",
)
```

The condition is the core `ApplyCondition<Ts...>`, which stores one function pointer to a stateless function that returns the expression applied to the parent, `my_component->is_active()` here. To compare against a configured value pass an `ApplyCall` instead of a string, with the same `{}` placeholders, `(conf_key, type_)` args and `const_fn` as for actions: `automation.ApplyCall("state == {}", ((CONF_STATE, cg.bool_),))` generates `my_component->state == true` for `state: true` and calls a user lambda inline. Every key named by the call must be present in the config. The expression is appended to `parent->`, so it must start with a parent member; a leading `!` would generate `my_component->!is_active()`, so negate with `== false`. The template may name the parent as `{parent}` later in the expression, but `{parent}` cannot start it, so it does not get around the leading `!` limit.

`cover.is_open` and `rtttl.is_playing` in the ESPHome repository are in-tree examples. The hand-written class below is for a `check()` that needs more than one expression on the parent.

### Python

```python
MyCondition = my_ns.class_("MyCondition", automation.Condition)

automation.register_simple_condition(
    "my_component.is_ready",
    MyCondition,
    cv.Schema({cv.GenerateID(): cv.use_id(MyComponent)}),
)
```

`register_parented_condition` and `register_bare_condition` mirror the action helpers. A condition whose builder must also set fields uses the `@automation.register_condition` decorator on a builder function. The builder mirrors the templatable action example above with `condition_id` in place of `action_id`; `register_condition` takes no `synchronous=` parameter.

### C++

```cpp
template<typename... Ts> class MyCondition final : public Condition<Ts...> {
 public:
  explicit MyCondition(MyComponent *parent) : parent_(parent) {}
  bool check(const Ts &...) override {
    if (!this->parent_->is_active())
      return false;
    return this->parent_->error_count() == 0;
  }

 protected:
  MyComponent *parent_;
};
```
