<script setup lang="ts">
import { ToastClose, ToastRoot, ToastTitle, useToastManager } from "reka-ui";
// Must render inside ToastProvider: the manager lists that provider's toasts.
const { toasts } = useToastManager();
</script>

<template>
  <ToastRoot v-for="toast in toasts" :key="toast.id" :toast="toast" class="toast">
    <svg
      class="toast-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path
        v-if="toast.status === 'error'"
        d="M12 8v5M12 16.5h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
      />
      <path v-else d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
    <ToastTitle class="toast-title" />
    <ToastClose class="toast-close" aria-label="Benachrichtigung schließen">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path d="M6 6l12 12M18 6 6 18" stroke-linecap="round" />
      </svg>
    </ToastClose>
  </ToastRoot>
</template>
