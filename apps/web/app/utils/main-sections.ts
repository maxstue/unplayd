export const mainSections = [
  { path: "/dashboard", label: "Übersicht", icon: "home" },
  { path: "/library", label: "Bibliothek", icon: "shelf" },
  { path: "/next-game", label: "Nächstes Spiel", icon: "die" },
  { path: "/diary", label: "Tagebuch", icon: "diary" },
] as const;

export function mainSectionIndex(path: string) {
  const [first] = path.match(/^\/[^/?#]*/) ?? [];
  const sectionPath = first === "/charts" ? "/dashboard" : first === "/lists" ? "/library" : first;
  return mainSections.findIndex((section) => section.path === sectionPath);
}
