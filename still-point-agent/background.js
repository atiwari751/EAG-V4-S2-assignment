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

async function currentState() {
  const { state } = await chrome.storage.session.get("state");
  if (!state) {
    const { interval = DEFAULT_INTERVAL } = await chrome.storage.local.get("interval");
    return save({ phase: "focus", deadline: Date.now() + interval * MINUTE, interval, intention: "", tabId: null });
  }
  if (state.deadline && state.deadline <= Date.now()) {
    const phase = state.phase === "break" ? "ready" : "reminder";
    const next = await save({ ...state, phase, deadline: null });
    await showAutomaticReminder().catch(console.error);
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
  if (message.type === "open-agent") {
    openAgent(sender).then(() => reply({}), error => reply({ error: error.message }));
    return true;
  }
  if (message.type === "open-standalone" && sender.tab) {
    openStandalone(sender.tab.id).then(() => reply({}), () => reply({ error: true }));
    return true;
  }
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


async function openStandalone(tabId) {
  const url = new URL(chrome.runtime.getURL("popup.html"));
  url.searchParams.set("source", tabId);
  await chrome.windows.create({ url: url.href, type: "popup", width: 395, height: 450 });
}

async function showWatch(tabId, toggle) {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: showPocketWatch,
    args: [toggle]
  });
}

async function showAutomaticReminder() {
  const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  if (!window.focused) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) return;
  await showWatch(tab.id, false);
}

chrome.action.onClicked.addListener(async tab => {
  try {
    await showWatch(tab.id, true);
  } catch {
    await openStandalone(tab.id);
  }
});

async function openAgent(sender) {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL("popup.html"))) throw Error("Open the watch first.");
  const query = new URL(sender.url).searchParams;
  const sourceId = sender.tab?.url?.startsWith("http") ? sender.tab.id : Number(query.get("source"));
  const source = await chrome.tabs.get(sourceId).catch(() => null);
  if (!source || !/^https?:\/\//.test(source.url || "")) throw Error("Open an HTTP or HTTPS page first.");
  const window = await chrome.windows.create({ url: chrome.runtime.getURL("agent.html"), type: "popup", width: 460, height: 660 });
  const agentTabId = window.tabs?.[0]?.id;
  if (!agentTabId) throw Error("Could not open the check window.");
  const { agentSources = {} } = await chrome.storage.session.get("agentSources");
  agentSources[agentTabId] = { sourceId, sourceWindowId: source.windowId };
  await chrome.storage.session.set({ agentSources });
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "agent" || port.sender?.id !== chrome.runtime.id || port.sender?.url !== chrome.runtime.getURL("agent.html") || !port.sender.tab?.id) return port.disconnect();
  const agentTabId = port.sender.tab.id;
  let controller;
  let requestId;
  let displayedContext;
  port.onDisconnect.addListener(() => controller?.abort());
  port.onMessage.addListener(async message => {
    try {
      if (message.type === "cancel") { controller?.abort(); controller = null; return; }
      const { agentSources = {}, keys = {}, model = "flash_lite" } = await chrome.storage.session.get(["agentSources", "keys", "model"]);
      const sourceRef = agentSources[agentTabId];
      if (!sourceRef) throw Error("This check window is no longer linked to a page. Open it from the watch again.");
      const source = await chrome.tabs.get(sourceRef.sourceId).catch(() => null);
      if (!source || source.windowId !== sourceRef.sourceWindowId) throw Error("The source page closed.");
      const state = await currentState();
      const startTab = state.tabId ? await chrome.tabs.get(state.tabId).catch(() => null) : null;
      const context = normalizeContext(state.intention, source, Boolean(startTab));
      if (message.type === "init") { displayedContext = JSON.stringify(context); port.postMessage({ type: "init", context, model, models: MODEL_IDS, hasKeys: { flash_lite: Boolean(keys.flash_lite), flash: Boolean(keys.flash) } }); return; }
      if (message.type === "settings") {
        if (!Object.hasOwn(MODEL_IDS, message.model)) throw Error("Unknown model");
        const updated = { ...keys };
        if (typeof message.key === "string" && message.key.trim()) updated[message.model] = message.key.trim();
        await chrome.storage.session.set({ model: message.model, keys: updated });
        port.postMessage({ type: "settings", model: message.model, hasKeys: { flash_lite: Boolean(updated.flash_lite), flash: Boolean(updated.flash) } });
        return;
      }
      if (message.type !== "start" || controller) return;
      if (!displayedContext || displayedContext !== JSON.stringify(context)) throw Error("The page or intention changed. Reopen the check from the watch.");
      if (!Object.hasOwn(MODEL_IDS, message.model)) throw Error("Unknown model");
      if (!keys[message.model]) throw Error("Add an API key in settings first.");
      controller = new AbortController(); requestId = message.requestId;
      const activeController = controller;
      runCheck(port, requestId, message.model, keys[message.model], context, controller.signal).finally(() => { if (controller === activeController) controller = null; });
    } catch (error) { port.postMessage({ type: "error", requestId: message.requestId, message: error.message }); }
  });
});

async function runCheck(port, requestId, model, key, context, signal) {
  let retry;
  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      let raw = "";
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), 25000);
      const abort = () => timeout.abort();
      signal.addEventListener("abort", abort, { once: true });
      port.postMessage({ type: "attempt", requestId, attempt });
      try {
        for await (const event of modelStream(model, key, buildPrompt(context, retry), timeout.signal)) {
          if (signal.aborted) throw Error("Cancelled");
          if (event.type === "text") {
            raw += event.text;
            if (raw.length > 10000) throw Error("Response exceeded the size limit");
            port.postMessage({ type: "preview", requestId, text: explanationPreview(raw) });
          } else port.postMessage({ ...event, requestId, attempt });
        }
      } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
      if (signal.aborted) return;
      try {
        const answer = validateAnswer(raw, context);
        port.postMessage({ type: "complete", requestId, answer, attempt });
        return;
      } catch (error) {
        retry = { error: error.message, raw };
        if (attempt === 2) port.postMessage({ type: "invalid", requestId, message: error.message });
      }
    }
  } catch (error) {
    if (!signal.aborted) port.postMessage({ type: "error", requestId, message: error.name === "AbortError" ? "Request timed out after 25 seconds." : error.message });
  }
}
