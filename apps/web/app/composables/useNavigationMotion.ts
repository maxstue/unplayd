/** Move the live page and the desktop underline in tab order. */
export function useNavigationMotion(index: () => number) {
  const navigationContent = useTemplateRef<HTMLElement>("navigationContent");
  const tabs = useTemplateRef<HTMLElement>("tabs");
  watch(index, async (to, from, onCleanup) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    if (from < 0 || to < 0) {
      return;
    }
    const oldLine = tabs.value?.querySelector("[data-indicator]")?.getBoundingClientRect();
    await nextTick();
    const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    const content = navigationContent.value;
    if (content) {
      const offset = to > from ? 8 : -8;
      // Opposite margins move the content without resizing it or re-anchoring the page backdrop.
      const slide = content.animate(
        [
          { marginLeft: `${offset}px`, marginRight: `${-offset}px` },
          { marginLeft: "0px", marginRight: "0px" },
        ],
        {
          duration: 180,
          easing,
        },
      );
      onCleanup(() => slide.cancel());
    }
    const line = tabs.value?.querySelector("[data-indicator]");
    const rect = line?.getBoundingClientRect();
    if (line && rect?.width && oldLine?.width) {
      line.animate(
        [
          {
            transformOrigin: "left",
            transform: `translateX(${oldLine.left - rect.left}px) scaleX(${oldLine.width / rect.width})`,
          },
          { transformOrigin: "left", transform: "none" },
        ],
        { duration: 200, easing },
      );
    }
  });
}
