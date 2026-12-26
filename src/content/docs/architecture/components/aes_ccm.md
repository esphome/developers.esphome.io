---
title: "Encrypted messages with aes_ccm"
---

`aes_ccm` decrypts and checks short messages that are encrypted with AES-128-CCM, such as Bluetooth advertisements. It
is a self-contained software AES, so it behaves identically on every platform and is covered by host unit tests. The
`bthome_mithermometer` component is a small example.

Load it in the `__init__.py` of your component:

```python
AUTO_LOAD = ["aes_ccm"]
```

Then decrypt in C++:

```cpp
#include "esphome/components/aes_ccm/aes_ccm.h"

// BTHome: 13 byte nonce, no associated data, 4 byte tag
if (!aes_ccm::auth_decrypt(this->bindkey_, nonce, sizeof(nonce), nullptr, 0, ciphertext, size, plaintext, tag, 4))
  return false;
```

`auth_decrypt()` returns `false` if the tag does not match. Discard the plaintext then. The nonce has 7 to 13 bytes, the
tag has 4 to 16 bytes and an even size. The plaintext can go to the same buffer as the ciphertext, but must not overlap
it in another way. The ciphertext must be shorter than 65536 bytes and the associated data shorter than 65280 bytes,
which is not checked.

`aes_ccm::aes128_encrypt_block()` encrypts a single block, for protocols that are not CCM.

The component is available in ESPHome 2027.1.0 and later (esphome/esphome#24749). Before that, the functions were
`aes_ccm_auth_decrypt()` and `aes128_encrypt_block()` in `ble_device_base/ble_aes_ccm.h`. The old names are deprecated
and will be removed in ESPHome 2027.7.0.
