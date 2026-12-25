---
title: "RTTTL Finished Playback"
---

A component that plays songs through the `rtttl` component can be told when playback ends, instead of polling
`is_playing()`. The callback list is only compiled in when something asks for it: the `on_finished_playback` trigger,
or another component as shown here.

## Python

Request the callback in `to_code`, once per callback the component registers:

```python
import esphome.codegen as cg
from esphome.components import rtttl
import esphome.config_validation as cv

CONF_RTTTL_ID = "rtttl_id"
DEPENDENCIES = ["rtttl"]

my_component_ns = cg.esphome_ns.namespace("my_component")
MyComponent = my_component_ns.class_("MyComponent", cg.Component)

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(MyComponent),
        cv.GenerateID(CONF_RTTTL_ID): cv.use_id(rtttl.Rtttl),
    }
).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    var = await cg.new_component(config)
    player = await cg.get_variable(config[CONF_RTTTL_ID])
    cg.add(var.set_player(player))
    rtttl.request_finished_playback_listener()
```

Without the request, a build with no `on_finished_playback` trigger fails to compile, because
`add_on_finished_playback_callback()` does not exist. Do not add the define behind it by hand; its name is internal
to `rtttl`.

## C++

Register the callback in `setup()`:

```cpp
#include "esphome/components/rtttl/rtttl.h"

class MyComponent : public Component {
 public:
  void set_player(rtttl::Rtttl *player) { this->player_ = player; }
  void setup() override {
    this->player_->add_on_finished_playback_callback([this]() { this->on_song_finished_(); });
  }

 protected:
  void on_song_finished_();

  rtttl::Rtttl *player_{nullptr};
};
```

The callback runs each time the player stops: at the end of a song, at a note that is out of range, and after
`stop()`, even if nothing was playing. It may call `play()` to start the next song.

A song that `play()` refuses never starts, so the callback does not run for it. This happens when the part before the
notes is not valid, or when another song is still playing. Check `is_playing()` after `play()` if the component waits
for the callback.

It is available in ESPHome 2027.1.0 and later (esphome/esphome#24764).
