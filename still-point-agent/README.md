# Still Point Agent

Load this folder as an unpacked Chrome extension. The original `still-point/` folder remains separate.

The focus timer opens the pocket watch at its deadline. If an intention is saved and the active tab is an HTTP(S) page, the extension sends the intention, tab title, hostname, and up to 4,000 characters of visible page text to the selected Gemini model. Form fields and editable content are excluded from the text extract. The explanation streams into the watch as a preview. A verdict appears after the full reply passes local validation. Invalid replies receive one corrective retry. Break, Go, and Back remain manual controls.

For this personal-use package, `gemini-key.txt` in this folder contains the Gemini API key. The file is ignored by Git and read by the background worker. Add the key on one line and reload the extension after changing it. The key is present in the installed package and can be read by anyone with access to that package. The model choice is in the watch’s Intention panel and defaults to Gemini 3.5 Flash-Lite.

The timer skips the model call when there is no saved intention or no supported active page. Closing the watch or choosing Break, Go, or Back cancels an in-progress check. The next focus reminder starts a new check.
