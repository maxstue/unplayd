import type { CaptureResult, PostHogConfig } from "posthog-js";
import { removeExceptionMessages } from "#shared/exceptions";
import type { GameStatus } from "#shared/library";
import { withoutShareId } from "#shared/lists";

/** Product events and their properties. They never contain titles, search terms, notes or IDs. */
export interface AnalyticsEvents {
  search_performed: { results: number };
  game_added: { source: "status" | "favorite" | "review" };
  status_changed: { status: GameStatus };
  next_game_used: { found: boolean };
  list_created: Record<string, never>;
  list_shared: Record<string, never>;
  evening_logged: { note: boolean };
  account_deleted: Record<string, never>;
}
export type Track = <Name extends keyof AnalyticsEvents>(
  name: Name,
  properties: AnalyticsEvents[Name],
) => void;

const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0] ?? url;

/**
 * Removes what can hold user input or opens a shared list: query strings of URL properties, share
 * IDs and exception messages.
 */
export function removePrivateText(event: CaptureResult | null) {
  if (event) {
    removeExceptionMessages(event.properties);
    for (const properties of [event.properties, event.$set, event.$set_once]) {
      for (const [name, value] of Object.entries(properties ?? {})) {
        if (typeof value === "string" && /^(?:https?:\/)?\//.test(value)) {
          properties![name] = withoutShareId(withoutQuery(value));
        }
      }
    }
  }
  return event;
}

/**
 * PostHog settings: page views and explicit events only, without cookies, browser storage, person
 * profiles, recordings or remotely loaded code.
 *
 * @param origin - The app's origin, whose `/ingest` route relays events to PostHog.
 */
export function analyticsConfig(origin: string): Partial<PostHogConfig> {
  return {
    api_host: `${origin}/ingest`,
    ui_host: "https://eu.posthog.com",
    cookieless_mode: "always",
    person_profiles: "never",
    capture_pageview: "history_change",
    capture_pageleave: false,
    autocapture: false,
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_session_recording: true,
    disable_surveys: true,
    advanced_disable_flags: true,
    // Page titles contain game titles.
    property_denylist: ["title"],
    before_send: removePrivateText,
  };
}
