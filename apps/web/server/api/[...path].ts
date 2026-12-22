import { defineEventHandler } from "h3";
import { proxyApi } from "../proxy";
import { useRuntimeConfig } from "#imports";

export default defineEventHandler((event) => proxyApi(event, useRuntimeConfig(event)));
