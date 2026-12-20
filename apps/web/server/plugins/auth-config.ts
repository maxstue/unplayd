import { validateAuthConfig } from "../auth/config";
import { validateApiConfig } from "../proxy";
import { defineNitroPlugin, useRuntimeConfig } from "#imports";

export default defineNitroPlugin(() => {
  validateAuthConfig(useRuntimeConfig());
  validateApiConfig(useRuntimeConfig());
});
