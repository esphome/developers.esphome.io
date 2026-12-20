---
title: "USB audio"
---

## Speaker availability

Call `is_speaker_available()` on the USB audio hub from the main loop to choose a playback output: an output router
checks it before it starts the USB speaker and picks another output when it returns false. The query does not depend on
whether audio is playing. For example, a template binary sensor can report it:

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

The driver checks the stream format when playback starts. If the speaker has no setting for the stream's channel count,
bit depth and sample rate, or it pads the samples, the start is rejected and the query returns false until the speaker
is unplugged and plugged in again, so retrying is pointless and a router should fall back. Disconnecting the speaker
also makes the query return false.

It is available in ESPHome 2026.12.0 and later (esphome/esphome#24057).
