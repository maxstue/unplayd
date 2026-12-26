/** Chroma and hue of a color in OKLCH; the stylesheet adds a lightness that stays readable. */
export interface CoverAccent {
  chroma: number;
  hue: number;
}

const hueBins = 24;
/** Keeps vivid covers from glowing brighter than every other color in the interface. */
const maxChroma = 0.19;

/** Converts an sRGB color to its OKLab lightness, a and b. */
function oklab(red: number, green: number, blue: number) {
  const linear = (value: number) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/**
 * Finds the color that stands out most in a cover: colorful areas count more than pale ones and
 * nearly black or white ones not at all. A cover without color yields a gray.
 *
 * @param pixels - RGBA values as returned by a canvas.
 */
export function coverAccent(pixels: ArrayLike<number>): CoverAccent {
  const bins = Array.from({ length: hueBins }, () => ({ weight: 0, a: 0, b: 0 }));
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const { lightness, a, b } = oklab(pixels[index]!, pixels[index + 1]!, pixels[index + 2]!);
    if (lightness < 0.2 || lightness > 0.97) {
      continue;
    }
    const weight = Math.hypot(a, b);
    const turn = (Math.atan2(b, a) / (2 * Math.PI) + 1) % 1;
    const bin = bins[Math.floor(turn * hueBins) % hueBins]!;
    bin.weight += weight;
    bin.a += a * weight;
    bin.b += b * weight;
  }
  const top = bins.reduce((best, bin) => (bin.weight > best.weight ? bin : best), bins[0]!);
  if (!top.weight) {
    return { chroma: 0, hue: 0 };
  }
  const [a, b] = [top.a / top.weight, top.b / top.weight];
  return {
    chroma: Math.min(Math.hypot(a, b), maxChroma),
    hue: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
  };
}

const accents = new Map<string, Promise<CoverAccent | null>>();

/** Loads a cover and returns its accent, or `null` if its pixels cannot be read. */
export function loadCoverAccent(src: string) {
  let accent = accents.get(src);
  if (!accent) {
    accent = readCover(src).catch(() => null);
    accents.set(src, accent);
  }
  return accent;
}

async function readCover(src: string) {
  const image = new Image();
  // The provider allows reading its images; without this the canvas would refuse.
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.src = src;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: 24, height: 32 });
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return coverAccent(context.getImageData(0, 0, canvas.width, canvas.height).data);
}
