const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const context = { URL, fetch, TextDecoder, AbortController, setTimeout, clearTimeout, performance };
vm.createContext(context);
for (const file of ['check-core.js', 'providers.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8'));
if (!process.env.GEMINI_API_KEY) process.loadEnvFile(path.join(root, '..', '.env'));
const keys = { flash_lite: process.env.GEMINI_API_KEY, flash: process.env.GEMINI_API_KEY };
if (!keys.flash_lite) { console.error('Set GEMINI_API_KEY in .env.'); process.exit(1); }
const run = vm.runInContext(`(async (provider, key, fixture) => {
  const input = normalizeContext(fixture.intention, { title: fixture.title, url: fixture.url }, fixture.canReturn);
  let retry, firstPass = false, answer, status = 'invalid', firstTextMs = null, usage = [];
  const started = performance.now();
  for (let attempt = 1; attempt <= 2; attempt++) {
    let raw = '', tokens = {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      for await (const event of modelStream(provider, key, buildPrompt(input, retry), controller.signal)) {
        if (event.type === 'text') {
          raw += event.text;
          if (firstTextMs === null && explanationPreview(raw)) firstTextMs = performance.now() - started;
        }
        if (event.type === 'usage') Object.assign(tokens, Object.fromEntries(Object.entries(event).filter(([key, value]) => ['input', 'output', 'thoughts'].includes(key) && value != null)));
      }
    } catch (error) { status = controller.signal.aborted ? 'timeout' : 'transport_error'; break; }
    finally { clearTimeout(timer); }
    usage.push(tokens);
    try {
      answer = validateAnswer(raw, input);
      if (attempt === 1) firstPass = true;
      status = answer.assessment === fixture.gold && answer.suggested_action === fixture.action ? 'candidate_success' : 'wrong_judgment';
      break;
    } catch (error) { retry = { error: error.message, raw }; }
  }
  return { caseId: fixture.id, model: MODEL_IDS[provider], status, firstPass, attempts: usage.length, firstTextMs: firstTextMs === null ? null : Math.round(firstTextMs), finalMs: Math.round(performance.now() - started), usage, answer };
})`, context);
(async () => {
  const smoke = process.argv.includes('--smoke');
  const output = path.join(__dirname, `runs-${new Date().toISOString().slice(0, 10)}${smoke ? '-smoke' : ''}.jsonl`);
  for (const fixture of smoke ? fixtures.slice(0, 1) : fixtures) for (const provider of ['flash_lite', 'flash']) for (let repetition = 1; repetition <= (smoke ? 1 : 3); repetition++) {
    const result = await run(provider, keys[provider], fixture);
    fs.appendFileSync(output, JSON.stringify({ ...result, repetition }) + '\n');
    console.log(fixture.id, provider, repetition, result.status);
  }
  console.log(output);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
