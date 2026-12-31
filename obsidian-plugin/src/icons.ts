export type StatusVisualState = "ok" | "syncing" | "warn" | "error" | "stopped";

// Obsidian's addIcon() wraps SVG content inside <svg viewBox="0 0 100 100">.
// Coordinates below are scaled natively to the 100x100 viewport so the ribbon
// icon renders crisp and full-size with Lucide-matching stroke weight.
export const GDRIVE_ICON_INNER_SVG = [
  '<path d="M37.5 16.7h25l25 43.7-12.5 20.8h-50L12.5 60.4 37.5 16.7z" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M37.5 16.7l25 43.7" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M37.5 60.4h50" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M50 38.5L25 81.2" fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>',
].join("");

export function createDriveIconEl(container: HTMLElement, size = 15): SVGSVGElement {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ogds-drive-icon");

  const paths = [
    "M9 4h6l6 10.5-3 5H6l-3-5L9 4z",
    "M9 4l6 10.5",
    "M9 14.5h12",
    "M12 9.25L6 19.5",
  ];
  for (const d of paths) {
    const p = document.createElementNS(svgNS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.9");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.appendChild(p);
  }

  container.appendChild(svg);
  return svg;
}
