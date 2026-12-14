<script setup lang="ts">
/* ----------------------------------------------------------------------------
// File : app\app.vue
---------------------------------------------------------------------------- */

// ----------------------------------------------------------------------------
import { DayjsFormat, DayjsInit } from "nuxt-hs-ui/utils/dayjs";
// ----------------------------------------------------------------------------
// ----------------------------------------------------------------------------
DayjsInit();
// ----------------------------------------------------------------------------
const hsIsMobile = useHsIsMobile();
onMounted(() => hsIsMobile.init());
useHead({
  meta: [
    { "http-equiv": "refresh", content: "" },
    {
      name: "viewport",
      content: "width=device-width, initial-scale=1.0,maximum-scale=1.0",
    },
    { name: "format-detection", content: "telephone=no" },
    { name: "theme-color", content: "#183C5E" },
    { name: "apple-mobile-web-app-title", content: "LogiNavi" },
    {
      name: "apple-mobile-web-app-status-bar-style",
      content: "black-translucent",
    },
    { name: "mobile-web-app-capable", content: "yes" },
  ],
  link: [
    // ---------------------------------------------------
    {
      rel: "stylesheet",
      href: "/assets/plugin/font-awesome/css/regular.min.css",
    },
    {
      rel: "stylesheet",
      href: "/assets/plugin/font-awesome/css/solid.min.css",
    },
    // ---------------------------------------------------
    // Noto Sans JP は @nuxt/fonts(@nuxt/ui 同梱) が main.css の font-family を検出して
    // ビルド時にセルフホストするため、Google Fonts への外部リンクは不要
  ],
  bodyAttrs: {
    class: () => {
      return [hsIsMobile.isIPhone ? "ios-safari" : ""].join(" ");
    },
  },
});

// ---------------------------------------------------
// [ stores ]
const hsMisc = useHsMisc();
onMounted(() => {});
const { public: pConfig } = useRuntimeConfig();

onMounted(async () => {
  const ts = DayjsFormat(pConfig.startAt, "YYYY-MM-DD HH:mm");
  console.info(
    `${pConfig.app.nameKey} [ v.${pConfig.app.version} ]  ${ts}  ${pConfig.app.env}`
  );
  hsMisc.init();
});
</script>

<template>
  <Teleport to="body">
    <Toast />
    <WindowLoader />
    <ModalBg />
    <Dialog />
  </Teleport>
  <NuxtPage />
</template>
