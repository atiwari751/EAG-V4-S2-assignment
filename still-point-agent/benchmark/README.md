# Baseline v1 results

These results were collected before the automatic reminder flow included visible page text and before the courteous in-watch response tone was added. They document the earlier title-and-hostname prompt. Rerun the benchmark with representative page text before comparing the current behavior.

Run date: 2026-12-14. The frozen fixture set has 20 cases, repeated three times on each model. Both models used the same prompt, JSON schema, local validator, 512 output-token cap, and temperature 0. Results are in `runs-2026-12-14.jsonl`.

| Model | Runs | Automatic label/action match | First-pass valid | Post-retry valid | Median first explanation | Median final status | Paid-rate cost estimate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `gemini-3.5-flash-lite` | 60 | 54/60 (90.0%) | 44/59 (74.6%) | 59/60 (98.3%) | 646 ms | 1,014 ms | $0.01935 total / $0.000323 per run |
| `gemini-3.8-flash` | 60 | 47/60 (78.3%) | 42/48 (87.5%) | 48/60 (80.0%) | 3,362 ms | 3,766 ms | $0.01800 total / $0.000300 per run |

Flash-Lite had five label disagreements and one timeout. Flash had one label disagreement, eleven transport errors, and one timeout. Transport errors and timeouts count in the run denominator. First-pass validity uses completed first responses as its denominator. First-explanation latency uses runs with visible explanation text. Final-status latency includes failures and retries.

The match column checks only the frozen assessment and action labels after local validation. It is **not** the full task-success score. Explanation quality and next-step feasibility have not yet been reviewed blind to model identity. For example, both models labeled the company-profile interview case `aligned`, while its frozen label is `possibly_related`. The label remains unchanged.

The cost column estimates paid-tier charges from recorded prompt and candidate tokens using Google's paid standard rates on the run date. Gemini 3.5 Flash-Lite was $0.30 per million input tokens and $2.50 per million output tokens. Gemini 3.8 Flash was $0.75 and $3.75 respectively. The run log did not capture thinking tokens or usage for failed requests, so actual charges may differ. See [Google's pricing](https://aistudio.google.com/docs/pricing).

To rerun, put `GEMINI_API_KEY` in the repo root `.env` and run `node still-point-agent/benchmark/run.cjs`. Run `node still-point-agent/benchmark/run.cjs --smoke` for one case per model. The runner writes JSONL results without credentials.
