---
title: "TensorFlow Lite Micro invoke lock"
---

The optimized ESP-NN kernels that TensorFlow Lite Micro uses on ESP32 keep their scratch buffers in global
variables. Two interpreters that invoke at the same time, on two tasks, can therefore use each other's buffer, even
when they belong to different components. `tflite_invoke_lock` holds one lock for the whole firmware, and every
component that calls `tflite::MicroInterpreter::Invoke()` takes it around that call. `micro_wake_word` and
`tflite_micro_runtime` do.

## Using the lock

Load the component from the `AUTO_LOAD` list in your component's `__init__.py`:

```python
AUTO_LOAD = ["tflite_invoke_lock"]
```

It has no configuration and generates no code: it is a header. Hold an `InvokeLock` for the duration of `Invoke()`:

```cpp
#include "esphome/components/tflite_invoke_lock/invoke_lock.h"

bool MyComponent::run_model_() {
  tflite_invoke_lock::InvokeLock lock;
  if (!lock.acquired()) {
    ESP_LOGE(TAG, "This task is already invoking a model");
    return false;
  }
  return this->interpreter_->Invoke() == kTfLiteOk;
}
```

The constructor waits while another task holds the lock, and the destructor releases it. The component does not add
`esp-tflite-micro` to the build; the component that owns the interpreter does that.

### Without waiting

`InvokeLock(false)` takes the lock only if it is free. Use it on the main loop, or on any task that has to keep feeding
its watchdog, so that it does not stall behind a long inference on another task. `acquired()` is false when the lock
was busy as well as when this task already holds it, so always check it, and skip or retry later when it is false:

```cpp
void MyComponent::loop() {
  tflite_invoke_lock::InvokeLock lock(false);
  if (!lock.acquired())
    return;  // another task is invoking; try again on the next loop
  this->interpreter_->Invoke();
}
```

`tflite_micro_runtime` takes the lock this way on the main loop.

## Rules

- **Check `acquired()` if a nested call is possible.** The lock is not recursive. A task that already holds it, for
  example in an automation that a log message from a kernel triggered, gets a guard whose `acquired()` is false, and
  must not invoke. A component that only ever invokes from its own task, outside any callback of another
  invocation, cannot nest.
- **Keep the guarded block short.** Other tasks wait for the whole block, so put only `Invoke()` in it. Fill the
  input before it and read the output after it.
- **A long inference delays everyone else.** A caller on the main loop stalls the loop while it waits, and an audio
  task can fall behind its input.
- **Do not block on another lock while you hold this one.** The owner of that lock may be waiting to invoke.
  `InvokeLock::held_by_current_task()` tells code that can run during an invocation to try that lock instead of
  waiting for it.

## Tests

A C++ unit test whose `override_manifest()` replaces `auto_load` must keep `tflite_invoke_lock` in the list, so the
test build contains the header.
