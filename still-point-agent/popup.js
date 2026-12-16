const el = id => document.getElementById(id);
const field = el("intention");
const intervalField = el("interval");
const compartment = el("intention-compartment");
const toggle = el("intention-toggle");
let state;
let queue = Promise.resolve();
let checking = false;
let closing = false;
let editorOpen = false;
let pendingUpdates = 0;
let pendingInterval;

function tick() {
  if (!state?.deadline) return;
  const remaining = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
  const minutes = Math.floor(remaining / 60);
  el("countdown").textContent = minutes + ":" + String(remaining % 60).padStart(2, "0");
  if (!remaining && !checking && !closing) {
    checking = true;
    request("get").finally(() => { checking = false; });
  }
}

function render(next) {
  state = next;
  const { phase, intention, deadline, tabId } = state;
  if (!editorOpen) field.value = intention;
  if (document.activeElement !== intervalField) intervalField.value = String(state.interval ?? 30);

  const titles = { focus: "Next break", reminder: "Time for a break", break: "On break", ready: "Ready" };
  el("heading").textContent = titles[phase];
  el("countdown").hidden = !deadline;
  el("detail").textContent = intention;
  el("detail").title = intention;
  el("detail").hidden = !intention || phase !== "reminder";
  el("actions").hidden = false;
  const showCheck = phase === "reminder" && new URLSearchParams(location.search).has("check");
  el("check-panel").hidden = !showCheck;
  document.querySelector("main").classList.toggle("has-check", showCheck);
  el("settings").hidden = false;
  el("break").disabled = phase === "break";
  el("back").disabled = tabId === null;
  el("back").title = tabId === null ? "Set an intention to mark this tab" : "";
  const onBreak = phase === "break" || phase === "ready";
  el("keep").setAttribute("aria-label", onBreak ? "Resume" : "Keep going");
  el("keep-label").textContent = onBreak ? "Resume" : "Go";
  toggle.classList.toggle("has-intention", Boolean(intention));
}

function request(type, payload = {}) {
  pendingUpdates += 1;
  const update = queue.then(async () => {
    const { state: next } = await chrome.runtime.sendMessage({ type, ...payload }) ?? {};
    if (!next) throw new Error("Missing timer state");
    render(next);
    el("status").textContent = type === "back" && next.tabId === null ? "Starting tab closed" : "";
    return next;
  });
  queue = update.catch(() => {
    el("status").textContent = "Couldn’t update";
    return null;
  }).finally(() => { pendingUpdates -= 1; });
  return queue;
}

function openEditor() {
  if (!state || closing) return;
  field.value = state.intention;
  editorOpen = true;
  compartment.inert = false;
  compartment.setAttribute("aria-hidden", "false");
  compartment.classList.add("is-open");
  toggle.setAttribute("aria-expanded", "true");
  field.focus();
}

function closeEditor(restoreFocus = true) {
  if (!editorOpen) return Promise.resolve(state);
  const intention = field.value.trim();
  editorOpen = false;
  if (restoreFocus) toggle.focus();
  compartment.inert = true;
  compartment.setAttribute("aria-hidden", "true");
  compartment.classList.remove("is-open");
  toggle.setAttribute("aria-expanded", "false");
  return intention === state.intention ? Promise.resolve(state) : request("set-intention", { intention });
}

function saveInterval() {
  const minutes = intervalField.valueAsNumber;
  if (!state || !intervalField.checkValidity()) {
    intervalField.value = String(state?.interval ?? 30);
    return Promise.resolve(state);
  }
  if (minutes === pendingInterval || (pendingInterval === undefined && minutes === (state.interval ?? 30))) return queue;
  pendingInterval = minutes;
  return request("set-interval", { minutes }).finally(() => {
    if (pendingInterval === minutes) pendingInterval = undefined;
  });
}

async function closeWatch() {
  if (closing) return;
  checkPort?.postMessage({ type: "cancel" });
  checkPort?.disconnect();
  closing = true;
  const saved = await closeEditor(false);
  if (!saved && state) {
    closing = false;
    return;
  }
  await queue;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const lid = document.querySelector(".lid");
    const currentAngle = getComputedStyle(lid).transform;
    lid.getAnimations().forEach(animation => animation.cancel());
    const motion = lid.animate(
      [{ transform: currentAngle, visibility: "visible" },
       { transform: "rotateX(0deg)", visibility: "visible" }],
      { duration: 300, easing: "cubic-bezier(.55,.05,.85,.5)", fill: "forwards" }
    );
    await motion.finished.catch(() => {});
  }
  if (window.parent === window) window.close();
  else window.parent.postMessage("still-point-close", "*");
}

toggle.addEventListener("click", () => editorOpen ? closeEditor() : openEditor());
el("intention-form").addEventListener("submit", event => {
  event.preventDefault();
  closeEditor();
});
el("interval-form").addEventListener("submit", event => {
  event.preventDefault();
  saveInterval();
  intervalField.blur();
});
intervalField.addEventListener("change", saveInterval);
el("break").addEventListener("click", () => { checkPort?.postMessage({ type: "cancel" }); request("take-break"); });
el("keep").addEventListener("click", () => { checkPort?.postMessage({ type: "cancel" }); request("keep-going"); });
el("back").addEventListener("click", async () => {
  checkPort?.postMessage({ type: "cancel" });
  const next = await request("back");
  if (next?.tabId != null) closeWatch();
});
el("close").addEventListener("click", closeWatch);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (editorOpen) closeEditor();
  else closeWatch();
});
window.addEventListener("message", event => {
  if (event.source === window.parent && event.data === "still-point-close-request") closeWatch();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.state?.newValue && !pendingUpdates) render(changes.state.newValue);
});
request("get");
setInterval(tick, 250);
if (window.parent !== window) window.parent.postMessage("still-point-ready", "*");

const checkParams = new URLSearchParams(location.search);
const checkId = checkParams.get("check");
let checkPort;
if (checkId) {
  checkPort = chrome.runtime.connect({ name: "watch" });
  checkPort.onMessage.addListener(progress => {
    if (progress.checkId !== checkId) return;
    const status = el("check-status");
    const explanation = el("check-explanation");
    const next = el("check-next");
    const cancel = el("check-cancel");
    if (progress.type === "waiting" || progress.type === "attempt") {
      status.textContent = progress.message;
      explanation.textContent = "";
      next.textContent = "";
      cancel.hidden = false;
    }
    if (progress.type === "preview") {
      status.textContent = "Preview — checking…";
      explanation.textContent = progress.text;
      cancel.hidden = false;
    }
    if (progress.type === "complete") {
      status.textContent = progress.answer.assessment.replaceAll("_", " ") + (progress.attempt === 2 ? " · corrected" : "");
      explanation.textContent = progress.answer.explanation;
      next.textContent = progress.answer.next_step;
      cancel.hidden = true;
    }
    if (progress.type === "invalid" || progress.type === "error" || progress.type === "cancelled") {
      status.textContent = progress.message;
      explanation.textContent = "";
      next.textContent = "";
      cancel.hidden = true;
    }
  });
  checkPort.onDisconnect.addListener(() => { checkPort = null; });
}
el("check-cancel").addEventListener("click", () => {
  checkPort?.postMessage({ type: "cancel" });
  el("check-status").textContent = "Cancelled.";
  el("check-cancel").hidden = true;
});
chrome.storage.local.get("model").then(({ model = "flash_lite" }) => { el("model").value = model; });
el("model").addEventListener("change", () => request("set-model", { model: el("model").value }));
