async function* sse(response, signal) {
  if (!response.ok) {
    const body = await response.text();
    throw Error(`HTTP ${response.status}: ${body.slice(0, 180)}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop();
      for (const block of blocks) {
        const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (data && data !== "[DONE]") yield JSON.parse(data);
      }
      if (signal.aborted) throw Error("Cancelled");
    }
    if (buffer.trim()) throw Error("Incomplete stream");
  } finally { reader.releaseLock(); }
}
async function* modelStream(provider, key, prompt, signal) {
  const model = MODEL_IDS[provider];
  if (!model) throw Error("Unknown model");
  if (!key) throw Error(`Enter a ${provider} API key in settings.`);
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 2048,
        thinkingConfig: { thinkingLevel: provider === "flash" ? "LOW" : "MINIMAL" },
        responseMimeType: "application/json",
        responseJsonSchema: CHECK_SCHEMA
      }
    })
  });
  let finishReason;
  for await (const event of sse(response, signal)) {
    const candidate = event.candidates?.[0];
    if (candidate?.finishReason) finishReason = candidate.finishReason;
    for (const part of candidate?.content?.parts || []) if (part.text) yield { type: "text", text: part.text };
    if (event.usageMetadata) yield { type: "usage", input: event.usageMetadata.promptTokenCount, output: event.usageMetadata.candidatesTokenCount, thoughts: event.usageMetadata.thoughtsTokenCount };
  }
  if (finishReason !== "STOP") throw Error(`Gemini stopped: ${finishReason || "incomplete"}`);
}
