const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function renderTokenChart(series) {
  const container = document.createElement("div");
  container.className = "chart-frame";

  if (!series || series.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No model usage measurements recorded yet.";
    container.appendChild(empty);
    return container;
  }

  const recent = series.slice(-16);
  const width = 520;
  const height = 160;
  const pad = { top: 14, right: 12, bottom: 26, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const totals = recent.map((item) => {
    const input = item.providerInput ?? item.estimatedInput ?? 0;
    const output = item.providerOutput ?? item.estimatedOutput ?? 0;
    const isEst = item.providerInput === null && item.providerOutput === null;
    return { item, input, output, total: input + output, isEst };
  });
  const maxVal = Math.max(10, ...totals.map((d) => d.total));

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "telemetry-svg",
    role: "img",
    "aria-label": "Token consumption per request",
  });

  for (let step = 0; step <= 2; step += 1) {
    const y = pad.top + (innerH * step) / 2;
    const value = Math.round(maxVal * (1 - step / 2));
    svg.appendChild(svgEl("line", {
      x1: pad.left,
      y1: y,
      x2: width - pad.right,
      y2: y,
      stroke: "#232C36",
      "stroke-width": 1,
    }));
    const label = svgEl("text", {
      x: pad.left - 8,
      y: y + 3,
      "text-anchor": "end",
      fill: "#7D8A99",
      "font-size": 10,
      "font-family": "var(--font-mono)",
    });
    label.textContent = String(value);
    svg.appendChild(label);
  }

  const slot = innerW / Math.max(1, totals.length);
  const barW = Math.min(22, Math.max(6, slot * 0.58));

  totals.forEach((entry, idx) => {
    const x = pad.left + idx * slot + (slot - barW) / 2;
    const inputH = (entry.input / maxVal) * innerH;
    const outputH = (entry.output / maxVal) * innerH;
    const inputY = pad.top + innerH - inputH;
    const outputY = inputY - outputH;

    if (entry.input > 0) {
      const rectIn = svgEl("rect", {
        x,
        y: inputY,
        width: barW,
        height: Math.max(1, inputH),
        rx: 2,
        fill: "#4D637A",
      });
      const title = svgEl("title");
      title.textContent = `${entry.item.model}: input ${entry.input}, output ${entry.output} (${entry.isEst ? "local estimate" : "provider reported"})`;
      rectIn.appendChild(title);
      svg.appendChild(rectIn);
    }

    if (entry.output > 0) {
      const rectOut = svgEl("rect", {
        x,
        y: outputY,
        width: barW,
        height: Math.max(1, outputH),
        rx: 2,
        fill: "#6CA8DC",
      });
      const title = svgEl("title");
      title.textContent = `${entry.item.model}: output ${entry.output}`;
      rectOut.appendChild(title);
      svg.appendChild(rectOut);
    }

    if (totals.length <= 8 || idx === 0 || idx === totals.length - 1 || idx % 4 === 0) {
      const tick = svgEl("text", {
        x: x + barW / 2,
        y: height - 8,
        "text-anchor": "middle",
        fill: "#7D8A99",
        "font-size": 10,
        "font-family": "var(--font-mono)",
      });
      tick.textContent = `#${idx + 1}`;
      svg.appendChild(tick);
    }
  });

  container.appendChild(svg);
  return container;
}

export function renderLatencyChart(series) {
  const container = document.createElement("div");
  container.className = "chart-frame";

  const measured = (series ?? []).filter((item) => typeof item.latencyMs === "number").slice(-20);
  if (measured.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No request duration measurements recorded yet.";
    container.appendChild(empty);
    return container;
  }

  const width = 520;
  const height = 160;
  const pad = { top: 14, right: 14, bottom: 26, left: 48 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const maxMs = Math.max(100, ...measured.map((m) => m.latencyMs));

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "telemetry-svg",
    role: "img",
    "aria-label": "Request latency in milliseconds",
  });

  for (let step = 0; step <= 2; step += 1) {
    const y = pad.top + (innerH * step) / 2;
    const value = Math.round(maxMs * (1 - step / 2));
    svg.appendChild(svgEl("line", {
      x1: pad.left,
      y1: y,
      x2: width - pad.right,
      y2: y,
      stroke: "#232C36",
      "stroke-width": 1,
    }));
    const label = svgEl("text", {
      x: pad.left - 8,
      y: y + 3,
      "text-anchor": "end",
      fill: "#7D8A99",
      "font-size": 10,
      "font-family": "var(--font-mono)",
    });
    label.textContent = maxMs >= 1000 ? `${(value / 1000).toFixed(value === 0 ? 0 : 1)}s` : `${value}ms`;
    svg.appendChild(label);
  }

  const points = measured.map((entry, idx) => {
    const x = pad.left + (measured.length === 1 ? innerW / 2 : (idx / (measured.length - 1)) * innerW);
    const y = pad.top + innerH - (entry.latencyMs / maxMs) * innerH;
    return { x, y, entry };
  });

  if (points.length > 1) {
    const pathData = points.map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
    svg.appendChild(svgEl("path", {
      d: pathData,
      fill: "none",
      stroke: "#E64B3C",
      "stroke-width": 1.8,
    }));
  }

  for (const pt of points) {
    const circle = svgEl("circle", {
      cx: pt.x.toFixed(1),
      cy: pt.y.toFixed(1),
      r: 3.2,
      fill: "#E64B3C",
    });
    const title = svgEl("title");
    title.textContent = `${pt.entry.model} (${pt.entry.operation}): ${pt.entry.latencyMs}ms`;
    circle.appendChild(title);
    svg.appendChild(circle);
  }

  container.appendChild(svg);
  return container;
}

export function renderEvidenceGraph(graph, onSelectNode) {
  const wrap = document.createElement("div");
  wrap.className = "graph-box";

  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
  if (nodes.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No relationship nodes recorded for this mission yet.";
    wrap.appendChild(empty);
    return wrap;
  }

  const columns = ["mission", "run", "claim", "artifact", "review", "rejection"];
  const grouped = new Map();
  for (const node of nodes) {
    const bucket = columns.includes(node.type) ? node.type : "claim";
    const list = grouped.get(bucket) ?? [];
    list.push(node);
    grouped.set(bucket, list);
  }

  const activeCols = columns.filter((col) => (grouped.get(col)?.length ?? 0) > 0);
  const colW = 190;
  const rowH = 58;
  const maxRows = Math.max(...activeCols.map((c) => grouped.get(c).length));
  const width = Math.max(540, activeCols.length * colW + 40);
  const height = Math.max(180, maxRows * rowH + 54);

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "graph-svg",
    role: "img",
    "aria-label": "Mission evidence relationship graph",
  });

  const positions = new Map();
  activeCols.forEach((col, cIdx) => {
    const list = grouped.get(col);
    const header = svgEl("text", {
      x: 24 + cIdx * colW,
      y: 20,
      fill: "#7D8A99",
      "font-size": 10,
      "font-family": "var(--font-mono)",
    });
    header.textContent = col.toUpperCase();
    svg.appendChild(header);

    list.forEach((node, rIdx) => {
      positions.set(node.id, {
        x: 24 + cIdx * colW,
        y: 34 + rIdx * rowH,
        w: 158,
        h: 42,
      });
    });
  });

  for (const edge of edges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) continue;
    svg.appendChild(svgEl("line", {
      x1: from.x + from.w,
      y1: from.y + from.h / 2,
      x2: to.x,
      y2: to.y + to.h / 2,
      stroke: "#34414F",
      "stroke-width": 1.2,
    }));
  }

  const toneByType = {
    mission: "#E64B3C",
    run: "#8C98A6",
    claim: "#65C18C",
    artifact: "#6CA8DC",
    review: "#6CA8DC",
    rejection: "#D7AA63",
  };

  for (const node of nodes) {
    const pos = positions.get(node.id);
    if (!pos) continue;
    const g = svgEl("g", { class: "graph-node", tabindex: "0", role: "button" });
    const rect = svgEl("rect", {
      x: pos.x,
      y: pos.y,
      width: pos.w,
      height: pos.h,
      rx: 6,
      fill: "#171E27",
      stroke: toneByType[node.type] ?? "#34414F",
      "stroke-width": 1.1,
    });
    const text = svgEl("text", {
      x: pos.x + 10,
      y: pos.y + 18,
      fill: "#E5E9EF",
      "font-size": 11,
    });
    text.textContent = node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label;
    const sub = svgEl("text", {
      x: pos.x + 10,
      y: pos.y + 33,
      fill: "#8C98A6",
      "font-size": 9.5,
      "font-family": "var(--font-mono)",
    });
    sub.textContent = node.type;
    g.append(rect, text, sub);
    const activate = () => onSelectNode?.(node);
    g.addEventListener("click", activate);
    g.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
    svg.appendChild(g);
  }

  wrap.appendChild(svg);
  return wrap;
}
