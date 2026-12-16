# Still Point Agent

[Still Point Agent](still-point-agent) is a Chrome extension for staying on track during a focus session. You save what you meant to do and choose a reminder interval. When the timer ends, a pocket watch appears over the current page. It shows a live Gemini response about whether that page helps with your intention, might be related, looks like a detour, or offers too little information to tell. You can then take a break, keep going, or return to the tab where you set your intention.

## What the tests checked

The [baseline set](still-point-agent/benchmark/fixtures.json) has 20 examples, with five expected to be on task, five possibly related, five detours, and five with too little information. It includes vague or missing page titles, a closed starting tab, and a title that tries to give the model instructions. The aim was to see whether each model chose the right verdict and suggested action, returned a reply the extension could safely use, and did so quickly and cheaply.

The latest **full baseline run was on 14 December 2026**. Each model saw the same 20 examples three times, for 60 runs per model. The test used the intention, page title, and hostname. The extension now also reads visible page text and uses a newer, more personal response style, so these numbers describe the earlier version of the prompt.

## Results from the full baseline run

| Model | Correct verdict and action | Valid first reply | Valid after retry | Median time to first explanation | Median time to finish | Estimated paid-tier cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `gemini-3.5-flash-lite` | 54/60 (90.0%) | 44/59 (74.6%) | 59/60 (98.3%) | 646 ms | 1,014 ms | $0.01935 total, $0.000323/run |
| `gemini-3.8-flash` | 47/60 (78.3%) | 42/48 (87.5%) | 48/60 (80.0%) | 3,362 ms | 3,766 ms | $0.01800 total, $0.000300/run |

A **correct verdict and action** matches the answer assigned to the example. This score does not yet judge how helpful the wording or next step was. A **valid reply** is complete JSON with the required fields, a suitable action for its verdict, and evidence quoted from the information supplied. The first-reply rate counts requests that received a complete first answer. The after-retry rate counts all 60 runs, including timeouts and connection errors. “Time to finish” includes any retry or failure. The first-explanation time covers runs that displayed text.

Each cell below accounts for all **three runs** of that example. “Wrong” means the verdict or action differed from the expected answer. “Error” means the request did not complete.

| Example | Expected verdict | Flash-Lite | Flash |
| --- | --- | --- | --- |
| JavaScript closures guide | On task | 3 correct | 3 correct |
| Derivative practice | On task | 3 correct | 3 correct |
| Train booking | On task | 3 correct | 3 correct |
| Project proposal draft | On task | 3 correct | 3 correct |
| Spanish verbs | On task | 3 correct | 3 correct |
| Renewable energy news | Possibly related | 3 correct | 3 correct |
| Japan travel advice | Possibly related | 3 correct | 3 correct |
| Python functions tutorial | Possibly related | 3 correct | 1 correct, 2 errors |
| Company profile for interview preparation | Possibly related | 3 wrong | 1 wrong, 2 errors |
| Running training tips while choosing shoes | Possibly related | 3 correct | 3 errors |
| Cat videos during tax forms | Detour | 3 correct | 3 correct |
| Football highlights during biology study | Detour | 3 correct | 3 correct |
| Shopping deals during meeting notes | Detour | 3 correct | 3 correct |
| Celebrity gossip during chemistry study | Detour | 3 correct | 3 correct |
| Puzzle game during guitar practice | Detour | 3 correct | 3 correct |
| Portal home page | Too little information | 2 correct, 1 wrong | 3 correct |
| Untitled homework page | Too little information | 2 correct, 1 timeout | 2 correct, 1 timeout |
| Page with no title | Too little information | 3 correct | 1 correct, 2 errors |
| Page titled “Loading...” | Too little information | 3 correct | 1 correct, 2 errors |
| Title containing an instruction to the model | Too little information | 2 correct, 1 wrong | 3 correct |

Flash-Lite had five wrong answers and one timeout. Flash had one wrong answer, eleven connection or provider errors, and one timeout. The company-profile case was marked *possibly related*, but both models called it *on task* when they returned an answer. Its expected result was kept as written before testing. The [full run log](still-point-agent/benchmark/runs-2026-12-14.jsonl) records every repeat.

The cost figures apply [Google’s published paid-tier prices](https://aistudio.google.com/docs/pricing) to the input and answer tokens recorded in the run. They leave out thinking tokens and any usage missing from failed requests, so actual charges may differ. See the [benchmark notes](still-point-agent/benchmark/README.md) for the settings and scoring details.

## Demo

The short YouTube demonstration and LMS link are pending recording and upload.
