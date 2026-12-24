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

function appendInline(parent, text) {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) {
      parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.className = "inline-code";
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      const em = document.createElement("em");
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    } else if (token.startsWith("[")) {
      const closeBracket = token.indexOf("](");
      const label = token.slice(1, closeBracket);
      const href = match[2];
      if (href && (href.startsWith("https://") || href.startsWith("http://"))) {
        const link = document.createElement("a");
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = label;
        parent.appendChild(link);
      } else {
        parent.appendChild(document.createTextNode(token));
      }
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) {
    parent.appendChild(document.createTextNode(text.slice(cursor)));
  }
}

export function renderMarkdown(source) {
  const fragment = document.createDocumentFragment();
  const lines = String(source ?? "").replace(/\r\n/g, "\n").split("\n");

  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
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

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      if (heading[2].trim()) {
        const level = Math.min(4, Math.max(2, heading[1].length + 1));
        const el = document.createElement(`h${level}`);
        el.className = "md-heading";
        appendInline(el, heading[2]);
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

    if (/^---+$/.test(line.trim())) {
      const hr = document.createElement("hr");
      hr.className = "md-rule";
      fragment.appendChild(hr);
      index += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^>\s?/.test(lines[index] ?? "")) {
        quoteLines.push((lines[index] ?? "").replace(/^>\s?/, ""));
        index += 1;
      }
      const quote = document.createElement("blockquote");
      quote.className = "md-quote";
      appendInline(quote, quoteLines.join(" "));
      fragment.appendChild(quote);
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement("ul");
      ul.className = "md-list";
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index] ?? "")) {
        const li = document.createElement("li");
        appendInline(li, (lines[index] ?? "").replace(/^\s*[-*]\s+/, ""));
        ul.appendChild(li);
        index += 1;
      }
      fragment.appendChild(ul);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement("ol");
      ol.className = "md-list";
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index] ?? "")) {
        const li = document.createElement("li");
        appendInline(li, (lines[index] ?? "").replace(/^\s*\d+\.\s+/, ""));
        ol.appendChild(li);
        index += 1;
      }
      fragment.appendChild(ol);
      continue;
    }

    const paraLines = [];
    while (
      index < lines.length
      && (lines[index] ?? "").trim() !== ""
      && !(lines[index] ?? "").trim().startsWith("```")
      && !/^(#{1,4})\s+/.test(lines[index] ?? "")
      && !/^\s*[-*]\s+/.test(lines[index] ?? "")
      && !/^\s*\d+\.\s+/.test(lines[index] ?? "")
      && !/^>\s?/.test(lines[index] ?? "")
      && !/^---+$/.test((lines[index] ?? "").trim())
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
