---
title: "TFLite Audio Engine"
---

`tflite_audio_engine` captures audio from one microphone, turns it into spectrogram features on a task of its own and
hands each slice to the components that listen. The features are the ones `micro_wake_word` models are trained on:
40 per slice, as `int8`, from a 30 ms window.

It has no YAML of its own. A component creates the engine and implements `AudioConsumer`.

## Python

The component declares the engine ID and calls `setup_engine()` for the task, the capture buffer and the microphone.
Then it sets the step between slices and adds its consumers.

```python
from esphome.components import tflite_audio_engine

engine = cg.new_Pvariable(config[tflite_audio_engine.CONF_ENGINE_ID])
cg.add(engine.init_models(1))
cg.add(engine.set_features_step_size(10))
await tflite_audio_engine.setup_engine(engine, config, stack_in_psram=False)
cg.add(engine.add_model(var))
```

`setup_engine()` reads these keys from `config`:

| Key | Value |
|---|---|
| `microphone` | a `microphone.microphone_source_schema()` source: 16 bits, one channel |
| `task_core` | `-1` for any core, `0` or `1`; required |
| `ring_buffer_duration` | optional, validated with `RING_BUFFER_DURATION_SCHEMA` (120 ms to 1 s) |

Validate `task_core` with `validate_task_core(config, DOMAIN)`, and require a 16 kHz microphone with
`microphone.final_validate_microphone_source_schema()`.

## C++

A consumer implements five methods of `AudioConsumer`:

| Method | Runs on | Purpose |
|---|---|---|
| `is_starting()` | main loop | true while waiting for the task to load; this starts the task |
| `service(paused, &loaded)` | task | load or unload as asked; return true while the task is needed |
| `process_features(features)` | task | take one slice of `FEATURE_COUNT` features |
| `check_detection()` | task | decide, after every consumer has processed the slice |
| `abort()` | main loop | stop listening, because the engine cannot run |

`service()` sets `loaded` to true after a load, so the engine drops the audio that piled up meanwhile. The task ends
when no consumer needs it. It pauses itself during an OTA update.

Any state that the main loop and the task both access must be stored in atomic variables.

It is available in ESPHome 2027.1.0 and later (esphome/esphome#24317).
