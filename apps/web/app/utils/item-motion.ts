/** Keeps a leaving item in its slot while its siblings move into their new positions. */
export function freezeLeavingItem(item: Element) {
  if (!(item instanceof HTMLElement) || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }
  const { width, height } = item.getBoundingClientRect();
  Object.assign(item.style, {
    width: `${width}px`,
    height: `${height}px`,
    left: `${item.offsetLeft}px`,
    top: `${item.offsetTop}px`,
  });
  item.inert = true;
}

export function clearLeavingItem(item: Element) {
  if (!(item instanceof HTMLElement) || !item.inert) {
    return;
  }
  for (const property of ["width", "height", "left", "top"]) {
    item.style.removeProperty(property);
  }
  item.inert = false;
}
