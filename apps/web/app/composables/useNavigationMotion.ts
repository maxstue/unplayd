/** Move the live page and the desktop underline in tab order. */
export function useNavigationMotion(index: () => number) {
  const main = useTemplateRef<HTMLElement>("main");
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
    const content = main.value;
    if (content) {
      const slide = content.animate(
        [{ transform: `translateX(${to > from ? 8 : -8}px)` }, { transform: "none" }],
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
