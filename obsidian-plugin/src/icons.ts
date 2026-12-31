export type StatusVisualState = "ok" | "syncing" | "warn" | "error" | "stopped";

// Clean Lucide-style Google Drive triangle mark (24x24, strokes inherit currentColor)
export const GDRIVE_ICON_INNER_SVG = [
  '<path d="M9 4h6l6 10.5-3 5H6l-3-5L9 4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M9 4l6 10.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M9 14.5h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M12 9.25L6 19.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
].join("");

export function createDriveIconEl(container: HTMLElement, size = 14): SVGSVGElement {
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
