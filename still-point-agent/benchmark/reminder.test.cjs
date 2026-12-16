const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const stored = { state: { phase: 'focus', deadline: Date.now() - 1, interval: 30, intention: 'Read biology notes', tabId: 1 } };
const calls = [];
const tab = { id: 1, windowId: 7, url: 'https://study.example.org/notes?private=1', title: 'Biology notes' };
const answer = JSON.stringify({ assessment: 'aligned', explanation: 'The visible biology notes match your reading intention.', evidence: ['Biology notes'], suggested_action: 'stay', next_step: 'Continue reading the biology notes.' });
const chrome = {
  runtime: { id: 'test', getURL: name => `chrome-extension://test/${name}`, onMessage: { addListener() {} }, onConnect: { addListener() {} } },
  storage: { session: { async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, stored[key]])); }, async set(value) { Object.assign(stored, value); } }, local: { async get() { return { model: 'flash_lite' }; }, async set() {} } },
  alarms: { async get() {}, async create() {}, async clear() {}, onAlarm: { addListener() {} } },
  action: { async setBadgeBackgroundColor() {}, async setBadgeText() {}, async setTitle() {}, onClicked: { addListener() {} } },
  windows: { async getLastFocused() { return { id: 7, focused: true }; } },
  tabs: { async query() { return [tab]; }, async get() { return tab; }, onRemoved: { addListener() {} } },
  scripting: { async executeScript({ func }) { return [{ result: func.name === 'visiblePageText' ? 'Cell biology notes are visible.' : undefined }]; } }
};
const context = { chrome, URL, crypto: require('node:crypto').webcrypto, AbortController, TextDecoder, setTimeout, clearTimeout, console, fetch: async (url, options) => {
  if (url.startsWith('chrome-extension:')) return new Response('demo-key');
  calls.push({ url, body: JSON.parse(options.body) });
  return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: answer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 } })}\n\n`);
} };
vm.createContext(context);
context.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context));
vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), context);
(async () => {
  await vm.runInContext('currentState()', context);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(stored.state.phase, 'reminder');
  assert.equal(calls.length, 1);
  assert.equal(stored.checkProgress.type, 'complete');
  assert.equal(calls[0].body.contents[0].parts[0].text.includes('Cell biology notes are visible.'), true);
  assert.equal(calls[0].body.contents[0].parts[0].text.includes('private=1'), false);
  await vm.runInContext('currentState()', context);
  assert.equal(calls.length, 1);
  stored.state = { ...stored.state, phase: 'focus', deadline: Date.now() - 1, intention: '' };
  await vm.runInContext('currentState()', context);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(calls.length, 1);
  assert.equal(stored.checkProgress.type, 'error');
  console.log('Reminder integration check passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
