---
title: "Wi-Fi roaming suppression"
---

With `post_connect_roaming` enabled (the default), the `wifi` component scans for a better access point from time to
time while it is connected. A scan takes the radio off the current channel for a moment, and when a scan finds a
better access point the device leaves the current one and joins the new one, which closes every open TCP connection.

Most components never notice, but a component that streams (audio playback, for example) can stall during a scan or
lose its stream to a roam. On ESP32, such a component can pause roaming scans while it is streaming.

## Python

During validation or code generation, ask the `wifi` component for the runtime API:

```python
from esphome.components import wifi
import esphome.config_validation as cv
from esphome.types import ConfigType


def _request_roaming_suppression(config: ConfigType) -> ConfigType:
    wifi.enable_runtime_roaming_suppression()
    return config


CONFIG_SCHEMA = cv.All(
    cv.Schema({...}).extend(cv.COMPONENT_SCHEMA),
    _request_roaming_suppression,
)
```

`enable_runtime_roaming_suppression()` only records the request; the `wifi` component adds the
`USE_WIFI_RUNTIME_ROAMING_SUPPRESSION` define in its final code generation step. Calling it from a component's
`to_code` works as well. It is safe to call when `wifi` is not in the configuration (for example on an Ethernet-only
device): nothing is defined then.

## C++

The API exists only on ESP32 and only with the define, so guard the include and every call:

```cpp
#if defined(USE_WIFI) && defined(USE_WIFI_RUNTIME_ROAMING_SUPPRESSION)
#include "esphome/components/wifi/wifi_component.h"
#endif
```

The method is:

```cpp
void WiFiComponent::set_roaming_suppressed(bool suppressed);
```

Passing `true` adds one request to suppress roaming scans and passing `false` releases one. Requests from several
components are counted, and roaming scans resume once every request has been released. Pair each `true` with exactly
one `false`: an extra `false` releases a request that another component still holds. The count saturates instead of
wrapping, and a `false` with no outstanding request is ignored, so an unmatched call cannot leave roaming suppressed
for good. A scan that is already running is allowed to finish. The method may be called from any task.

The usual pattern is to follow the component's own state and call the method only when it crosses into or out of the
state that needs protection. This is what `audio_http` does with its stream:

```cpp
void MySource::update_state_(media_source::MediaSourceState state) {
#if defined(USE_WIFI) && defined(USE_WIFI_RUNTIME_ROAMING_SUPPRESSION)
  auto streaming = [](media_source::MediaSourceState s) {
    return s == media_source::MediaSourceState::PLAYING || s == media_source::MediaSourceState::PAUSED;
  };
  const bool now_streaming = streaming(state);
  if (now_streaming != streaming(this->get_state()) && wifi::global_wifi_component != nullptr) {
    wifi::global_wifi_component->set_roaming_suppressed(now_streaming);
  }
#endif
  this->set_state_(state);
}
```

Calling it only on a change keeps the requests and releases paired, however often the state is reported again.

`request_roaming_suppression()` and `release_roaming_suppression()` are the same as `set_roaming_suppressed(true)` and
`set_roaming_suppressed(false)`. They are available in ESPHome 2026.7.0 and later
([esphome/esphome#17012](https://github.com/esphome/esphome/pull/17012)); `set_roaming_suppressed()` is available in
ESPHome 2026.12.0 and later ([esphome/esphome#23601](https://github.com/esphome/esphome/pull/23601)).
