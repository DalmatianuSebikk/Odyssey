import { createIcon } from "/icons.js";

function createCopyButton(getText, label = "Copy") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy-btn";
  button.setAttribute("aria-label", label);
  const icon = createIcon("copy", 13);
  const text = document.createElement("span");
  text.textContent = label;
  button.append(icon, text);
  button.addEventListener("click", async () => {
    const value = getText();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const area = document.createElement("textarea");
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      text.textContent = "Copied";
      button.classList.add("copied");
      setTimeout(() => {
        text.textContent = label;
        button.classList.remove("copied");
      }, 1500);
    } catch {
      text.textContent = "Failed";
      setTimeout(() => {
        text.textContent = label;
      }, 1500);
    }
  });
  return button;
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE_RE = /^[ \t]{0,3}>\s?/;
const UL_ITEM_RE = /^([ \t]*)([-*+•])\s+(.*)$/;
const OL_ITEM_RE = /^([ \t]*)(\d+)[.)]\s+(.*)$/;
const TABLE_SEP_RE = /^[ \t]*\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/;

function indentWidth(raw) {
  let w = 0;
  for (let i = 0; i < raw.length; i += 1) {
    w += raw[i] === "\t" ? 2 : 1;
  }
  return w;
}

function matchListItem(line) {
  const ul = UL_ITEM_RE.exec(line);
  if (ul) {
    return { ordered: false, indent: indentWidth(ul[1]), start: 1, text: ul[3] };
  }
  const ol = OL_ITEM_RE.exec(line);
  if (ol) {
    return { ordered: true, indent: indentWidth(ol[1]), start: Math.max(1, Number(ol[2]) || 1), text: ol[3] };
  }
  return null;
}

function splitTableCells(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableStart(lines, index) {
  if (index + 1 >= lines.length) return false;
  const header = lines[index] ?? "";
  const sep = lines[index + 1] ?? "";
  if (!header.includes("|") || !sep.includes("|")) return false;
  if (!TABLE_SEP_RE.test(sep)) return false;
  const headerCells = splitTableCells(header);
  const sepCells = splitTableCells(sep);
  if (headerCells.length < 2 && !header.trim().startsWith("|")) return false;
  return sepCells.length >= 1 && sepCells.every((c) => /^:?-{1,}:?$/.test(c));
}

function parseTableAlignments(sepLine) {
  return splitTableCells(sepLine).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return "";
  });
}

function appendInline(parent, text, depth = 0) {
  const value = String(text ?? "");
  if (!value) return;
  if (depth >= 4) {
    parent.appendChild(document.createTextNode(value));
    return;
  }
  // Ordered: double/single code spans first (verbatim), then links, then bold+italic, bold, strike, italic.
  const pattern = /(``[^`\n]+``|`[^`\n]+`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*\*[^*\n]+\*\*\*|\*\*(?:[^*\n]|\*(?!\*))+\*\*|~~[^~\n]+~~|(?<![A-Za-z0-9_])__[^_\n]+__(?![A-Za-z0-9_])|\*(?!\s)[^*\n]+(?<!\s)\*|(?<![A-Za-z0-9_])_(?!\s)[^_\n]+(?<!\s)_(?![A-Za-z0-9_]))/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(value)) !== null) {
    if (match.index > cursor) {
      parent.appendChild(document.createTextNode(value.slice(cursor, match.index)));
    }
    const token = match[0];
    if (token.startsWith("``") && token.endsWith("``") && token.length > 4) {
      const code = document.createElement("code");
      code.className = "inline-code";
      code.textContent = token.slice(2, -2).trim();
      parent.appendChild(code);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.className = "inline-code";
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith("[")) {
      const label = match[2];
      const href = match[3];
      if (href && (href.startsWith("https://") || href.startsWith("http://"))) {
        const link = document.createElement("a");
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        appendInline(link, label, depth + 1);
        parent.appendChild(link);
      } else {
        parent.appendChild(document.createTextNode(token));
      }
    } else if (token.startsWith("***") && token.endsWith("***") && token.length > 6) {
      const strong = document.createElement("strong");
      const em = document.createElement("em");
      appendInline(em, token.slice(3, -3), depth + 1);
      strong.appendChild(em);
      parent.appendChild(strong);
    } else if ((token.startsWith("**") && token.endsWith("**")) || (token.startsWith("__") && token.endsWith("__"))) {
      const strong = document.createElement("strong");
      appendInline(strong, token.slice(2, -2), depth + 1);
      parent.appendChild(strong);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      const del = document.createElement("del");
      del.className = "md-del";
      appendInline(del, token.slice(2, -2), depth + 1);
      parent.appendChild(del);
    } else if ((token.startsWith("*") && token.endsWith("*")) || (token.startsWith("_") && token.endsWith("_"))) {
      const em = document.createElement("em");
      appendInline(em, token.slice(1, -1), depth + 1);
      parent.appendChild(em);
    } else {
      parent.appendChild(document.createTextNode(token));
    }
    cursor = match.index + token.length;
  }
  if (cursor < value.length) {
    parent.appendChild(document.createTextNode(value.slice(cursor)));
  }
}

function appendListItemContent(li, text) {
  const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
  if (task) {
    li.className = "md-task-item";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.disabled = true;
    box.checked = task[1] !== " ";
    box.className = "md-task-box";
    box.setAttribute("aria-label", box.checked ? "Completed item" : "Open item");
    li.appendChild(box);
    const span = document.createElement("span");
    appendInline(span, task[2]);
    li.appendChild(span);
    return;
  }
  appendInline(li, text);
}

export function renderMarkdown(source, depth = 0) {
  const fragment = document.createDocumentFragment();
  const lines = String(source ?? "").replace(/\r\n/g, "\n").split("\n");

  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";

    const fenceOpen = FENCE_OPEN_RE.exec(line);
    if (fenceOpen) {
      const fenceChar = fenceOpen[1][0];
      const fenceLen = fenceOpen[1].length;
      const lang = fenceOpen[2].trim().split(/\s+/)[0] || "";
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      const codeLines = [];
      index += 1;
      while (index < lines.length && !closeRe.test(lines[index] ?? "")) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;

      const codeText = codeLines.join("\n");
      const wrap = document.createElement("div");
      wrap.className = "code-block";

      const head = document.createElement("div");
      head.className = "code-block-head";
      const badge = document.createElement("span");
      badge.className = "code-lang";
      badge.textContent = lang || "text";
      head.append(badge, createCopyButton(() => codeText, "Copy"));

      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = codeText;
      pre.appendChild(code);

      wrap.append(head, pre);
      fragment.appendChild(wrap);
      continue;
    }

    if (line.trim() === "") {
      index += 1;
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const cleaned = heading[2].replace(/\s+#+\s*$/, "").trim();
      if (cleaned) {
        const hashCount = heading[1].length;
        const level = Math.min(6, Math.max(2, hashCount + 1));
        const el = document.createElement(`h${level}`);
        el.className = `md-heading md-h${hashCount}`;
        appendInline(el, cleaned);
        fragment.appendChild(el);
      } else {
        const p = document.createElement("p");
        p.className = "md-para";
        p.textContent = line;
        fragment.appendChild(p);
      }
      index += 1;
      continue;
    }

    if (HR_RE.test(line.trim())) {
      const hr = document.createElement("hr");
      hr.className = "md-rule";
      fragment.appendChild(hr);
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const headers = splitTableCells(lines[index] ?? "");
      const alignments = parseTableAlignments(lines[index + 1] ?? "");
      const colCount = Math.max(headers.length, alignments.length);
      index += 2;

      const wrap = document.createElement("div");
      wrap.className = "md-table-wrap";
      const table = document.createElement("table");
      table.className = "md-table";

      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      for (let c = 0; c < colCount; c += 1) {
        const th = document.createElement("th");
        if (alignments[c]) th.style.textAlign = alignments[c];
        appendInline(th, headers[c] ?? "");
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");
      while (index < lines.length) {
        const rowLine = lines[index] ?? "";
        if (
          rowLine.trim() === ""
          || !rowLine.includes("|")
          || FENCE_OPEN_RE.test(rowLine)
          || HEADING_RE.test(rowLine)
          || HR_RE.test(rowLine.trim())
          || QUOTE_RE.test(rowLine)
        ) {
          break;
        }
        const cells = splitTableCells(rowLine);
        const tr = document.createElement("tr");
        for (let c = 0; c < colCount; c += 1) {
          const td = document.createElement("td");
          if (alignments[c]) td.style.textAlign = alignments[c];
          appendInline(td, cells[c] ?? "");
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        index += 1;
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      fragment.appendChild(wrap);
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quoteLines = [];
      while (index < lines.length && QUOTE_RE.test(lines[index] ?? "")) {
        quoteLines.push((lines[index] ?? "").replace(QUOTE_RE, ""));
        index += 1;
      }
      const quote = document.createElement("blockquote");
      quote.className = "md-quote";
      if (depth < 4) {
        quote.appendChild(renderMarkdown(quoteLines.join("\n"), depth + 1));
      } else {
        appendInline(quote, quoteLines.join(" "));
      }
      fragment.appendChild(quote);
      continue;
    }

    const firstItem = matchListItem(line);
    if (firstItem) {
      const createList = (ordered, start) => {
        const el = document.createElement(ordered ? "ol" : "ul");
        el.className = "md-list";
        if (ordered && start > 1) el.start = start;
        return el;
      };
      const rootList = createList(firstItem.ordered, firstItem.start);
      const stack = [{ el: rootList, ordered: firstItem.ordered, indent: firstItem.indent, lastLi: null }];

      while (index < lines.length) {
        const curLine = lines[index] ?? "";
        if (curLine.trim() === "") {
          // Keep loose lists together when the next non-blank line continues this list.
          let look = index + 1;
          while (look < lines.length && (lines[look] ?? "").trim() === "") look += 1;
          const nextItem = look < lines.length ? matchListItem(lines[look] ?? "") : null;
          if (nextItem && (nextItem.indent > stack[0].indent || (nextItem.indent === stack[0].indent && nextItem.ordered === stack[0].ordered))) {
            index = look;
            continue;
          }
          break;
        }

        const item = matchListItem(curLine);
        if (item) {
          // Pop deeper levels when dedenting.
          while (stack.length > 1 && item.indent < stack[stack.length - 1].indent) {
            stack.pop();
          }
          const top = stack[stack.length - 1];
          if (item.indent > top.indent && top.lastLi && stack.length < 6) {
            const nested = createList(item.ordered, item.start);
            top.lastLi.appendChild(nested);
            stack.push({ el: nested, ordered: item.ordered, indent: item.indent, lastLi: null });
          } else if (item.ordered !== top.ordered) {
            if (stack.length === 1) break;
            stack.pop();
            const parent = stack[stack.length - 1];
            const sibling = createList(item.ordered, item.start);
            if (parent.lastLi) parent.lastLi.appendChild(sibling);
            else parent.el.appendChild(sibling);
            stack.push({ el: sibling, ordered: item.ordered, indent: item.indent, lastLi: null });
          }

          const active = stack[stack.length - 1];
          const li = document.createElement("li");
          appendListItemContent(li, item.text);
          active.el.appendChild(li);
          active.lastLi = li;
          index += 1;
          continue;
        }

        // Indented continuation line inside the current list item.
        const top = stack[stack.length - 1];
        const leadingIndent = indentWidth(/^[ \t]*/.exec(curLine)?.[0] ?? "");
        if (
          top.lastLi
          && leadingIndent >= top.indent + 2
          && !FENCE_OPEN_RE.test(curLine)
          && !HEADING_RE.test(curLine)
          && !HR_RE.test(curLine.trim())
          && !QUOTE_RE.test(curLine)
          && !isTableStart(lines, index)
        ) {
          top.lastLi.appendChild(document.createElement("br"));
          appendInline(top.lastLi, curLine.trim());
          index += 1;
          continue;
        }
        break;
      }

      fragment.appendChild(rootList);
      continue;
    }

    const paraLines = [];
    while (
      index < lines.length
      && (lines[index] ?? "").trim() !== ""
      && !FENCE_OPEN_RE.test(lines[index] ?? "")
      && !HEADING_RE.test(lines[index] ?? "")
      && !HR_RE.test((lines[index] ?? "").trim())
      && !QUOTE_RE.test(lines[index] ?? "")
      && !matchListItem(lines[index] ?? "")
      && !isTableStart(lines, index)
    ) {
      paraLines.push(lines[index] ?? "");
      index += 1;
    }
    if (paraLines.length === 0) {
      paraLines.push(lines[index] ?? "");
      index += 1;
    }
    const p = document.createElement("p");
    p.className = "md-para";
    paraLines.forEach((pLine, idx) => {
      if (idx > 0) p.appendChild(document.createElement("br"));
      appendInline(p, pLine);
    });
    fragment.appendChild(p);
  }

  return fragment;
}

export { createCopyButton };
