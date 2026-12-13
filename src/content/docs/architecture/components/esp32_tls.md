---
title: "TLS on ESP32"
---

The esp-tls and mbedTLS settings are sdkconfig flags shared by the whole build. Never write them from a component;
ask the `esp32` platform with these helpers so requests from different components add up.

- `esp32.require_certificate_bundle()`: the connection verifies the server certificate against the built-in root
  bundle. `esp32.require_full_certificate_bundle()` asks for the full set of roots instead of the common ones.
- `esp32.allow_insecure_tls()`: the connection skips verification. It switches `CONFIG_ESP_TLS_INSECURE` and
  `CONFIG_ESP_TLS_SKIP_SERVER_CERT_VERIFY` on and never off, because another component may need them too.

Setting the two insecure flags with `add_idf_sdkconfig_option` yourself breaks other components: writing `False`
when your own `verify_ssl` is true turns them off for the whole build.

```python
from esphome.components import esp32


async def to_code(config):
    if config[CONF_VERIFY_SSL]:
        esp32.require_certificate_bundle()
    else:
        esp32.allow_insecure_tls()
```

## Persistent PSA keys

ESP-IDF 6 starts PSA crypto at boot, and at that point allocates a cache for persistent keys (keys PSA stores in NVS)
that takes 44 bytes per slot. ESPHome gives it only the slots components ask for. Without a request, the build leaves PSA key
storage out and keeps a single slot. A component that creates PSA keys with a persistent lifetime asks for one slot
for each key it stores:

- `esp32.request_psa_persistent_key_slots(count)`: keep PSA key storage, with `count` more cache slots. Requests from
  different components add up. OpenThread asks for 7.

Keys with a volatile lifetime, which TLS, hashing and signature checks use, do not need a request.

```python
from esphome.components import esp32


async def to_code(config):
    esp32.request_psa_persistent_key_slots(2)
```

`request_psa_persistent_key_slots()` is available in ESPHome 2026.12.0 and later (esphome/esphome#24214).
