<script setup lang="ts">
import { ToastProvider, ToastViewport } from "reka-ui";
const { $toasts } = useNuxtApp();
</script>

<template>
  <ToastProvider :toast-manager="$toasts" label="Benachrichtigung" :duration="5000" :limit="3">
    <AppToastList />
    <ToastViewport class="toast-viewport" label="Benachrichtigungen ({hotkey})" />
  </ToastProvider>
</template>
