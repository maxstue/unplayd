import { describe, expect, it } from "vite-plus/test";
import { findCommands, type Command } from "../app/utils/commands";

const command = (label: string, keywords?: string): Command => ({
  id: label,
  label,
  group: "Seiten",
  keywords,
  run: () => {},
});
const commands = [
  command("Übersicht", "Startseite"),
  command("Bibliothek"),
  command("Status: Spiele ich gerade"),
];
const labels = (query: string) => findCommands(commands, query).map(({ label }) => label);

describe("findCommands", () => {
  it("returns every command without a query", () => {
    expect(labels("  ")).toHaveLength(3);
  });
  it("ignores case and accents and searches the keywords", () => {
    expect(labels("ubersicht")).toEqual(["Übersicht"]);
    expect(labels("STARTSEITE")).toEqual(["Übersicht"]);
  });
  it("needs every word, in any order", () => {
    expect(labels("spiele status")).toEqual(["Status: Spiele ich gerade"]);
    expect(labels("status bibliothek")).toEqual([]);
  });
});
