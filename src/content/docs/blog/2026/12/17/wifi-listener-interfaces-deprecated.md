---
title: "Wi-Fi Listener Interfaces Deprecated in Favor of Callbacks"
date: 2026-12-17
authors: bdraco
---

Components that follow Wi-Fi state now register a method with `bind_method<&MyComponent::handler>(this)`
(esphome/esphome#24454) through `add_ip_state_callback()`, `add_scan_results_callback()`, `add_connect_state_callback()`
or `add_power_save_callback()` on `wifi::global_wifi_component`. The `add_*_listener()` methods still work, warn at
compile time in **ESPHome 2027.1.0**, and will be removed in **ESPHome 2027.7.0** together with the
`WiFiIPStateListener`, `WiFiScanResultsListener`, `WiFiConnectStateListener` and `WiFiPowerSaveListener` interfaces,
which have no warning of their own.

<!-- excerpt -->

## Background

**[PR #24452](https://github.com/esphome/esphome/pull/24452): Register Wi-Fi listeners with bind_method**

A listener interface adds a vtable to every subscriber. The callbacks are stored in fixed lists sized at build time, so
RAM is unchanged and flash is smaller.

## Migration Guide

Request the slot from `to_code` with `wifi.request_ip_state_listener()`, `request_scan_results_listener()`,
`request_connect_state_listener()` or `request_power_save_listener()`
([PR #24458](https://github.com/esphome/esphome/pull/24458)). The older `wifi.request_wifi_*_listener()` names still
work as aliases that log a warning, and are removed in 2027.7.0.

```cpp
// Before (deprecated, removed in 2027.7.0)
class MyComponent : public Component, public wifi::WiFiConnectStateListener {
 public:
  void setup() override { wifi::global_wifi_component->add_connect_state_listener(this); }
  void on_wifi_connect_state(StringRef ssid, std::span<const uint8_t, 6> bssid) override { /* ... */ }
};

// After
class MyComponent : public Component {
 public:
  void setup() override {
    wifi::global_wifi_component->add_connect_state_callback(bind_method<&MyComponent::on_connect_>(this));
  }

 protected:
  void on_connect_(StringRef ssid, std::span<const uint8_t, 6> bssid) { /* ... */ }
};
```

| Deprecated | Use | Handler arguments |
| --- | --- | --- |
| `add_ip_state_listener(WiFiIPStateListener *)` | `add_ip_state_callback(bind_method<&MyComponent::on_ip_>(this))` | `const network::IPAddresses &ips, const network::IPAddress &dns1, const network::IPAddress &dns2` |
| `add_scan_results_listener(WiFiScanResultsListener *)` | `add_scan_results_callback(bind_method<&MyComponent::on_scan_>(this))` | `const wifi_scan_vector_t<WiFiScanResult> &results` |
| `add_connect_state_listener(WiFiConnectStateListener *)` | `add_connect_state_callback(bind_method<&MyComponent::on_connect_>(this))` | `StringRef ssid, std::span<const uint8_t, 6> bssid` |
| `add_power_save_listener(WiFiPowerSaveListener *)` | `add_power_save_callback(bind_method<&MyComponent::on_power_save_>(this))` | `WiFiPowerSaveMode mode` |

## Supporting Multiple ESPHome Versions

The class inherits the listener only on older releases, and the handler keeps the listener's method name:

```cpp
#include "esphome/core/version.h"

class MyComponent : public Component
#if ESPHOME_VERSION_CODE < VERSION_CODE(2027, 1, 0)
    , public wifi::WiFiConnectStateListener
#endif
{
 public:
  void setup() override {
#if ESPHOME_VERSION_CODE >= VERSION_CODE(2027, 1, 0)
    wifi::global_wifi_component->add_connect_state_callback(bind_method<&MyComponent::on_wifi_connect_state>(this));
#else
    wifi::global_wifi_component->add_connect_state_listener(this);
#endif
  }
  void on_wifi_connect_state(StringRef ssid, std::span<const uint8_t, 6> bssid) { /* ... */ }
};
```

Releases before 2027.1.0 only have the `request_wifi_*_listener()` names:

```python
request = getattr(wifi, "request_connect_state_listener", None) or wifi.request_wifi_connect_state_listener
request()
```

## Timeline

- **ESPHome 2027.1.0:** `add_*_callback()` and the short `request_*_listener()` names added; the listener interfaces,
  `add_*_listener()` and `request_wifi_*_listener()` deprecated
- **ESPHome 2027.7.0:** the listener interfaces, `add_*_listener()` and `request_wifi_*_listener()` removed

## Finding Code That Needs Updates

```bash
grep -rnE 'WiFi(IPState|ScanResults|ConnectState|PowerSave)Listener|add_(ip_state|scan_results|connect_state|power_save)_listener|request_wifi_[a-z_]+_listener' your_component/
```

The `add_*_callback()` methods are available in ESPHome 2027.1.0 and later
([esphome/esphome#24452](https://github.com/esphome/esphome/pull/24452)).

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)
