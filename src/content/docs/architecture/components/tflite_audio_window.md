---
title: "TFLite Audio Window"
---

`tflite_audio_window` holds two plain C++ classes for audio models. It has no YAML and no dependencies. A component
loads it with `AUTO_LOAD = ["tflite_audio_window"]`.

## DetectionWindow

The sliding average of a model's probabilities, quantized to 0-255, with the cool-off of `micro_wake_word`.

```cpp
#include "esphome/components/tflite_audio_window/detection_window.h"

this->window_.init(5);  // once, at least 1

// after each inference
this->window_.add(probability);
// for each feature slice
this->window_.count_feature(cutoff);

if (this->window_.detect(cutoff)) {
  this->window_.reset();
}
```

`detect()` is true once for each new probability that leaves the average above the cutoff. After `init()` and
`reset()`, `COOL_OFF_FEATURES` (100) slices below the cutoff must pass first. `exceeds()` compares the average without
the cool-off, for a voice activity model. `average()` and `maximum()` report the window.

## InputAssembler

Fills a model input from feature slices and says when to run the model.

```cpp
#include "esphome/components/tflite_audio_window/input_assembler.h"

if (!this->input_.init(slices, 40, interval))
  return false;  // no memory for the window

if (this->input_.add(tensor->data.int8, features)) {
  // invoke the model
}
```

With an `interval` of 0, the slices fill the input in order and `add()` is true once per full stride, as a streaming
model needs. Otherwise the latest slices are kept in a window, and `add()` is true every `interval` slices once the
window is full, for a model without internal state. `reset()` forgets the slices; `release()` frees the window.

The same header has `is_probability_quantization()`, which checks for a 1/256 scale, and `class_probability()`, which
reads one class of a `uint8` or `int8` output as 0-255.

It is available in ESPHome 2027.1.0 and later (esphome/esphome#24316).
