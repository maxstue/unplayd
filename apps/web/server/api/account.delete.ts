import { clerkClient } from "@clerk/nuxt/server";
import { defineEventHandler } from "h3";
import { deleteAccount } from "../auth/account";
import { useRuntimeConfig } from "#imports";

export default defineEventHandler((event) =>
  deleteAccount(event, useRuntimeConfig(event), (userId) =>
    // The SDK bundles duplicate H3 declarations; its runtime uses Nuxt's H3.
    clerkClient(event as never).users.deleteUser(userId),
  ),
);
