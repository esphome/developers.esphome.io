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

## Crypto outside TLS

Builds with no TLS user compile TLS out of mbedTLS, and with it the crypto that only TLS needs. On ESP-IDF 6 that
includes every elliptic curve except P-256. A component that uses this crypto on its own, without a TLS connection,
asks for it:

- `esp32.require_mbedtls_ecp()`: keep elliptic curve support (ECDH and ECDSA), for example to sign with a P-256 key.
- `esp32.require_mbedtls_curve25519()`: keep the Curve25519 curve as well, for an X25519 key exchange. It calls
  `require_mbedtls_ecp()` itself, so one call is enough. Zigbee's dynamic link keys use it.

The other curves stay trimmed, and a value the user sets in `sdkconfig_options` still wins.

```python
from esphome.components import esp32


async def to_code(config):
    esp32.require_mbedtls_curve25519()
```

`require_mbedtls_curve25519()` is available in ESPHome 2026.12.0 and later (esphome/esphome#24094).
