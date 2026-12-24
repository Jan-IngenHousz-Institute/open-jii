/**
 * A ref for a bar that lies over the page. It tells the rest of the page how much room the bar
 * takes, as a CSS variable that is there only as long as the bar is.
 */
export const reportHeight = (variable: `--${string}`) => (bar: HTMLElement | null) => {
  if (!bar) return;
  const { style } = document.documentElement;
  const report = () => style.setProperty(variable, `${bar.offsetHeight}px`);
  report();
  const observer = new ResizeObserver(report);
  observer.observe(bar);
  return () => {
    observer.disconnect();
    style.removeProperty(variable);
  };
};
