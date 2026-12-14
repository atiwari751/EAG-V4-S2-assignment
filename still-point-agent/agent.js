const element = id => document.getElementById(id);
const port = chrome.runtime.connect({ name: "agent" });
let context;
let models;
let activeId;
let hasKeys = {};
function refresh() {
  const model = element("model").value;
  element("model-id").textContent = models?.[model] || "";
  element("check").disabled = !context || !hasKeys[model] || Boolean(activeId);
}
port.onMessage.addListener(message => {
  if (message.type === "init") {
    context = message.context; models = message.models; hasKeys = message.hasKeys;
    element("intention").textContent = context.intention;
    element("title").textContent = context.title || "(no title)";
    element("hostname").textContent = context.hostname;
    element("model").value = message.model; refresh(); return;
  }
  if (message.type === "settings") { hasKeys = message.hasKeys; element("status").textContent = "Settings saved."; refresh(); return; }
  if (message.requestId !== activeId) {
    if (message.type === "error" && !activeId) element("status").textContent = message.message;
    return;
  }
  if (message.type === "attempt") {
    element("status").textContent = message.attempt === 2 ? "Checking the reply again…" : "Checking…";
    element("result").hidden = true;
    element("explanation").textContent = "";
  }
  if (message.type === "preview" && message.text) {
    element("result").hidden = false;
    element("assessment").textContent = "Preview — checking…";
    element("explanation").textContent = message.text;
  }
  if (message.type === "complete") {
    const answer = message.answer;
    element("result").hidden = false;
    element("assessment").textContent = answer.assessment.replaceAll("_", " ");
    element("explanation").textContent = answer.explanation;
    element("next-step").textContent = answer.next_step;
    element("return").hidden = answer.suggested_action !== "return_to_start";
    element("status").textContent = message.attempt === 2 ? "Validated after one correction." : "Validated.";
  }
  if (message.type === "invalid" || message.type === "error") {
    element("result").hidden = true;
    element("status").textContent = message.type === "invalid" ? `Could not validate the reply: ${message.message}` : message.message;
  }
  if (["complete", "invalid", "error"].includes(message.type)) {
    activeId = null; element("cancel").hidden = true; refresh();
  }
});
port.onDisconnect.addListener(() => { element("status").textContent = "Connection interrupted. Reopen the check from the watch."; activeId = null; refresh(); });
element("model").addEventListener("change", refresh);
element("save").addEventListener("click", () => {
  port.postMessage({ type: "settings", model: element("model").value, key: element("key").value });
  element("key").value = "";
});
element("check").addEventListener("click", () => {
  activeId = crypto.randomUUID();
  element("return").hidden = true; element("next-step").textContent = "";
  element("status").textContent = "Checking…";
  element("cancel").hidden = false; refresh();
  port.postMessage({ type: "start", model: element("model").value, requestId: activeId });
});
element("cancel").addEventListener("click", () => {
  port.postMessage({ type: "cancel" }); activeId = null;
  element("cancel").hidden = true; element("result").hidden = true;
  element("status").textContent = "Cancelled."; refresh();
});
element("return").addEventListener("click", async () => {
  const reply = await chrome.runtime.sendMessage({ type: "back" });
  element("status").textContent = reply?.state?.tabId == null ? "Starting tab closed." : "Returned to start.";
});
port.postMessage({ type: "init" });
setTimeout(() => { if (!context) port.postMessage({ type: "init" }); }, 400);
