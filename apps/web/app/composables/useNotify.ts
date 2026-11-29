import { toastNotifier, type Notifier } from "../utils/notifier";

/** Returns the app-wide {@link Notifier}; its toasts survive page changes. */
export function useNotify(): Notifier {
  return toastNotifier(useNuxtApp().$toasts);
}
