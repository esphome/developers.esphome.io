---
title: "Ethernet and Network Listener Interfaces Deprecated in Favor of Callbacks"
date: 2026-12-17
authors: bdraco
---

Components that follow Ethernet or the active network interface now register a method with `bind_method` through
`add_ip_state_callback()`, `add_connect_state_callback()` and `add_active_interface_callback()`. The
`add_ip_state_listener()`, `add_connect_state_listener()` and `add_active_interface_listener()` methods warn at compile
time in **ESPHome 2027.1.0**, and the Python helpers `ethernet.register_connect_state_listener()` and
`network.register_active_interface_listener()` log a warning when the configuration is compiled. The
`EthernetIPStateListener`, `EthernetConnectStateListener` and `network::ActiveInterfaceListener` interfaces have no
warning of their own. All of them still work and will be removed in **ESPHome 2027.7.0**.

<!-- excerpt -->

## Background

**[PR #24456](https://github.com/esphome/esphome/pull/24456): Register Ethernet listeners with bind_method**
**[PR #24457](https://github.com/esphome/esphome/pull/24457): Register active interface listeners with bind_method**

These follow the Wi-Fi change in [PR #24452](https://github.com/esphome/esphome/pull/24452). A listener interface adds a
vtable to every subscriber; the callbacks are kept in fixed lists sized at build time, so RAM is unchanged and flash is
smaller.

## Migration Guide

```cpp
// Before (deprecated, removed in 2027.7.0)
class MyComponent : public Component, public ethernet::EthernetConnectStateListener {
 public:
  void setup() override { ethernet::global_eth_component->add_connect_state_listener(this); }
  void on_ethernet_connect_state(bool connected) override { /* ... */ }
};

// After
class MyComponent : public Component {
 public:
  void setup() override {
    ethernet::global_eth_component->add_connect_state_callback(bind_method<&MyComponent::on_connect_>(this));
  }

 protected:
  void on_connect_(bool connected) { /* ... */ }
};
```

| Deprecated | Use | Handler arguments |
| --- | --- | --- |
| `add_ip_state_listener(EthernetIPStateListener *)` | `add_ip_state_callback(bind_method<&MyComponent::on_ip_>(this))` | `const network::IPAddresses &ips, const network::IPAddress &dns1, const network::IPAddress &dns2` |
| `add_connect_state_listener(EthernetConnectStateListener *)` | `add_connect_state_callback(bind_method<&MyComponent::on_connect_>(this))` | `bool connected` |
| `add_active_interface_listener(ActiveInterfaceListener *)` | `add_active_interface_callback(bind_method<&MyComponent::on_active_interface_>(this))` | `network::NetworkInterface interface` |

In Python, replace the helpers that registered the listener for you:

```python
# Ethernet connect state: was `await ethernet.register_connect_state_listener(var)`
ethernet.request_connect_state_listener()  # then add_connect_state_callback() in setup()

# Active interface: was `if await network.register_active_interface_listener(var): ...`
if (net := await network.request_active_interface_listener()) is not None:
    cg.add(var.follow_network(net))  # your method that calls add_active_interface_callback()
```

`ethernet.request_ethernet_ip_state_listener()` is now `ethernet.request_ip_state_listener()`
([PR #24458](https://github.com/esphome/esphome/pull/24458)); the old name still works as an alias that logs a warning
until 2027.7.0. Call it from `to_code` once for each `add_ip_state_callback()`.

## Timeline

- **ESPHome 2027.1.0:** the `add_*_callback()` methods and request helpers added; the listener interfaces,
  `add_*_listener()` and the `register_*` Python helpers deprecated
- **ESPHome 2027.7.0:** the deprecated interfaces, methods and helpers removed

## Finding Code That Needs Updates

```bash
grep -rnE 'Ethernet(IPState|ConnectState)Listener|ActiveInterfaceListener|add_(ip_state|connect_state|active_interface)_listener|register_(connect_state|active_interface)_listener|request_ethernet_ip_state_listener' your_component/
```

The `add_*_callback()` methods and the `request_*_listener()` helpers shown above are available in ESPHome 2027.1.0
and later ([esphome/esphome#24456](https://github.com/esphome/esphome/pull/24456),
[esphome/esphome#24457](https://github.com/esphome/esphome/pull/24457),
[esphome/esphome#24458](https://github.com/esphome/esphome/pull/24458)).

## Questions?

If you have questions about migrating your external component, please ask in:

- [ESPHome Discord](https://discord.gg/KhAMKrd) - #devs channel
- [ESPHome GitHub Discussions](https://github.com/esphome/esphome/discussions)
