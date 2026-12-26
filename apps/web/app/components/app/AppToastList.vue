<script setup lang="ts">
import { ToastClose, ToastRoot, ToastTitle, useToastManager } from "reka-ui";
// Must render inside ToastProvider: the manager lists that provider's toasts.
const { toasts } = useToastManager();
</script>

<template>
  <ToastRoot
    v-for="toast in toasts"
    :key="toast.id"
    :toast="toast"
    class="group/toast grid grid-cols-[auto_1fr_auto] items-center gap-[0.65rem] rounded-2xl border bg-card py-3 pr-3 pl-[0.9rem] text-sm/snug text-foreground shadow-toast focus-visible:outline-offset-2 data-limited:hidden data-[status=error]:border-[color-mix(in_srgb,var(--destructive)_45%,var(--border))] data-[swipe=cancel]:translate-x-0 data-[swipe=move]:translate-x-(--reka-toast-swipe-move-x) motion-safe:data-[state=closed]:animate-toast-out motion-safe:data-[state=open]:animate-toast-in motion-safe:data-[swipe=cancel]:transition-transform motion-safe:data-[swipe=cancel]:duration-160 motion-safe:data-[swipe=cancel]:ease-out motion-safe:data-[swipe=end]:animate-toast-swipe-out"
  >
    <svg
      class="size-[1.1rem] text-primary group-data-[status=error]/toast:text-destructive"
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
    <ToastTitle class="wrap-anywhere" />
    <ToastClose
      class="grid w-7 place-items-center rounded-[0.5rem] border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
      aria-label="Benachrichtigung schließen"
    >
      <svg
        class="size-[0.95rem]"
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
