import { createToastManager } from "reka-ui";

// One manager per app instance, so server-rendered requests never share toasts.
export default defineNuxtPlugin(() => ({ provide: { toasts: createToastManager() } }));
