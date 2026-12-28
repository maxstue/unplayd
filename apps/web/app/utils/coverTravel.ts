/** A cover on the current page that can travel to or from the page of its game. */
export interface TravelingCover {
  id: string;
  title: string;
  coverUrl: string | null;
  element: HTMLElement;
}
export interface Point {
  x: number;
  y: number;
}

/** All mounted covers that can travel; only ever filled in the browser. */
export const travelingCovers = new Set<TravelingCover>();

/** The middle of an element, relative to the viewport. */
export function centerOf(element: Element): Point {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

/**
 * Finds the cover of a game that should travel. A page may show the same game several times, but
 * only one of its covers can take part.
 *
 * @param id - The game's ID.
 * @param near - Where the visitor's attention is; the closest cover wins.
 * @returns The cover, or `undefined` if none is in sight.
 */
export function findTravelingCover(id: string, near: Point) {
  const distance = ({ element }: TravelingCover) => {
    const { x, y } = centerOf(element);
    return Math.hypot(x - near.x, y - near.y);
  };
  return [...travelingCovers]
    .filter((cover) => {
      const { left, right, top, bottom } = cover.element.getBoundingClientRect();
      return cover.id === id && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth;
    })
    .toSorted((a, b) => distance(a) - distance(b))[0];
}
