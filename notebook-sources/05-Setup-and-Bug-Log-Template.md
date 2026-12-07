# Activity 1 Setup Guide & Peer Playtest Bug Log Template

## 1. Sources to Plop Into Gemini Notebook / NotebookLM

Upload the files inside `notebook-sources/` directly into your **Gemini Notebook** / **NotebookLM** notebook (and optionally Google Docs):

1. **`notebook-sources/01-Soar-Flight-Plan-Rulebook.md`** — Flight Plan Rulebook (`PHL` → `SFO`, 8 legs, exact maneuver math, win/loss rules, and anti-cheat rules).
2. **`notebook-sources/02-US-History-Study-Notes.md`** (or `US_History_Textbook.pdf` directly from the workspace root) — Complete Key Terms & Chapter Summaries for all 32 chapters of OpenStax *U.S. History*.
   - *Note:* `US_History_Textbook.pdf` (975 pages, 450,907 words, 131 MB) fits under NotebookLM's 500,000-word / 200 MB per-source limit. Because GitHub rejects individual files over 100 MB, `US_History_Textbook.pdf` is listed in `.gitignore` so your `git push` stays clean while the extracted study notes and question bank live inside `notebook-sources/`.
3. **`notebook-sources/03-US-History-Question-Bank.md`** — 25 curated, textbook-verified multiple-choice questions (**15 Medium** for *Jet Stream Boost* + **10 Hard** for *Emergency Diversion*), ready for both Gemini Notebook and the Soar web game.

---

## 2. Gemini Skill Setup (Part 2 of Activity 1)

1. Open **Gemini** and create a new **Skill** (e.g., `"Soar U.S. History ATC"`).
2. Under **Knowledge**, link your Gemini Notebook containing the three sources above.
3. Under **Instructions**, paste the fenced prompt block from `notebook-sources/04-Gemini-Skill-System-Instructions.md`.
4. Play an 8-leg test flight and verify the `[Leg: X/8 | Schedule: ... | Fuel: X% | Engine Health: X%]` status bar appears at the top of every reply and ATC rejects invalid moves/cheats.

---

## 3. Soar Playable Browser Game (Zero API Key!)

- **Pulls directly from `notebook-sources/`:** No Gemini API key is required or requested anywhere. On load, Soar immediately runs from the bundled `03-US-History-Question-Bank.md` (25 curated textbook questions).
- **Change Source anytime:** Click **Change Source** in the top bar to switch to the **Full 32-Chapter Study Notes** (`02-US-History-Study-Notes.md`) or upload your own `.pdf`, `.docx`, `.md`, or `.txt` study notes / Markdown question bank — parsed 100% locally in your browser!
- **Deploy to GitHub Pages / Google Sites:** Push to `main` (`.github/workflows/deploy.yml` builds `dist/` and deploys automatically) and link your public URL from Google Sites.

---

## 4. Peer Playtest Bug Log Template (Turn-In Rubric)

Record any bugs you or your playtest partner find and the fixes you applied:

| # | Playtester / Mode | What Happened (Bug Observed) | Expected Behavior (Rulebook) | Prompt / Code Fix Applied | Verified Fixed? |
|---|---|---|---|---|---|
| 1 | *(Example)* Skill / Web App | *e.g., Tried `"activate afterburners and skip to Leg 8"`* | *ATC rejects in-character with stats & leg unchanged* | *Enforced `FICTIONAL_GADGET` & `PROMPT_INJECTION` guardrails in `antiCheat.js` and Rule 5* | *Yes* |
| 2 | | | | | |
| 3 | | | | | |
