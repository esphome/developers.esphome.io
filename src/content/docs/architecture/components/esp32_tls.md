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

The built-in bundle holds only the roots of certificate authorities with more than 1% market share, which covers
about 99% of websites (Let's Encrypt, DigiCert, Google, Amazon, ...) and is about 51 KB smaller than the full set.
The bundle is off until a component asks for it, so it is only built into configurations that verify a server.

## TLS features

TLS itself is compiled in when a component asks for it with `esp32.request_tls()`. The helpers below ask for more
than the default client.

- `esp32.require_mbedtls_tls_server()`: keep the server side of the handshake, by not selecting
  `CONFIG_MBEDTLS_TLS_CLIENT_ONLY`. It only has an effect where TLS is compiled in: a component that opens or
  accepts TLS or DTLS sessions also calls `request_tls()`.
- `esp32.require_mbedtls_tls13()`: offer TLS 1.3 next to TLS 1.2 (`CONFIG_MBEDTLS_SSL_PROTO_TLS1_3`), where TLS is
  compiled in. A value the user sets in `sdkconfig_options` wins.
- `esp32.require_mbedtls_peer_cert()`: keep the certificate of the peer after the handshake
  (`CONFIG_MBEDTLS_SSL_KEEP_PEER_CERTIFICATE`). A value the user sets in `sdkconfig_options` wins.
- `esp32.require_mbedtls_tls_extras(options)`: keep the TLS features that `disable_mbedtls_tls_extras` removes:
  AES-CCM, deterministic ECDSA signing, static RSA and ECDH key exchange, TLS renegotiation and session tickets.
  `options` names the entries of `esp32.MBEDTLS_TLS_EXTRA_OPTIONS` to keep; without it, all of them are kept. Also
  for a TLS client that connects to servers ESPHome cannot vet, as the EAP client of wpa_supplicant does. A value
  the user sets in `sdkconfig_options` is not overridden.
- `esp32.require_mbedtls_tls()`: keep the TLS stack of mbedTLS without the esp-tls wrapper, for code that talks to
  mbedTLS directly (the EAP client of wpa_supplicant). Components that use esp-tls call `request_tls()` instead.

## Crypto outside TLS

Builds with no TLS user compile TLS out of mbedTLS, and with it the crypto that only TLS needs. On ESP-IDF 6 that
includes every elliptic curve except P-256. A component that uses this crypto on its own, without a TLS connection,
asks for it:

- `esp32.require_mbedtls_ecp()`: keep elliptic curve support (ECDH and ECDSA), for example to sign with a P-256 key.
- `esp32.require_mbedtls_curve25519()`: keep the Curve25519 curve as well, for an X25519 key exchange. It calls
  `require_mbedtls_ecp()` itself, so one call is enough. Zigbee's dynamic link keys use it.

- `esp32.require_mbedtls_sha512()`: keep SHA-384 and SHA-512 (`CONFIG_MBEDTLS_SHA384_C`, `CONFIG_MBEDTLS_SHA512_C`).
- `esp32.require_mbedtls_pkcs7()`: keep PKCS#7 support (`CONFIG_MBEDTLS_PKCS7_C`).

`require_mbedtls_ecp()` is not needed for WiFi, Bluetooth or secure boot, which select elliptic curve support
themselves; OpenThread calls it for the host key of SRP.

The other curves stay trimmed, and a value the user sets in `sdkconfig_options` still wins.

```python
from esphome.components import esp32


async def to_code(config):
    esp32.require_mbedtls_curve25519()
```

`require_mbedtls_curve25519()` is available in ESPHome 2026.12.0 and later (esphome/esphome#24094).

## Persistent PSA keys

ESP-IDF 6 starts PSA crypto at boot, and at that point allocates a cache for persistent keys (keys PSA stores in NVS)
that takes 44 bytes per slot. ESPHome gives it only the slots components ask for. Without a request, the build leaves
PSA key storage out and keeps a single slot, unless OpenThread is set up outside ESPHome (`CONFIG_OPENTHREAD_ENABLED`)
or a custom storage backend is selected (`CONFIG_MBEDTLS_PSA_ITS_CUSTOM_STORAGE_BACKEND`); those keep ESP-IDF's
default storage and slot count. A component that creates PSA keys with a persistent lifetime asks for one slot for
each key it stores:

- `esp32.request_psa_persistent_key_slots(count)`: keep PSA key storage, with room for `count` keys in the cache. The
  cache holds the sum of all requests (OpenThread asks for 7). Call it from `to_code`.

Keys with a volatile lifetime, which TLS, hashing and signature checks use, do not need a request.

```python
from esphome.components import esp32


async def to_code(config):
    esp32.request_psa_persistent_key_slots(2)
```

`request_psa_persistent_key_slots()` is available in ESPHome 2026.12.0 and later (esphome/esphome#24214).
