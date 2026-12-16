importScripts("overlay.js", "check-core.js", "providers.js");

const MINUTE = 60_000;
const DEFAULT_INTERVAL = 30;
const ALARM = "still-point";
let queue = Promise.resolve();

function serialize(task) {
  const result = queue.then(task);
  queue = result.catch(console.error);
  return result;
}

async function syncReminder(state) {
  const badge = { reminder: "•", ready: "•" }[state.phase] ?? "";
  const title = {
    focus: "Still Point",
    reminder: "Still Point — Time for a break?",
    break: "Still Point — Break in progress",
    ready: "Still Point — Ready when you are"
  }[state.phase];

  const alarm = await chrome.alarms.get(ALARM);
  if (state.deadline && alarm?.scheduledTime !== state.deadline) {
    await chrome.alarms.create(ALARM, { when: state.deadline });
  } else if (!state.deadline && alarm) {
    await chrome.alarms.clear(ALARM);
  }
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({ color: "#9c542c" }),
    chrome.action.setBadgeText({ text: badge }),
    chrome.action.setTitle({ title })
  ]);
}

async function save(state) {
  await chrome.storage.session.set({ state });
  await syncReminder(state);
  return state;
}

let stateTransition = Promise.resolve();
function currentState() {
  const result = stateTransition.then(loadCurrentState);
  stateTransition = result.catch(() => {});
  return result;
}

async function loadCurrentState() {
  const { state } = await chrome.storage.session.get("state");
  if (!state) {
    const { interval = DEFAULT_INTERVAL } = await chrome.storage.local.get("interval");
    return save({ phase: "focus", deadline: Date.now() + interval * MINUTE, interval, intention: "", tabId: null });
  }
  if (state.deadline && state.deadline <= Date.now()) {
    const phase = state.phase === "break" ? "ready" : "reminder";
    const next = await save({ ...state, phase, deadline: null });
    if (phase === "reminder") await startReminderCheck(next).catch(console.error);
    else await showAutomaticReminder().catch(console.error);
    return next;
  }
  return state;
}

async function handle(message, sender) {
  const state = await currentState();
  const interval = state.interval ?? DEFAULT_INTERVAL;
  switch (message.type) {
    case "get":
      return state;
    case "set-model": {
      if (!Object.hasOwn(MODEL_IDS, message.model)) throw Error("Unknown model");
      await chrome.storage.local.set({ model: message.model });
      return state;
    }
    case "set-interval": {
      const minutes = message.minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
        throw new Error("Invalid reminder interval");
      }
      await chrome.storage.local.set({ interval: minutes });
      const deadline = state.phase === "focus" ? Date.now() + minutes * MINUTE : state.deadline;
      return save({ ...state, interval: minutes, deadline });
    }
    case "set-intention": {
      const intention = message.intention.trim().slice(0, 120);
      const originalTab = sender.frameId === 0 && sender.url
        ? Number(new URL(sender.url).searchParams.get("source"))
        : null;
      const startingTab = originalTab || sender.tab?.id || null;
      return save({ ...state, intention, tabId: intention ? startingTab : null });
    }
    case "keep-going":
      return save({ ...state, phase: "focus", deadline: Date.now() + interval * MINUTE });
    case "take-break":
      return save({ ...state, phase: "break", deadline: Date.now() + 2 * MINUTE });
    case "back": {
      if (state.tabId === null) return state;
      let tab;
      try {
        tab = await chrome.tabs.update(state.tabId, { active: true });
      } catch {
        return save({ ...state, tabId: null });
      }
      await chrome.windows.update(tab.windowId, { focused: true });
      return save({ ...state, phase: "focus", deadline: Date.now() + interval * MINUTE });
    }
    default:
      throw new Error("Unknown action");
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  serialize(() => handle(message, sender)).then(state => reply({ state }), () => reply({ error: true }));
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) serialize(currentState);
});

chrome.tabs.onRemoved.addListener(tabId => {
  serialize(async () => {
    const { state } = await chrome.storage.session.get("state");
    if (state?.tabId === tabId) await save({ ...state, tabId: null });
  });
});

serialize(async () => syncReminder(await currentState()));


async function showWatch(tabId, toggle, checkId = "", watchToken = "") {
  await chrome.scripting.executeScript({ target: { tabId }, func: showPocketWatch, args: [toggle, checkId, watchToken] });
}

async function showAutomaticReminder() {
  const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  if (!window.focused) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) return;
  await showWatch(tab.id, false);
}

chrome.action.onClicked.addListener(async tab => {
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) return;
  const state = await currentState();
  await showWatch(tab.id, true, state.checkTabId === tab.id ? state.checkId : "", state.checkTabId === tab.id ? state.watchToken : "").catch(console.error);
});

function visiblePageText() {
  if (!document.body) return "";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const lines = [];
  let length = 0;
  while (walker.nextNode() && length < 4000) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!parent || parent.closest('form, input, textarea, select, [contenteditable], script, style, noscript')) continue;
    const style = getComputedStyle(parent);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const text = node.textContent.replace(/\s+/g, " ").trim();
    if (text) { lines.push(text); length += text.length + 1; }
  }
  return lines.join(" ").slice(0, 4000);
}

const watchPorts = new Set();
let activeCheck;

async function publishCheck(progress) {
  const { state, checkProgress } = await chrome.storage.session.get(["state", "checkProgress"]);
  if (state?.checkId !== progress.checkId || (checkProgress?.checkId === progress.checkId && checkProgress.type === "cancelled" && progress.type !== "cancelled")) return;
  await chrome.storage.session.set({ checkProgress: progress });
  for (const port of watchPorts) {
    try { port.postMessage(progress); } catch { watchPorts.delete(port); }
  }
}

async function startReminderCheck(state) {
  activeCheck?.controller.abort();
  const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  if (!window.focused) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  if (!tab?.id || !/^https?:\/\//.test(tab.url || "")) return;
  const checkId = crypto.randomUUID();
  const watchToken = crypto.randomUUID();
  const linked = await save({ ...state, checkId, watchToken, checkTabId: tab.id });
  await publishCheck({ type: "waiting", checkId, message: "Reading this page…" });
  const controller = new AbortController();
  activeCheck = { checkId, controller };
  await showWatch(tab.id, false, checkId, watchToken).catch(console.error);
  runReminderCheck(linked, tab, controller.signal).finally(() => {
    if (activeCheck?.checkId === checkId) activeCheck = null;
  });
}

async function runReminderCheck(state, tab, signal) {
  const checkId = state.checkId;
  try {
    if (!state.intention) throw Error("Save an intention to get an attention check next time.");
    const [{ result: pageText }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: visiblePageText });
    const currentTab = await chrome.tabs.get(tab.id);
    if (currentTab.url !== tab.url) throw Error("The page changed while it was being checked.");
    const startTab = state.tabId ? await chrome.tabs.get(state.tabId).catch(() => null) : null;
    const context = normalizeContext(state.intention, currentTab, Boolean(startTab), pageText || "");
    const { model = "flash_lite" } = await chrome.storage.local.get("model");
    const response = await fetch(chrome.runtime.getURL("gemini-key.txt"));
    if (!response.ok) throw Error("Add gemini-key.txt to the extension package and reload it.");
    const key = (await response.text()).trim();
    if (!key) throw Error("The packaged Gemini key is empty.");
    if (signal.aborted) return;
    let retry;
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (signal.aborted) return;
      let raw = "";
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), 25000);
      const abort = () => timeout.abort();
      signal.addEventListener("abort", abort, { once: true });
      await publishCheck({ type: "attempt", checkId, attempt, message: attempt === 2 ? "Checking the reply again…" : "Checking this page…" });
      try {
        for await (const event of modelStream(model, key, buildPrompt(context, retry), timeout.signal)) {
          if (signal.aborted) return;
          if (event.type === "text") {
            raw += event.text;
            if (raw.length > 10000) throw Error("Response exceeded the size limit");
            const text = explanationPreview(raw);
            if (text) await publishCheck({ type: "preview", checkId, attempt, text });
          }
        }
      } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
      if (signal.aborted) return;
      try {
        const answer = validateAnswer(raw, context);
        await publishCheck({ type: "complete", checkId, answer, attempt });
        return;
      } catch (error) {
        retry = { error: error.message, raw };
        if (attempt === 2) await publishCheck({ type: "invalid", checkId, message: "Could not validate the model reply." });
      }
    }
  } catch (error) {
    if (!signal.aborted) await publishCheck({ type: "error", checkId, message: error.name === "AbortError" ? "The model request timed out." : error.message });
  }
}

chrome.runtime.onConnect.addListener(async port => {
  if (port.name !== "watch" || port.sender?.id !== chrome.runtime.id || !port.sender.url?.startsWith(chrome.runtime.getURL("popup.html"))) return port.disconnect();
  const state = await currentState();
  const params = new URL(port.sender.url).searchParams;
  const sourceId = port.sender.tab?.id;
  if (!state.checkId || params.get("check") !== state.checkId || params.get("token") !== state.watchToken || sourceId !== state.checkTabId) return port.disconnect();
  watchPorts.add(port);
  const { checkProgress } = await chrome.storage.session.get("checkProgress");
  if (checkProgress?.checkId === state.checkId) {
    if (["waiting", "attempt", "preview"].includes(checkProgress.type) && activeCheck?.checkId !== state.checkId) {
      const interrupted = { type: "error", checkId: state.checkId, message: "The check was interrupted. It will run again at the next reminder." };
      await publishCheck(interrupted);
    } else port.postMessage(checkProgress);
  }
  port.onMessage.addListener(message => {
    if (message.type === "cancel" && activeCheck?.checkId === state.checkId) {
      activeCheck.controller.abort();
      publishCheck({ type: "cancelled", checkId: state.checkId, message: "Cancelled." });
    }
  });
  port.onDisconnect.addListener(() => {
    watchPorts.delete(port);
    if (activeCheck?.checkId === state.checkId) {
      activeCheck.controller.abort();
      publishCheck({ type: "cancelled", checkId: state.checkId, message: "Cancelled." });
    }
  });
});
