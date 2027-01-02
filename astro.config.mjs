// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import starlightBlog from "starlight-blog";
import mermaid from "astro-mermaid";
import { unified } from "@astrojs/markdown-remark";
import { remarkAlert } from "remark-github-blockquote-alert";
import { authors } from "./src/authors.mjs";

// https://astro.build/config
export default defineConfig({
  site: "https://developers.esphome.io",
  markdown: {
    processor: unified({ remarkPlugins: [remarkAlert] }),
  },
  integrations: [
    mermaid({
      theme: "default",
      autoTheme: true,
      mermaidConfig: {
        layout: "dagre",
        look: "classic",
        state: { wrappingWidth: 200, minNodeWidth: 0 },
      },
    }),
    starlight({
      title: "ESPHome Developer Documentation",
      description: "Documentation for developers contributing to and building components for ESPHome.",
      logo: {
        light: "./src/assets/logo-text.svg",
        dark: "./src/assets/logo-text.svg",
        replacesTitle: true,
      },
      favicon: "/images/favicon.ico",
      customCss: ["./src/styles/alerts.css"],
      editLink: {
        baseUrl: "https://github.com/esphome/developers.esphome.io/edit/main/",
      },
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/esphome/developers.esphome.io",
        },
        {
          icon: "discord",
          label: "Discord",
          href: "https://discord.gg/KhAMKrd",
        },
      ],
      components: {
        // Adds the copyright notice site-wide and Giscus comments on blog posts.
        Footer: "./src/components/Footer.astro",
      },
      plugins: [
        starlightBlog({
          title: "Blog",
          navigation: "header-end",
          authors,
        }),
      ],
      sidebar: [
        {
          label: "Contributing",
          items: [
            "contributing/forks-and-pull-requests",
            "contributing/development-environment",
            "contributing/submitting-your-work",
            {
              label: "Contributing",
              items: ["contributing/code", "contributing/docs", "contributing/translations"],
            },
          ],
        },
        {
          label: "Architecture",
          items: [
            "architecture/overview",
            "architecture/core",
            {
              label: "Components",
              items: [
                "architecture/components",
                {
                  label: "Common hardware interfaces",
                  items: [
                    "architecture/components/bluetooth",
                    "architecture/components/canbus",
                    "architecture/components/gpio",
                    "architecture/components/i2c",
                    "architecture/components/one_wire",
                    "architecture/components/remote_base",
                    "architecture/components/spi",
                    "architecture/components/uart",
                    "architecture/components/usb_host",
                  ],
                },
                "architecture/components/automations",
                "architecture/components/socket_consumption_api",
                "architecture/components/usb_audio",
                "architecture/components/wifi",
                "architecture/components/esp32_tls",
                "architecture/components/esp32",
                "architecture/components/esp32_rmt",
                "architecture/components/ipv4_allow",
                "architecture/components/modbus",
                "architecture/components/modbus_tcp_uart",
                "architecture/components/tcp_client_link",
                "architecture/components/tcp_listener",
                "architecture/components/tcp_uart",
                "architecture/components/serial_proxy",
                "architecture/components/web_server_idf",
                "architecture/components/mdns",
                "architecture/components/ota",
                "architecture/components/ethernet",
                "architecture/components/openthread",
                "architecture/components/canopen",
                "architecture/components/sendspin",
                "architecture/components/tflite_audio_engine",
                "architecture/components/tflite_audio_window",
                "architecture/components/runtime_image",
                "architecture/components/rtttl",
                "architecture/components/storage",
                "architecture/components/filesystem",
                "architecture/components/deep_sleep",
                "architecture/components/sx126x",
                "architecture/components/sx127x",
                "architecture/components/gps",
                "architecture/components/aes_ccm",
                "architecture/components/advanced",
                {
                  label: "Entity base classes",
                  collapsed: true,
                  items: [
                    "architecture/components/alarm_control_panel",
                    "architecture/components/binary_sensor",
                    "architecture/components/button",
                    "architecture/components/climate",
                    "architecture/components/cover",
                    "architecture/components/display",
                    "architecture/components/event",
                    "architecture/components/fan",
                    "architecture/components/light",
                    "architecture/components/lock",
                    "architecture/components/media_player",
                    "architecture/components/microphone",
                    "architecture/components/motion",
                    "architecture/components/number",
                    "architecture/components/output",
                    "architecture/components/select",
                    "architecture/components/sensor",
                    "architecture/components/speaker",
                    "architecture/components/switch",
                    "architecture/components/text",
                    "architecture/components/text_sensor",
                    "architecture/components/time",
                    "architecture/components/touchscreen",
                    "architecture/components/valve",
                  ],
                },
              ],
            },
            {
              label: "API",
              items: ["architecture/api", "architecture/api/protocol_details"],
            },
            {
              label: "Logging",
              items: ["architecture/logging/overview", "architecture/logging/best_practices"],
            },
            {
              label: "CI",
              items: ["architecture/ci", "architecture/ci/component_tests"],
            },
          ],
        },
      ],
    }),
  ],
});
