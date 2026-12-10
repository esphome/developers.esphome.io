---
title: "USB audio"
---

## Speaker availability

Call `is_speaker_available()` on the USB audio hub from the main loop to choose a playback output.
For example, a template binary sensor can report availability while the speaker is idle:

```yaml
usb_audio:
  id: audio_hub

speaker:
  - platform: usb_audio
    id: usb_output

binary_sensor:
  - platform: template
    name: USB Speaker Available
    lambda: return id(audio_hub).is_speaker_available();
```

The query returns true once the hub opens the speaker interface. If the first open fails, the hub retries once after
500 ms, even while playback is idle. If the retry also fails, the speaker stays unavailable. Starting playback or
reconnecting the speaker makes the hub try again.

The driver checks the stream format when playback starts. If it permanently rejects the start, the query returns false until
the speaker reconnects. Disconnecting the speaker also makes the query return false.

Proposed for ESPHome 2027.1.0 in [esphome/esphome#24057](https://github.com/esphome/esphome/pull/24057).
