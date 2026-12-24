import { node, action } from "./cases.js";

let closeOpenMenu = null;

export function dismissConversationMenu() {
  closeOpenMenu?.();
}

function showActionDialog(kind, conversation, options) {
  const title = conversation.title || conversation.conversationId;
  const headings = { rename: "Rename chat", delete: "Delete chat", "add-to-mission": "Add chat to mission", "save-evidence": "Save chat to MONOLITH evidence" };
  const dialog = node("dialog", null, "modal-dialog chat-action-dialog");
  dialog.setAttribute("aria-label", headings[kind]);
  const form = node("form", null, "dialog-form");
  form.append(node("h2", headings[kind], "chat-action-heading"));
  const error = node("p", "", "form-note tone-text-error");
  error.setAttribute("role", "status");
  let input = null;
  let busy = false;

  if (kind === "rename") {
    input = node("input");
    input.type = "text";
    input.maxLength = 200;
    input.required = true;
    input.value = title;
    const label = node("label", "Chat name", "field-label");
    label.append(input);
    form.append(label);
  } else if (kind === "delete") {
    form.append(node("p", `Permanently delete “${title}” and its saved chat history?`),
      node("p", "Separately saved mission artifacts remain available.", "form-note"));
  } else if (kind === "save-evidence") {
    if (conversation.missionId !== "general") {
      form.append(
        node("p", `Save “${title}” history and any prior tool receipts into mission ${conversation.missionId} as MONOLITH evidence?`),
        node("p", "Already saved records are skipped automatically (idempotent).", "form-note"),
      );
    } else {
      form.append(node("p", "Save this General chat's history and prior tool receipts into a mission's MONOLITH evidence."));
      input = node("select", null, "select-control");
      const autoOpt = node("option", "Auto-detect mission from chat target (recommended)");
      autoOpt.value = "";
      input.append(autoOpt);
      for (const mission of options.missions().filter(item => item.missionId !== "general")) {
        const option = node("option", `${mission.title || mission.missionId} · ${mission.missionId}`);
        option.value = mission.missionId;
        input.append(option);
      }
      const label = node("label", "Destination mission", "field-label");
      label.append(input);
      form.append(label);
    }
  } else {
    form.append(node("p", "Add a copy of this General chat to an existing mission. The original conversation remains in General."));
    input = node("select", null, "select-control");
    input.required = true;
    const placeholder = node("option", "Select mission…");
    placeholder.value = "";
    input.append(placeholder);
    for (const mission of options.missions().filter(item => item.missionId !== "general")) {
      const option = node("option", `${mission.title || mission.missionId} · ${mission.missionId}`);
      option.value = mission.missionId;
      input.append(option);
    }
    const label = node("label", "Destination mission", "field-label");
    label.append(input);
    form.append(label);
    if (input.options.length === 1) form.append(node("p", "Create a mission in Missions to add this chat.", "form-note"));
  }

  const controls = node("div", null, "dialog-actions");
  const cancel = action("Cancel", () => dialog.close());
  const submit = node(
    "button",
    kind === "rename" ? "Save name" : kind === "delete" ? "Delete chat" : kind === "save-evidence" ? "Save evidence" : "Add to mission",
    kind === "delete" ? "btn btn-danger" : "btn btn-primary",
  );
  submit.type = "submit";
  function sync() { submit.disabled = busy || (input !== null && kind !== "save-evidence" && !input.value.trim()); }
  input?.addEventListener("input", sync);
  input?.addEventListener("change", sync);
  controls.append(cancel, submit);
  form.append(error, controls);
  dialog.append(form);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (options.busy()) { error.textContent = "Wait for the current response to finish."; return; }
    const payload = kind === "rename"
      ? { title: input.value.trim() }
      : kind === "add-to-mission"
        ? { destinationMissionId: input.value }
        : kind === "save-evidence" && input && input.value
          ? { destinationMissionId: input.value }
          : {};
    busy = true;
    cancel.disabled = true;
    if (input) input.disabled = true;
    error.textContent = "";
    sync();
    try {
      await options.perform(conversation, kind, payload);
      dialog.close();
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : String(failure);
    } finally {
      busy = false;
      cancel.disabled = false;
      if (input) input.disabled = false;
      sync();
    }
  });
  sync();
  document.body.append(dialog);
  dialog.showModal();
  if (input) { input.focus(); if (kind === "rename") input.select(); }
  else cancel.focus();
}

/** Attach a context menu and a visible keyboard/touch-accessible options button. */
export function bindConversationActions(row, trigger, conversation, options) {
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  function open(x, y) {
    dismissConversationMenu();
    if (options.busy()) return;
    const menu = node("div", null, "chat-context-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Chat actions");
    trigger.setAttribute("aria-expanded", "true");

    function close(restoreFocus = false) {
      if (closeOpenMenu === close) closeOpenMenu = null;
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", keyboard, true);
      menu.remove();
      trigger.setAttribute("aria-expanded", "false");
      if (restoreFocus && trigger.isConnected) trigger.focus();
    }
    const outside = event => { if (!menu.contains(event.target) && !trigger.contains(event.target)) close(); };
    const keyboard = event => {
      if (event.key === "Escape") { event.preventDefault(); close(true); return; }
      if (event.key === "Tab") { close(); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = [...menu.querySelectorAll("button")].filter(item => !item.disabled);
      if (!items.length) return;
      event.preventDefault();
      const current = items.indexOf(document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
        (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    };
    closeOpenMenu = close;
    for (const [kind, label] of [["rename", "Rename"], ["save-evidence", "Save to evidence…"], ["add-to-mission", "Add to mission…"], ["delete", "Delete"]]) {
      const button = action(label, () => { close(); showActionDialog(kind, conversation, options); });
      button.setAttribute("role", "menuitem");
      button.className = `chat-menu-item${kind === "delete" ? " tone-text-error" : ""}`;
      if (kind === "add-to-mission" && (conversation.missionId !== "general" || conversation.linkedRunId)) {
        button.disabled = true;
        button.title = "Only a General chat can be added to a mission.";
      }
      menu.append(button);
    }
    document.body.append(menu);
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x ?? rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y ?? rect.bottom, window.innerHeight - menu.offsetHeight - 8))}px`;
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keyboard, true);
    menu.querySelector("button")?.focus();
  }
  row.addEventListener("contextmenu", event => { event.preventDefault(); open(event.clientX || undefined, event.clientY || undefined); });
  row.addEventListener("keydown", event => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); open(); }
  });
  trigger.addEventListener("click", () => {
    if (trigger.getAttribute("aria-expanded") === "true") dismissConversationMenu();
    else open();
  });
}
