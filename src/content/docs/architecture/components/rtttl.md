---
title: "RTTTL"
---

The `rtttl` component plays short tunes written as RTTTL text, on a PWM output or a speaker. Another component can
play and stop songs on it, and be told when playback ends.

## Playing songs

Take the player's id in the configuration, pass it to the component, and call it from C++:

```cpp
this->player_->play("beep:d=8,o=5,b=100:c,e,g");
this->player_->stop();
```

- `play(std::string)` keeps its own copy of the song, so the text may come from anywhere.
- `play(rtttl::StaticSong{ESPHOME_F("...")})` plays a fixed song without copying it. On ESP8266 the song stays in flash.
- `play()` only logs a message when another song is still playing, or when the part of the song before the notes is
  not valid. It returns nothing, so if it matters, check that `is_playing()` is false before the call and true after
  it. A check after the call alone cannot tell the new song from one that was already playing.
- `stop()` ends the current song.

Call these from the main loop only.

## Finished playback callback

The callback list is only compiled in when something asks for it: the `on_finished_playback` trigger, or another
component as shown here.

### Python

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

### C++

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

The callback does not run for a song that `play()` refuses, because that song never starts.

`rtttl.request_finished_playback_listener()` is available in ESPHome 2027.1.0 and later (esphome/esphome#24764).
