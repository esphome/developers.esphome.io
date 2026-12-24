---
title: "Speaker"
---

The `speaker` component is a hardware abstraction base, not an [entity](/architecture/components/index). A speaker is an
audio *sink*: something you can push a stream of PCM audio bytes into. It is not shown to the user in the front-end
directly - instead it is consumed by higher-level audio components such as `media_player` or a voice assistant, which
feed it decoded audio data and drive its `on`/`off`/`playing` lifecycle. If you are writing a component that turns audio
data into sound on some piece of hardware (an I2S DAC, a Bluetooth link, etc.), you expose it as a speaker.

There is no starter component for `speaker` in the [starter-components](https://github.com/esphome/starter-components)
repository, so this page walks through the base class and platform module directly instead.

## Python

A speaker platform lives in a `speaker.py` file (or `speaker/__init__.py` package) inside your component's directory,
allowing the user to configure it under the `speaker:` block:

```yaml
speaker:
  - platform: my_component
    id: my_speaker
```

The typical imports and class declaration look like this:

```python
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import speaker
from esphome.const import CONF_ID

my_speaker_ns = cg.esphome_ns.namespace("my_speaker")
MySpeaker = my_speaker_ns.class_("MySpeaker", speaker.Speaker, cg.Component)
```

Note that `MySpeaker` inherits from both `speaker.Speaker` and a component base (`cg.Component` here).

### Configuration schema

As with `output`, there is no `speaker_schema()` / `new_speaker()` pair. `esphome.components.speaker` provides
`SPEAKER_SCHEMA`, built on top of `audio.AUDIO_COMPONENT_SCHEMA` (the common `bits_per_sample`, `num_channels` and
`sample_rate` options shared by audio components) plus an optional `audio_dac` for volume/mute control. Extend it and
add your own `CONF_ID`, since - again - there is no helper to declare it for you:

```python
CONFIG_SCHEMA = speaker.SPEAKER_SCHEMA.extend(
    {
        cv.Required(CONF_ID): cv.declare_id(MySpeaker),
    }
).extend(cv.COMPONENT_SCHEMA)
```

### Code generation

Create the variable yourself with `cg.new_Pvariable()`, then call `speaker.register_speaker()` to wire up the options
that `SPEAKER_SCHEMA` understands (currently just `audio_dac`, if configured):

```python
async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await speaker.register_speaker(var, config)
    await cg.register_component(var, config)
```

## C++

The C++ class inherits from `speaker::Speaker` alongside its component base:

```cpp
#include "esphome/core/component.h"
#include "esphome/components/speaker/speaker.h"

namespace esphome::my_speaker {

class MySpeaker : public speaker::Speaker, public Component {
 public:
  void start() override;
  void stop() override;
  bool has_buffered_data() const override;

  size_t play(const uint8_t *data, size_t length) override;
};

}  // namespace esphome::my_speaker
```

### Consuming audio data

`speaker::Speaker` has no `control()`/`Call` object and no `publish_state()` - it is a pure data sink, driven directly
by whichever component holds a pointer to it. The methods you implement are:

- `play(const uint8_t *data, size_t length)`: the core method. Write (or buffer) as much of `data` as you can and return
  the number of bytes actually consumed - callers are expected to retry with the remainder if you return less than
  `length`. A `play(const std::vector<uint8_t> &)` convenience overload is provided by the base class for you.
- `start()` / `stop()`: begin or immediately halt playback. `finish()` is an optional third option - "play out the
  buffer, then stop" - which defaults to calling `stop()` if you do not override it. `drain()` means "no more audio
  for now" and defaults to calling `finish()`; see [Going idle between streams](#going-idle-between-streams).
- `has_buffered_data()`: whether there is still audio queued up that has not finished playing.

```cpp
size_t MySpeaker::play(const uint8_t *data, size_t length) {
  size_t written = this->write_to_dma_buffer_(data, length);
  return written;
}
```

Before sending data, callers configure the stream format via `set_audio_stream_info()` (an `audio::AudioStreamInfo`
describing sample rate, bit depth and channel count); read it back with `get_audio_stream_info()` if your hardware needs
to be reconfigured to match.

### Useful members

- `is_running()` / `is_stopped()` / `is_played_out()`: convenience checks against the internal `state_`
  (`STATE_STOPPED`, `STATE_STARTING`, `STATE_RUNNING`, `STATE_STOPPING`, `STATE_IDLE`). Your implementation is
  responsible for updating `state_` as playback progresses. `state_` is a `std::atomic<State>`: set, compare and
  `switch` on it as usual, but pass `this->state_.load()` to `printf`-style logging.
- `set_volume(float)` / `get_volume()` and `set_mute_state(bool)` / `get_mute_state()`: forward to a configured
  `audio_dac` component when one is set via `set_audio_dac()`; override them if your hardware needs to handle volume or
  mute in software instead.
- `add_audio_output_callback(F &&callback)`: register a callback invoked with `(frames_played, timestamp_us)` so other
  components can track playback progress against wall-clock time.

For everything else, the component implements the usual set of methods
[as described here](/architecture/components/index#common-methods).

### Going idle between streams

Stopping a speaker and starting it again between two streams takes time and can cause gaps or clicks. A speaker that
supports it can instead stay running with nothing to play, in `STATE_IDLE`, and play the next stream as soon as audio is
written to it.

#### Calling a speaker

When a stream ends but more audio may follow, call `drain()` instead of `finish()`. A speaker without idle support
treats `drain()` as `finish()`, so the caller does not need to know which kind it has. The stream has finished playing
once either `is_stopped()` or `is_played_out()` returns true.

- `is_running()` is true while idle, so it does not tell you whether audio is still playing.
- An idle speaker is still running, so the next `play()` continues it without a `start()` call.
- `is_played_out()` can be called from any task. It turns false as soon as `play()` writes audio, without waiting for
  the speaker's loop, so new audio is never mistaken for a finished stream.

The `speaker_source` media player calls `drain()` at the end of each track and treats a stopped or idle speaker as done
playing (esphome/esphome#23640).

#### Adding idle support to a speaker

1. Override `drain()`. Keep the speaker running only when it is fine to hold the hardware; otherwise call `finish()`.
   The `i2s_audio` speaker keeps running only with `timeout: never` and when no other speaker, and no microphone
   other than a full duplex one, uses its I2S bus (esphome/esphome#23635). The mixer's source speakers keep running
   only with `timeout: never` (esphome/esphome#23636).
2. On the main loop, and only there, move `state_` to `STATE_IDLE` once every frame written has played, and back to
   `STATE_RUNNING` when new audio arrives. Never enter `STATE_IDLE` after a `finish()` that will stop the speaker,
   while stopping, or while paused.
   Handle `STATE_IDLE` wherever `loop()` or `start()` checks `state_`, usually the same as `STATE_RUNNING`.
3. Report every frame played through the audio output callbacks before entering `STATE_IDLE`, so a caller that counts
   frames has the whole stream once the speaker is idle.
4. Make `is_played_out()` false as soon as `play()` writes. `is_played_out()` returns
   `state_ == STATE_IDLE && !has_unplayed_audio()`, and the protected `has_unplayed_audio()` returns
   `has_buffered_data()` by default. If written audio can be somewhere `has_buffered_data()` does not see, such as DMA
   buffers, a task's own buffer or another speaker further down the chain, override `has_unplayed_audio()` to include
   it. It is called from other tasks, so it should only read atomics or other thread-safe state. If you do not
   override it, `has_buffered_data()` is called from other tasks instead, so it must be thread-safe too. Count audio
   as in flight before taking it out of the buffer, and check the buffer first in `has_unplayed_audio()`; otherwise
   there is a moment when both checks find nothing while audio is still playing.

```cpp
#include <atomic>

class MySpeaker : public speaker::Speaker, public Component {
 public:
  // play(), start(), stop() and has_buffered_data() as above

  void set_drain_keeps_running(bool keep_running) { this->drain_keeps_running_ = keep_running; }
  void drain() override {
    if (!this->drain_keeps_running_) {
      this->finish();
    }
  }

 protected:
  bool has_unplayed_audio() const override {
    // Buffer first: the task adds to frames_in_dma_ before it takes audio out of the buffer
    return this->has_buffered_data() || this->frames_in_dma_.load(std::memory_order_acquire) > 0;
  }

  std::atomic<uint32_t> frames_in_dma_{0};
  bool drain_keeps_running_{false};
};
```

A speaker that passes audio on to another speaker, such as `resampler` (esphome/esphome#23637) or `router`
(esphome/esphome#23639), forwards `drain()` to that speaker once its own buffers are empty and that speaker has started,
so the drain cannot cut off audio still on its way or cancel the start. It also counts that speaker in
`has_unplayed_audio()`, so it is idle only while the speaker it feeds is idle too.

`STATE_IDLE`, `is_played_out()`, `drain()` and `has_unplayed_audio()` are available in ESPHome 2026.12.0 and later
(esphome/esphome#23634), together with the idle support in the components above.

### Notifying the audio DAC when audio starts

Some DACs and amplifiers with a built-in DSP (for example the TI TAS58xx family) only accept writes to their mixer, EQ
or other DSP memory while the I2S clocks are running, and may lose that state again when the clocks stop. Writing that
configuration in `setup()` is not reliable, so `audio_dac::AudioDac` provides two optional hooks:

```cpp
virtual void on_audio_started() {}
virtual void on_audio_started(uint32_t sample_rate) { this->on_audio_started(); }
```

If your speaker drives the DACs named in its `audio_dac` option, call `notify_audio_dacs_started_()` from the main loop
once your audio clocks are running and stable - for example, when the state changes to `STATE_RUNNING` after the I2S
channel has been enabled. It calls `on_audio_started(sample_rate)` on each of those DACs with the sample rate of
`audio_stream_info_`, which should be the rate your clocks run at. Call it every time playback starts, not only the
first time. Guard the call with `USE_AUDIO_DAC` so builds without an audio DAC are unchanged:

```cpp
void MySpeaker::loop() {
  // ...
  if (this->clocks_just_started_()) {
    this->state_ = speaker::STATE_RUNNING;
#ifdef USE_AUDIO_DAC
    this->notify_audio_dacs_started_();
#endif  // USE_AUDIO_DAC
  }
}
```

Do not call it from a FreeRTOS task. The DAC may run I2C transactions or change component state in this hook, and
those are only safe on the main loop. The `i2s_audio` speaker already calls it this way.

If you are writing an `audio_dac` component, override `on_audio_started()` to write any configuration that needs a
running clock. If that configuration depends on the sample rate, such as EQ filter coefficients, override
`on_audio_started(uint32_t sample_rate)` instead. Its default calls `on_audio_started()`, so existing DACs need no
changes. A speaker that calls `on_audio_started()` itself does not reach a DAC that overrides only the overload, so
such a DAC also overrides `on_audio_started()` if it must work with those speakers.

`notify_audio_dacs_started_()` is available in ESPHome 2026.11.0 and later (esphome/esphome#21260), and
`on_audio_started(uint32_t sample_rate)` in ESPHome 2027.1.0 and later (esphome/esphome#24720).
