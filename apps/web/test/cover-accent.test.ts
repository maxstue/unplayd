import { describe, expect, it } from "vite-plus/test";
import { coverAccent } from "../app/utils/cover-accent";

const fill = (count: number, ...rgb: number[]) =>
  Array(count)
    .fill([...rgb, 255])
    .flat();

describe("cover accent", () => {
  it("prefers a colorful area over a larger pale, dark or bright one", () => {
    const { chroma, hue } = coverAccent([
      ...fill(200, 5, 5, 8),
      ...fill(200, 255, 255, 255),
      ...fill(100, 120, 125, 130),
      ...fill(40, 220, 40, 30),
    ]);
    expect(hue).toBeGreaterThan(25);
    expect(hue).toBeLessThan(33);
    expect(chroma).toBe(0.19);
  });

  it("averages neighboring hues instead of mixing opposite ones", () => {
    const { hue } = coverAccent([...fill(60, 20, 90, 220), ...fill(50, 230, 190, 30)]);
    expect(hue).toBeGreaterThan(250);
    expect(hue).toBeLessThan(270);
  });

  it("stays gray for covers without color", () => {
    expect(coverAccent(fill(50, 128, 128, 128)).chroma).toBeLessThan(0.001);
    expect(coverAccent(fill(50, 0, 0, 0))).toEqual({ chroma: 0, hue: 0 });
    expect(coverAccent([])).toEqual({ chroma: 0, hue: 0 });
  });
});
