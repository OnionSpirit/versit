import { afterLayout, viewRef } from "@ui/bindings";
import { GitFork } from "@ui/icons";

export function AppBrand() {
  const ref = viewRef<HTMLDivElement>(null);
  afterLayout(() => {
    const brand = ref.current,
      header = brand?.parentElement;
    if (!brand || !header) return;
    const measure = () =>
      (header.closest<HTMLElement>("#root") ?? header).style.setProperty(
        "--brand-edge",
        brand.getBoundingClientRect().right -
          header.getBoundingClientRect().left +
          "px",
      );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(brand);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="brand">
      <GitFork size={23} strokeWidth={2.6} aria-hidden="true" />
      <span>Versit</span>
    </div>
  );
}
