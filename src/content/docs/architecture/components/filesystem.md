---
title: "Filesystems"
---

The `filesystem` component is the base for filesystems on a [storage device](/architecture/components/storage/). A
filesystem platform implements `filesystem::Filesystem`, and other components open files on it. The base class mounts
the filesystem, follows media changes and hands out `File` and `Dir` handles, so a platform only maps the calls onto
its filesystem library.

## Writing a platform

A platform is a `filesystem.py` file in the component's directory:

```python
import esphome.codegen as cg
from esphome.components import filesystem
from esphome.types import ConfigType

my_fs_ns = cg.esphome_ns.namespace("my_fs")
MyFs = my_fs_ns.class_("MyFs", filesystem.Filesystem)

CONFIG_SCHEMA = filesystem.filesystem_schema(MyFs)
FINAL_VALIDATE_SCHEMA = filesystem.final_validate_filesystem


async def to_code(config: ConfigType) -> None:
    var = await filesystem.new_filesystem(config)
    await cg.register_component(var, config)
```

- `filesystem_schema()` gives the `id`, `storage_id`, `max_open_files`, `max_open_dirs`, `format_if_mount_failed`,
  `vfs_id` and `vfs_path` (see [C library access](#c-library-access)) options and the component options; extend it with
  the platform's own.
- `new_filesystem()` creates the variable with the block device as its first constructor argument, followed by any
  extra arguments passed to it, and sets the pool sizes.
- `final_validate_filesystem()` refuses a second filesystem on the same block device; set it as the platform's
  `FINAL_VALIDATE_SCHEMA`.
- Call `cg.register_component()` from the platform's own `to_code()`, as for a storage platform.

## The filesystem

Derive from `filesystem::Filesystem` and implement the `fs_*()` hooks:

```cpp
class MyFs final : public filesystem::Filesystem {
 public:
  explicit MyFs(storage::BlockDevice *device) : Filesystem(device) {}

 protected:
  filesystem::FsError fs_init(uint8_t max_files, uint8_t max_dirs) override;
  filesystem::FsError fs_mount() override;
  void fs_unmount() override;
  filesystem::FsError fs_open(uint8_t slot, const char *path, uint8_t flags) override;
  int32_t fs_read(uint8_t slot, void *buf, uint32_t len) override;
  // ... and the rest of the fs_*() hooks
};
```

- `fs_init()` is called once from `setup()` with the pool sizes, so the platform can allocate one file or directory
  object per slot.
- A `slot` is an index below the pool size. The base class hands slots out and frees them, so a platform keeps no
  table of open files.
- `fs_read()`, `fs_write()`, `fs_seek()`, `fs_tell()` and `fs_size()` return a byte count or position, or a negative
  `FsError`.
- The base class calls `fs_unmount()` after a media change with handles still open. It must drop them without writing
  to the media, which may now be a different card.
- Read and write the media through `get_device()`; the block device checks ranges and feeds the watchdog.
- Positions and sizes are `int32_t`, so a file holds at most 2 GiB - 1 bytes. A platform refuses to open a larger file
  and fails a write that would grow a file past the limit.
- The base class sets the setup priority to `setup_priority::HARDWARE - 1`, after the block device and before the
  components that use files.

`tests/components/filesystem/fake_fs.h` is a small filesystem in RAM that implements every hook.

## Using a filesystem

A component that reads or writes files takes the filesystem with `filesystem.FILESYSTEM_ID_SCHEMA`, which adds a
`filesystem_id` option, and validates paths with `filesystem.validate_path`:

```python
import esphome.codegen as cg
from esphome.components import filesystem
import esphome.config_validation as cv
from esphome.const import CONF_ID, CONF_PATH
from esphome.types import ConfigType

my_logger_ns = cg.esphome_ns.namespace("my_logger")
MyLogger = my_logger_ns.class_("MyLogger", cg.Component)

CONFIG_SCHEMA = (
    cv.Schema(
        {
            cv.GenerateID(): cv.declare_id(MyLogger),
            cv.Required(CONF_PATH): filesystem.validate_path,
        }
    )
    .extend(filesystem.FILESYSTEM_ID_SCHEMA)
    .extend(cv.COMPONENT_SCHEMA)
)


async def to_code(config: ConfigType) -> None:
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    fs = await cg.get_variable(config[filesystem.CONF_FILESYSTEM_ID])
    cg.add(var.set_filesystem(fs))
    cg.add(var.set_path(config[CONF_PATH]))
    filesystem.request_open_handles(config[filesystem.CONF_FILESYSTEM_ID], files=1)
```

The `max_open_files` and `max_open_dirs` options cover the user's lambdas. A component that keeps handles open calls
`request_open_handles()` from its `to_code()`, and the handles are added to the pools. A component that opens a file
and closes it in the same call needs no reservation.

In C++, `open()` returns a `File` and `open_dir()` a `Dir`. Both close when they go out of scope and can be moved. Check
a handle with `if (file)`, and read the reason for a failure from `last_error()`. A writer calls `close()` and checks
its result; the destructor only logs a failed final write. A handle stops being open when the media it was opened on is
unmounted or changed. `fs_error_to_string()` gives the name of an `FsError` for a log line.

Handles opened on earlier media fail with `FS_ERROR_CLOSED` once the media changes, so a component that keeps a file
open opens it again when `if (!file)` is true or a call fails that way. `on_shutdown()` closes every handle still open,
so the data written reaches the media before a restart. Calls after `on_shutdown()` return `FS_ERROR_BUSY`.

Without `vfs_path`, every call must come from the main loop. A call made from a log callback during another call on the
same filesystem, including a call on a `File` or `Dir`, returns `FS_ERROR_BUSY`, so it cannot change the filesystem in
the middle of that call. So does a call made while the same task holds the storage device, such as from a log callback
while the device's driver works in its `loop()`. A `close()` refused this way keeps the handle open, and a handle
destroyed or reassigned during the call is closed when that call returns. `unmount()` returns the first error from
closing the open handles. A call can take hundreds of milliseconds on an SD card, and `format()` or `space()` several
seconds on a large one, so spread large transfers over several loop passes.

## C library access

On ESP32, `vfs_path` makes a filesystem usable through the C library (`open()`, `fopen()`, `stat()`, `opendir()`
and so on) below a mount point such as `/sdcard`, on any task. `Filesystem::get_vfs()` returns the `Vfs` object, or
`nullptr` without `vfs_path`.

- Every call, including the C library ones, then holds `mutex()`, a recursive FreeRTOS mutex. A call on the main loop
  waits for a call running on another task, and feeds the watchdog while it waits. Hold `mutex()` to make several
  calls without another task's calls in between. Without `vfs_path`, `mutex()` is a `NullMutex`.
- A call from a log callback during another call on the same task, or while the same task holds the storage device,
  still returns `FS_ERROR_BUSY`; a C library call then fails with `EBUSY`. Both are refused before the call waits for
  `mutex()`, which another task can hold while it waits for the device.
- The C library has 4 files and 2 directories of its own, added to the filesystem's pools. A component that keeps
  more open through the C library calls `request_vfs_handles(filesystem_id, files, dirs)` from its `to_code()`.
- A component that needs the C library calls `require_vfs_path(filesystem_id)` from its final validation, which fails
  unless the filesystem has `vfs_path`.
- `Vfs::wait_ready(timeout_ms)` blocks until the filesystem is mounted, for a task that starts before the media is
  ready. Call it only from another task, never from the main loop.

```python
from esphome.components import filesystem
from esphome.types import ConfigType


def _final_validate(config: ConfigType) -> ConfigType:
    filesystem.require_vfs_path(config[filesystem.CONF_FILESYSTEM_ID])
    return config


FINAL_VALIDATE_SCHEMA = _final_validate


async def to_code(config: ConfigType) -> None:
    filesystem.request_vfs_handles(config[filesystem.CONF_FILESYSTEM_ID], files=2)
```

A long call on another task holds up the main loop when the main loop needs the filesystem at the same time. Copying
data and the filesystem code keep the CPU busy during a transfer, so run a task that does much file I/O at priority 1,
the main loop's own, or on core 0 on chips with two cores. At a higher priority on the main loop's core it can hold off
the loop for the whole transfer.

The `filesystem` component is available in ESPHome 2026.12.0 and later (esphome/esphome#23430). `vfs_path` and C
library access are available in ESPHome 2027.1.0 and later (esphome/esphome#23920).
