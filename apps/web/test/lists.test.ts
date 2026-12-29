import { describe, expect, it } from "vite-plus/test";
import type { LibraryEntryView } from "../shared/library";
import {
  listGroupOf,
  listStats,
  moved,
  sharedListPath,
  unplayedItems,
  withoutShareId,
  type GameListItem,
} from "../shared/lists";

const shareId = "10000000-0000-4000-8000-000000000001";
function item(id: string, entry?: Partial<LibraryEntryView>): GameListItem {
  return {
    game: { id, title: id, kind: "game", coverUrl: null, isActive: true, release: null },
    note: null,
    libraryEntry: entry
      ? ({ ownership: "owned", status: "backlog", rating: null, ...entry } as LibraryEntryView)
      : null,
  };
}

describe("list statistics", () => {
  const items = [
    item("done", { status: "completed", rating: 9 }),
    item("dropped", { status: "dropped", rating: 4 }),
    item("open", {}),
    item("wished", { ownership: "wishlist" }),
    item("unknown"),
    item("other"),
  ];
  it("groups the games by where they stand for the reader", () => {
    expect(items.map(listGroupOf)).toEqual([
      "completed",
      "dropped",
      "backlog",
      "wishlist",
      "missing",
      "missing",
    ]);
    expect(listStats(items)).toEqual({
      total: 6,
      completed: 1,
      groups: [
        { group: "completed", count: 1 },
        { group: "dropped", count: 1 },
        { group: "backlog", count: 1 },
        { group: "wishlist", count: 1 },
        { group: "missing", count: 2 },
      ],
      rated: 2,
      averageRating: 6.5,
    });
    expect(listStats([item("a")]).averageRating).toBeNull();
  });
  it("draws only from games the reader has not started", () => {
    expect(unplayedItems(items).map(({ game }) => game.id)).toEqual([
      "open",
      "wished",
      "unknown",
      "other",
    ]);
  });
});

it("moves an item and leaves the original list alone", () => {
  const list = ["a", "b", "c", "d"];
  expect(moved(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
  expect(moved(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
  expect(moved(list, 1, 9)).toEqual(["a", "c", "d", "b"]);
  expect(list).toEqual(["a", "b", "c", "d"]);
});

it("keeps the secret of a shared list out of logged addresses", () => {
  expect(withoutShareId(`/api/shared-lists/${shareId}`)).toBe("/api/shared-lists/{shareId}");
  expect(withoutShareId(`https://unplayd.example/shared/${shareId}`)).toBe(
    "https://unplayd.example/shared/{shareId}",
  );
  expect(withoutShareId(`/lists/${shareId}`)).toBe(`/lists/${shareId}`);
});

it("returns after signing in only to a shared list", () => {
  expect(sharedListPath(`/shared/${shareId}`)).toBe(`/shared/${shareId}`);
  for (const path of [
    "/library",
    `//evil.example/shared/${shareId}`,
    `/shared/${shareId}/../x`,
    [`/shared/${shareId}`],
    undefined,
  ]) {
    expect(sharedListPath(path)).toBeNull();
  }
});
