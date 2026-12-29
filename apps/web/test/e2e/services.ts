import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { components } from "../../shared/generated/api";

type Schemas = components["schemas"];
type Game = Schemas["Game"];
/** What the fixture stores per entry; responses add the game and platform like the API. */
type Stored = Omit<Schemas["LibraryEntry"], "game" | "platform"> & { platformId: string | null };

const knight = "10000000-0000-4000-8000-000000000001";
const celeste = "10000000-0000-4000-8000-000000000002";
const platform = { id: "20000000-0000-4000-8000-000000000001", name: "PC" };
function game(id: string, title: string, parent: Game["parent"] = null): Game {
  return {
    id,
    title,
    kind: parent ? "dlc" : "game",
    parent,
    coverUrl: null,
    platforms: parent ? [] : [platform],
    isActive: true,
    updatedAt: "2026-01-01T00:00:00Z",
    release: null,
  };
}
const games = [game(knight, "Hollow Knight"), game(celeste, "Celeste")];
const extra = (title: string, index: number) =>
  game(`30000000-0000-4000-8000-00000000000${index}`, title, {
    id: knight,
    title: "Hollow Knight",
  });
const edition = { ...extra("Voidheart Edition", 0), kind: "edition" as const };
const dlcs = ["Hidden Dreams", "The Grimm Troupe", "Lifeblood", "Godmaster"].map((title, index) =>
  extra(title, index + 1),
);
const silksong = {
  ...game("10000000-0000-4000-8000-000000000003", "Hollow Knight: Silksong"),
  release: { date: "2099-03-31", precision: "quarter" as const },
};
const hades = {
  ...game("10000000-0000-4000-8000-000000000004", "Hades II"),
  release: { date: "2025-09-25", precision: "day" as const },
};
/** Enough new games for a second page. */
const newGames = [
  silksong,
  games[0]!,
  ...Array.from({ length: 28 }, (_, index) =>
    game(`50000000-0000-4000-8000-0000000000${index + 10}`, `Neuheit ${index + 3}`),
  ),
];
const catalog = [...new Set([...games, silksong, hades, edition, ...dlcs, ...newGames])];

function stored(gameId: string, ownership: Stored["ownership"] = "owned"): Stored {
  return {
    id: gameId,
    gameId,
    platformId: ownership === "owned" ? platform.id : null,
    ownership,
    status: "backlog",
    favorite: false,
    rating: null,
    note: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    statusChangedAt: null,
  };
}
function view({ platformId, ...entry }: Stored): Schemas["LibraryEntry"] {
  const { id, title, kind, coverUrl, release } = catalog.find((item) => item.id === entry.gameId)!;
  return {
    ...entry,
    game: { id, title, kind, coverUrl, isActive: !inactive, release },
    platform: platformId ? platform : null,
  };
}
function embedded(entry: Stored | undefined) {
  if (!entry) {
    return null;
  }
  const { game: _game, ...rest } = view(entry);
  return rest;
}

type Event = Schemas["LibraryEvent"];
let libraries: Record<string, Stored[]>;
let events: Record<string, Event[]>;
/** Records an event of a library game, as the API does for status changes and logged days. */
function record(
  user: string,
  entry: Stored,
  kind: Event["kind"],
  note: string | null = null,
  occurredAt = new Date().toISOString(),
) {
  const { game } = view(entry);
  const event: Event = {
    id: randomUUID(),
    game,
    kind,
    note,
    rating: entry.rating,
    occurredAt,
  };
  events[user]!.unshift(event);
  events[user]!.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  return event;
}
/** A list of the fixture; the API adds games and the reader's entries. */
interface StoredList {
  owner: string;
  info: Omit<Schemas["GameList"], "items">;
  items: { gameId: string; note: string | null }[];
}
let lists: StoredList[] = [];
let failLibrary = false;
let failDelete = false;
let inactive = false;
let pendingSearch = false;
let showCharts = false;
let pendingStoredSearch = false;
let holdStatus = false;
let failStatus = false;
let releaseStatus: (() => void) | undefined;
function reset() {
  releaseStatus?.();
  releaseStatus = undefined;
  libraries = { alice: [stored(knight)], bob: [stored(celeste)] };
  events = { alice: [], bob: [] };
  lists = [];
  failLibrary = false;
  failDelete = false;
  inactive = false;
  pendingSearch = false;
  showCharts = false;
  pendingStoredSearch = false;
  holdStatus = false;
  failStatus = false;
}
reset();

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of request) {
    raw += String(chunk);
  }
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}
function json(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(status === 204 ? undefined : JSON.stringify(data));
}
/** Answers with the contract's error body, as the API does. */
function fail(response: ServerResponse, status: number) {
  const codes: Record<number, string> = {
    401: "unauthorized",
    404: "not_found",
    503: "unavailable",
  };
  json(response, { error: { code: codes[status], message: "Fixture", requestId: "e2e" } }, status);
}
async function control(path: string, request: IncomingMessage, response: ServerResponse) {
  if (path === "/control/reset") {
    reset();
  } else if (path === "/control/config") {
    const config = await body(request);
    failLibrary = typeof config.failLibrary === "boolean" ? config.failLibrary : failLibrary;
    failDelete = typeof config.failDelete === "boolean" ? config.failDelete : failDelete;
    inactive = typeof config.inactive === "boolean" ? config.inactive : inactive;
    pendingSearch =
      typeof config.pendingSearch === "boolean" ? config.pendingSearch : pendingSearch;
    pendingStoredSearch =
      typeof config.pendingStoredSearch === "boolean"
        ? config.pendingStoredSearch
        : pendingStoredSearch;
    showCharts = typeof config.showCharts === "boolean" ? config.showCharts : showCharts;
    failStatus = typeof config.failStatus === "boolean" ? config.failStatus : failStatus;
    holdStatus = typeof config.holdStatus === "boolean" ? config.holdStatus : holdStatus;
  } else if (path === "/control/state") {
    return json(response, { statusPending: Boolean(releaseStatus), libraries });
  } else if (path === "/control/release-status") {
    holdStatus = false;
    releaseStatus?.();
    releaseStatus = undefined;
  }
  json(response, { ok: true });
}
function catalogRoute(path: string, url: URL, response: ServerResponse, entries: Stored[]) {
  const byGame = (id: string) => embedded(entries.find((entry) => entry.gameId === id));
  if (path === "/games" || path === "/games/suggestions") {
    if (path === "/games" && pendingSearch) {
      pendingSearch = false;
      response.setHeader("Retry-After", "1");
      return fail(response, 503);
    }
    const query = url.searchParams.get("query")?.toLowerCase() ?? "";
    const refreshPending = path === "/games" && pendingStoredSearch;
    if (path === "/games") {
      pendingStoredSearch = false;
    }
    return json(response, {
      items: games
        .filter((item) => item.title.toLowerCase().includes(query))
        .map((item) => ({
          game: item,
          childCounts: [],
          matchedChildren: [],
          libraryEntry: byGame(item.id),
        })),
      nextCursor: null,
      ...(refreshPending ? { refreshPending: true } : {}),
    });
  }
  if (path === "/games/charts") {
    return json(response, {
      recent: showCharts ? [{ game: silksong, releasedAt: "2026-12-04T00:00:00Z" }] : [],
      upcoming: [],
      played: showCharts ? [{ game: hades, releasedAt: null }] : [],
      refreshPending: false,
    } satisfies Schemas["GameCharts"]);
  }
  const chart = path.match(/^\/games\/charts\/(\w+)$/)?.[1];
  if (chart) {
    const from = Number(url.searchParams.get("cursor") ?? 0);
    const listed = showCharts && chart === "recent" ? newGames : [];
    return json(response, {
      items: listed.slice(from, from + 24).map((item) => ({
        game: item,
        releasedAt: "2026-12-04T00:00:00Z",
        libraryEntry: byGame(item.id),
      })),
      nextCursor: from + 24 < listed.length ? String(from + 24) : null,
      refreshPending: false,
    } satisfies Schemas["GameChartPage"]);
  }
  const found = catalog.find((item) => path === `/games/${item.id}`);
  if (!found) {
    return fail(response, 404);
  }
  const children =
    found.id === knight
      ? [
          { kind: "edition", games: [edition] },
          { kind: "dlc", games: dlcs },
        ]
      : [];
  return json(response, {
    game: found,
    backdropUrl: null,
    children,
    libraryEntry: byGame(found.id),
  });
}
async function timeline(
  path: string,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  user: string,
) {
  if (request.method === "POST") {
    const { gameId, note, occurredAt } = await body(request);
    const entry = libraries[user]!.find((item) => item.gameId === gameId);
    return entry
      ? json(
          response,
          record(user, entry, "played", note as string | null, occurredAt as string | undefined),
          201,
        )
      : fail(response, 404);
  }
  if (request.method === "DELETE") {
    events[user] = events[user]!.filter(({ id }) => path !== `/library/events/${id}`);
    return json(response, null, 204);
  }
  const [gameId, from, to] = ["gameId", "from", "to"].map((name) => url.searchParams.get(name));
  const items = events[user]!.filter(
    ({ game, occurredAt }) =>
      (!gameId || game.id === gameId) &&
      (!from || new Date(occurredAt) >= new Date(from)) &&
      (!to || new Date(occurredAt) < new Date(to)),
  );
  return json(response, { items });
}
async function library(
  path: string,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  user: string,
) {
  const entries = libraries[user]!;
  const has = (name: string) => url.searchParams.has(name);
  const param = (name: string) => url.searchParams.get(name);
  if (path === "/library/overview") {
    const statuses = { backlog: 0, playing: 0, paused: 0, completed: 0, dropped: 0 };
    for (const item of entries) {
      statuses[item.status] += Number(item.ownership !== "wishlist");
    }
    return json(response, {
      total: entries.length,
      wishlist: entries.filter((item) => item.ownership === "wishlist").length,
      statuses,
    });
  }
  if (path === "/library/stats") {
    const ownership = { owned: 0, wishlist: 0, subscription: 0 };
    const ratings = Array.from({ length: 10 }, () => 0);
    for (const item of entries) {
      ownership[item.ownership]++;
      if (item.rating) {
        ratings[item.rating - 1]!++;
      }
    }
    const games = entries.filter((item) => item.platformId).length;
    return json(response, {
      ownership,
      ratings,
      platforms: games ? [{ ...platform, games }] : [],
    });
  }
  if (path === "/library/platforms") {
    return json(response, { items: entries.some((item) => item.platformId) ? [platform] : [] });
  }
  if (path === "/library/next-game") {
    // Deterministic: the first matching backlog entry that is not excluded, else the excluded one.
    const candidates = entries.filter(
      (item) =>
        item.status === "backlog" &&
        item.ownership !== "wishlist" &&
        (!has("platformId") || item.platformId === param("platformId")),
    );
    const drawn =
      candidates.find((item) => item.gameId !== param("excludeGameId")) ?? candidates[0];
    return json(response, { entry: drawn ? view(drawn) : null });
  }
  if (path === "/library" && request.method === "GET") {
    if (failLibrary) {
      return fail(response, 503);
    }
    const coming = (item: Stored) => (view(item).game.release?.date ?? "") > "2026-12-04";
    const items = entries.filter(
      (item) =>
        (!has("release") || coming(item) === (param("release") === "upcoming")) &&
        (!has("status") ||
          (item.ownership !== "wishlist" &&
            (item.status === param("status") ||
              (param("status") === "played" && !["backlog", "playing"].includes(item.status))))) &&
        (!has("platformId") || item.platformId === param("platformId")) &&
        (!has("favorite") || item.favorite) &&
        (!has("ownership") || item.ownership === param("ownership")) &&
        (!has("playable") || item.ownership !== "wishlist") &&
        view(item)
          .game.title.toLowerCase()
          .includes(param("query")?.toLowerCase() ?? ""),
    );
    if (param("sort") === "release") {
      items.sort((a, b) => Number(coming(b)) - Number(coming(a)));
    }
    return json(response, { items: items.map(view), nextCursor: null });
  }
  if (path === "/library" && request.method === "POST") {
    const input = await body(request);
    const added = {
      ...stored(String(input.gameId), input.ownership as Stored["ownership"]),
      platformId: (input.platformId as string | null) ?? null,
    };
    entries.push(added);
    return json(response, view(added), 201);
  }
  const gameId = path.split("/")[2]!;
  let selected = entries.find((item) => item.gameId === gameId);
  if (request.method === "PATCH") {
    const input = await body(request);
    if (!selected) {
      if (!Object.values(input).some((value) => value !== null && value !== false)) {
        return fail(response, 404);
      }
      selected = stored(gameId, "wishlist");
      entries.push(selected);
    }
    if ("status" in input) {
      if (holdStatus) {
        await new Promise<void>((resolve) => {
          releaseStatus = resolve;
        });
      }
      if (failStatus) {
        return fail(response, 503);
      }
    }
    const statusChanged = "status" in input && input.status !== selected.status;
    if ("status" in input && selected.ownership === "wishlist") {
      selected.ownership = "owned";
    }
    Object.assign(selected, input);
    if (selected.ownership === "wishlist") {
      selected.status = "backlog";
    }
    if (statusChanged) {
      selected.statusChangedAt = new Date().toISOString();
      record(user, selected, selected.status);
    }
    return json(response, view(selected));
  }
  if (request.method === "DELETE") {
    if (failDelete) {
      return fail(response, 503);
    }
    libraries[user] = entries.filter((item) => item !== selected);
    events[user] = events[user]!.filter(({ game }) => game.id !== gameId);
    return json(response, null, 204);
  }
  return selected ? json(response, view(selected)) : fail(response, 404);
}
function listItems(list: StoredList, user: string): Schemas["GameListItem"][] {
  return list.items.map(({ gameId, note }) => ({
    game: view(stored(gameId)).game,
    note,
    libraryEntry: embedded(libraries[user]?.find((entry) => entry.gameId === gameId)),
  }));
}
async function listRoute(
  path: string,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  user: string,
) {
  const [, , listId, , gameId] = path.split("/");
  const own = lists.filter((list) => list.owner === user);
  if (!listId && request.method === "GET") {
    return json(response, {
      items: own.map((list) => ({
        ...list.info,
        games: list.items.length,
        completed: listItems(list, user).filter(
          ({ libraryEntry }) => libraryEntry?.status === "completed",
        ).length,
        coverUrls: listItems(list, user)
          .flatMap(({ game: listed }) => listed.coverUrl ?? [])
          .slice(0, 5),
        hasNote: list.items.some(
          (item) => item.gameId === url.searchParams.get("gameId") && !!item.note,
        ),
        hasGame: list.items.some((item) => item.gameId === url.searchParams.get("gameId")),
      })),
    } satisfies Schemas["GameLists"]);
  }
  if (!listId) {
    const input = (await body(request)) as Schemas["CreateGameList"];
    const list: StoredList = {
      owner: user,
      info: {
        id: randomUUID(),
        name: input.name,
        description: input.description ?? null,
        ranked: input.ranked ?? false,
        shareId: null,
        updatedAt: new Date().toISOString(),
      },
      items: input.gameId ? [{ gameId: input.gameId, note: null }] : [],
    };
    lists.unshift(list);
    return json(response, { ...list.info, items: listItems(list, user) }, 201);
  }
  const list = own.find(({ info }) => info.id === listId);
  if (!list) {
    return fail(response, 404);
  }
  if (gameId) {
    const index = list.items.findIndex((item) => item.gameId === gameId);
    if (request.method === "PUT" && index < 0) {
      list.items.push({ gameId, note: null });
    } else if (request.method === "DELETE") {
      list.items.splice(index, 1);
    } else if (request.method === "PATCH") {
      const input = (await body(request)) as Schemas["GameListItemPatch"];
      const [item] = list.items.splice(index, 1);
      item!.note = input.note === undefined ? item!.note : input.note;
      list.items.splice((input.position ?? index + 1) - 1, 0, item!);
    }
    return json(response, null, 204);
  }
  if (request.method === "DELETE") {
    lists = lists.filter((item) => item !== list);
    return json(response, null, 204);
  }
  if (request.method === "PATCH") {
    const { shared, ...texts } = (await body(request)) as Schemas["GameListPatch"];
    Object.assign(list.info, texts);
    if (shared !== undefined) {
      list.info.shareId = shared ? (list.info.shareId ?? randomUUID()) : null;
    }
  }
  return json(response, { ...list.info, items: listItems(list, user) });
}
function sharedList(path: string, response: ServerResponse, user: string) {
  const list = lists.find(({ info }) => info.shareId && path === `/shared-lists/${info.shareId}`);
  if (!list) {
    return fail(response, 404);
  }
  const { id, name, description, ranked } = list.info;
  return json(response, {
    name,
    description,
    ranked,
    ownListId: list.owner === user ? id : null,
    items: listItems(list, user),
  } satisfies Schemas["SharedGameList"]);
}
async function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url!, "http://127.0.0.1:9347");
  const path = url.pathname;
  if (path === "/health/live") {
    return json(response, { status: "ok", service: "api" });
  }
  // Control API belongs to this external fixture process, never to the Nuxt app.
  if (path.startsWith("/control/")) {
    return control(path, request, response);
  }
  const user = request.headers.authorization?.replace("Bearer ", "") ?? "";
  if (path.startsWith("/shared-lists/")) {
    return sharedList(path, response, user);
  }
  if (!libraries[user]) {
    return fail(response, 401);
  }
  if (path === "/me" && request.method === "DELETE") {
    libraries[user] = [];
    return json(response, null, 204);
  }
  if (path === "/me") {
    return json(response, { id: user, clerkId: `user_${user}` });
  }
  if (path.startsWith("/games")) {
    return catalogRoute(path, url, response, libraries[user]);
  }
  if (path.startsWith("/library/events")) {
    return timeline(path, url, request, response, user);
  }
  if (path.startsWith("/lists")) {
    return listRoute(path, url, request, response, user);
  }
  return library(path, url, request, response, user);
}
const server = createServer((request, response) => {
  void handle(request, response).catch(() => json(response, { error: "Fixture error" }, 500));
});
server.listen(9347, "127.0.0.1");
process.once("SIGTERM", () => server.close());
