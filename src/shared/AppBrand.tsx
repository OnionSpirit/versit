import { useLayoutEffect, useRef } from "react";
import { GitFork } from "lucide-react";

export function AppBrand() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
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
