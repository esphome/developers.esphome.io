---
title: "Storage devices"
---

The `storage` component is the base for devices that store data in fixed size blocks, such as an SD card or a buffer
in RAM. A storage platform implements `storage::BlockDevice`, and a filesystem or other consumer reads and writes the
device through it. `ram_disk` is the smallest platform and a good model for a new one.

## Writing a platform

A platform is a `storage.py` file in the component's directory:

```python
import esphome.codegen as cg
from esphome.components import storage
from esphome.const import CONF_ID
from esphome.types import ConfigType

my_disk_ns = cg.esphome_ns.namespace("my_disk")
MyDisk = my_disk_ns.class_("MyDisk", storage.BlockDevice, cg.Component)

CONFIG_SCHEMA = storage.block_device_schema(MyDisk)


async def to_code(config: ConfigType) -> None:
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
```

- `block_device_schema()` gives the `id` and the component options; extend it with the platform's own.
- Call `cg.register_component()` from the platform's own `to_code()`. It names the component after the module that
  calls it, so a call from a shared helper would log every platform's components as `storage`.
- Validate sizes with `storage.storage_size` (an integer, or a binary suffix such as `64KB`, where KB is 1024 bytes),
  `storage.storage_size_range(min_size, max_size)` and `storage.block_size` (a power of two from 128 to 64 KiB). Use
  `storage_size_range()` instead of adding `cv.int_range()`, which would make the language schema show an integer.

## The device

Derive from `storage::BlockDevice` and `Component`, set the geometry, and implement the transfers:

```cpp
class MyDisk final : public storage::BlockDevice, public Component {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;  // calls this->dump_geometry_(TAG)

 protected:
  storage::StorageError device_read(uint32_t block, uint32_t offset, void *buf, uint32_t len) override;
  storage::StorageError device_program(uint32_t block, uint32_t offset, const void *buf, uint32_t len) override;
};
```

`geometry_` describes the media:

- `block_size`: the erase unit in bytes.
- `block_count`: the number of blocks. 0 means no media, and `has_media()` returns false.
- `read_size` and `program_size`: a read or write offset and length must be a multiple of these. Both default to 1.
- `flags`: `BLOCK_FLAG_NEEDS_ERASE` (programming only clears bits), `BLOCK_FLAG_REMOVABLE`, `BLOCK_FLAG_READ_ONLY`
  and `BLOCK_FLAG_TRIM` (the device has a use for `trim()`).

Before they call the driver, the public methods check what applies to them, so the `device_*()` methods get only valid
requests: `read()` and `program()` check the media, the range and the alignment, and `program()` also the read-only
flag; `erase()` and `trim()` check the media, the read-only flag and the block range; `sync()` checks only that media is
present. An access may span several blocks. `device_erase()`, `device_sync()` and `device_trim()` are optional and
return success by default; `device_trim()` is called only when `BLOCK_FLAG_TRIM` is set. Return `STORAGE_ERROR_IO` or
`STORAGE_ERROR_TIMEOUT` when the hardware fails.

`read()`, `program()` and `erase()` feed the watchdog once per call when the calling task is watched by the watchdog.
A driver whose single call can take longer than the watchdog timeout, such as a large multi-block erase, feeds it
itself.

## Media changes

Set `block_count` once the media is ready, and to 0 when it goes away, then call `media_changed_()`.
`get_media_generation()` returns a counter that `media_changed_()` increments, so a consumer that keeps the value can
tell that what it cached about the media, such as a mounted filesystem, is stale. Keep `block_count` at 0 until the
device can serve requests: `ram_disk` sets it only after its buffer is allocated.

## Locking

By default nothing locks, and every call must come from the main loop. A component that uses a device from another
task, such as a filesystem used through the C library, calls `storage.request_lock()` from its `to_code()`. Each
transfer then holds `mutex()`, a recursive lock. A driver that touches the device from its own `loop()` or timers
must hold `mutex()` too. Without `request_lock()`, `mutex()` takes no lock and only counts how deep the calls are, so
this guard costs almost nothing:

```cpp
void MyDisk::loop() {
  const std::scoped_lock lock{this->mutex()};
  // check for card removal, flush a cache, ...
}
```

`get_geometry()`, `has_media()`, `get_capacity()` and `get_media_generation()` do not lock. A caller on another task
that needs the geometry to stay as it is holds `mutex()` while it uses it.

A call made while the same task already holds `mutex()` returns `STORAGE_ERROR_BUSY`, with or without
`request_lock()`. Such a call comes from inside the device's own work: a driver that logs while it holds `mutex()` can
run a `logger: on_message` automation that writes to a file on the same device. So a caller that holds `mutex()` reads
the geometry, but makes no transfers until it lets go.

## Using a device

A component that stores data on a device takes it with `storage.STORAGE_ID_SCHEMA`, which adds a `storage_id` option:

```python
import esphome.codegen as cg
from esphome.components import storage
import esphome.config_validation as cv
from esphome.const import CONF_ID
from esphome.types import ConfigType

my_logger_ns = cg.esphome_ns.namespace("my_logger")
MyLogger = my_logger_ns.class_("MyLogger", cg.Component)

CONFIG_SCHEMA = (
    cv.Schema({cv.GenerateID(): cv.declare_id(MyLogger)})
    .extend(storage.STORAGE_ID_SCHEMA)
    .extend(cv.COMPONENT_SCHEMA)
)


async def to_code(config: ConfigType) -> None:
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    device = await cg.get_variable(config[storage.CONF_STORAGE_ID])
    cg.add(var.set_device(device))
```

The C++ side keeps the `storage::BlockDevice *` and checks for media before a transfer:

```cpp
storage::BlockDevice *device_{nullptr};

void MyLogger::read_header_() {
  if (!this->device_->has_media())
    return;
  uint8_t buf[512];
  storage::StorageError err = this->device_->read(0, 0, buf, sizeof(buf));
  if (err != storage::StorageError::STORAGE_ERROR_NONE)
    ESP_LOGW(TAG, "Read failed: %s", LOG_STR_ARG(storage::storage_error_to_string(err)));
}
```

`read()`, `program()`, `erase()`, `sync()` and `trim()` each return a `StorageError`; `storage_error_to_string()`
gives its name for a log line. The YAML condition `storage.has_media` and `has_media()` in a lambda tell whether media
is present.

The `storage` component and `ram_disk` are available in ESPHome 2026.12.0 and later (esphome/esphome#23407).
`STORAGE_ERROR_BUSY` for a call made while the same task holds `mutex()` is available in ESPHome 2027.1.0 and later
(esphome/esphome#23929).
