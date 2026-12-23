<script setup lang="ts">
import { ToastProvider, ToastViewport } from "reka-ui";
const { $toasts } = useNuxtApp();
</script>

<template>
  <ToastProvider :toast-manager="$toasts" label="Benachrichtigung" :duration="5000" :limit="3">
    <AppToastList />
    <!-- Bottom right; on phones across the width and above the signed-in tab bar. -->
    <ToastViewport
      class="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col-reverse gap-2 outline-none max-phone:right-4 max-phone:left-4 max-phone:w-auto max-phone:group-data-tab-bar/shell:bottom-[calc(61px+0.75rem+env(safe-area-inset-bottom))]"
      label="Benachrichtigungen ({hotkey})"
    />
  </ToastProvider>
</template>
