const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  terminal:[["rect",{x:2,y:4,width:20,height:16,rx:3}],["path",{d:"M6 9l3 3-3 3M12 15h5"}]],
  search:[["circle",{cx:10,cy:10,r:7}],["path",{d:"M15 15l6 6"}]],
  inbox:[["path",{d:"M3 13l4-9h10l4 9v7H3z M3 13h5l2 3h4l2-3h5"}]],
  artifacts:[["path",{d:"M12 3 2 8l10 5 10-5z M2 12l10 5 10-5 M2 16l10 5 10-5"}]],
  panels:[["rect",{x:3,y:3,width:18,height:18,rx:3}],["path",{d:"M3 9h18M10 9v12"}]],
  budget:[["path",{d:"M4 19a10 10 0 1 1 16 0z M12 14l4-5M6 13h1M12 7v1M17 13h1"}]],
  trial:[["circle",{cx:12,cy:14,r:8}],["path",{d:"M10 2h4M12 6V2M12 14l3-4M18 7l2-2"}]],
  history:[["path",{d:"M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2"}]],
  arrow:[["path",{d:"M5 19 19 5M6 5h13v13"}]],
  folder:[["path",{d:"M3 18V5h7l3 3h8v11H3zM3 11h18"}]],
  database:[["ellipse",{cx:12,cy:5,rx:8,ry:3}],["path",{d:"M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0"}]],
  lens:[["circle",{cx:12,cy:12,r:9}],["circle",{cx:12,cy:12,r:4}]],
  compass:[["circle",{cx:12,cy:12,r:9}],["path",{d:"M8 16l2-6 6-2-2 6z"}]],

  conversation: [
    ["path", { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" }],
  ],
  missions: [
    ["circle", { cx: "12", cy: "12", r: "9" }],
    ["circle", { cx: "12", cy: "12", r: "5" }],
    ["circle", { cx: "12", cy: "12", r: "1.5" }],
  ],
  investigation: [
    ["circle", { cx: "11", cy: "11", r: "7" }],
    ["path", { d: "m21 21-4.3-4.3" }],
    ["path", { d: "M11 8v6" }],
    ["path", { d: "M8 11h6" }],
  ],
  evidence: [
    ["path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }],
    ["path", { d: "M14 2v6h6" }],
    ["path", { d: "M8 13h8" }],
    ["path", { d: "M8 17h6" }],
  ],
  systems: [
    ["rect", { x: "4", y: "4", width: "16", height: "16", rx: "2" }],
    ["rect", { x: "9", y: "9", width: "6", height: "6" }],
    ["path", { d: "M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" }],
  ],
  telemetry: [
    ["path", { d: "M3 12h4l3-7 4 14 3-7h4" }],
  ],
  logs: [
    ["path", { d: "M4 6h16" }],
    ["path", { d: "M4 12h16" }],
    ["path", { d: "M4 18h10" }],
  ],
  configuration: [
    ["line", { x1: "4", y1: "6", x2: "20", y2: "6" }],
    ["circle", { cx: "9", cy: "6", r: "2" }],
    ["line", { x1: "4", y1: "12", x2: "20", y2: "12" }],
    ["circle", { cx: "15", cy: "12", r: "2" }],
    ["line", { x1: "4", y1: "18", x2: "20", y2: "18" }],
    ["circle", { cx: "10", cy: "18", r: "2" }],
  ],
  cognition: [
    ["circle", { cx: "5", cy: "6", r: "2" }],
    ["circle", { cx: "19", cy: "6", r: "2" }],
    ["circle", { cx: "12", cy: "18", r: "2" }],
    ["path", { d: "M7 6h10" }],
    ["path", { d: "m6.7 7.7 3.9 8.6" }],
    ["path", { d: "m17.3 7.7-3.9 8.6" }],
  ],
  sidebar: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
    ["line", { x1: "9", y1: "3", x2: "9", y2: "21" }],
  ],
  inspector: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
    ["line", { x1: "15", y1: "3", x2: "15", y2: "21" }],
  ],
  send: [
    ["path", { d: "m22 2-7 20-4-9-9-4z" }],
    ["path", { d: "M22 2 11 13" }],
  ],
  stop: [
    ["rect", { x: "6", y: "6", width: "12", height: "12", rx: "2" }],
  ],
  plus: [
    ["path", { d: "M12 5v14" }],
    ["path", { d: "M5 12h14" }],
  ],
  copy: [
    ["rect", { x: "9", y: "9", width: "11", height: "11", rx: "2" }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
  ],
  check: [
    ["path", { d: "M20 6 9 17l-5-5" }],
  ],
  refresh: [
    ["path", { d: "M21 12a9 9 0 1 1-2.64-6.36L21 8" }],
    ["path", { d: "M21 3v5h-5" }],
  ],
  chevronRight: [
    ["path", { d: "m9 18 6-6-6-6" }],
  ],
  chevronDown: [
    ["path", { d: "m6 9 6 6 6-6" }],
  ],
  pause: [["path",{d:"M8 5v14M16 5v14","stroke-width":3}]],
  play: [
    ["polygon", { points: "6 4 20 12 6 20 6 4" }],
  ],
  shield: [
    ["path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" }],
  ],
  alert: [
    ["path", { d: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }],
    ["line", { x1: "12", y1: "9", x2: "12", y2: "13" }],
    ["line", { x1: "12", y1: "17", x2: "12.01", y2: "17" }],
  ],
};

export function createIcon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");

  const shapes = ICON_PATHS[name] ?? ICON_PATHS.systems;
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}
