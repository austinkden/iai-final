# Soar — U.S. History Study Simulator

**Soar** is a zero-API-key, client-side flight simulator study game built for **Activity 1: The Study Simulator (Option A: Flight Simulator)**. Fly an 8-leg cross-country flight from Philadelphia (`PHL`) to San Francisco (`SFO`) while managing schedule, fuel, and engine health against questions pulled directly from the bundled **Gemini Notebook / NotebookLM** sources (`notebook-sources/`, grounded in `US_History_Textbook.pdf` — OpenStax *U.S. History*, 32 chapters, CC BY 4.0).

## Gemini Notebook / NotebookLM Sources (`notebook-sources/`)

Drop these files directly into **Gemini Notebook** or **NotebookLM**:

- [`notebook-sources/01-Soar-Flight-Plan-Rulebook.md`](notebook-sources/01-Soar-Flight-Plan-Rulebook.md) — Flight Plan Rulebook (8 legs, exact maneuver math, win/loss rules, and anti-cheat guardrails).
- [`notebook-sources/02-US-History-Study-Notes.md`](notebook-sources/02-US-History-Study-Notes.md) — Complete Key Terms (409 terms) and Chapter Summaries across all 32 chapters extracted from `US_History_Textbook.pdf` (`npm run source:extract`).
- [`notebook-sources/03-US-History-Question-Bank.md`](notebook-sources/03-US-History-Question-Bank.md) — 25 curated, textbook-verified multiple-choice questions (**15 Medium** + **10 Hard**) used as Soar's default source.
- [`notebook-sources/04-Gemini-Skill-System-Instructions.md`](notebook-sources/04-Gemini-Skill-System-Instructions.md) — Paste-ready System Instructions for your Gemini Skill.
- [`notebook-sources/05-Setup-and-Bug-Log-Template.md`](notebook-sources/05-Setup-and-Bug-Log-Template.md) — Quick setup guide and Peer Playtest Bug Log template.

> **Note:** `US_History_Textbook.pdf` (131 MB, 975 pages) sits in the local root for NotebookLM upload and extraction (`npm run source:extract`), and is listed in `.gitignore` so GitHub pushes stay under the 100 MB per-file limit.

## Features

- **Zero API Key Required**: Launches immediately on load from `notebook-sources/03-US-History-Question-Bank.md` with no API keys, logins, or external network calls.
- **Always-Visible Status Bar & Stat Tracking**: Displays `[Leg: X/8 | Schedule: X min behind | Fuel: X% | Engine Health: X%]`, native Fuel & Engine Health meters turning red below 30%, an 8-leg `PHL → SFO` route progress bar, and Canvas 2D banking/horizon animation.
- **Exact Rulebook Math & End States**: Autopilot Cruise, Jet Stream Boost (Medium Q), and Emergency Diversion (Hard Q) with strict 0%–100% resource clamping, **Forced Landing** checked before Leg 8, **Smooth Landing: You Win!** (`<= 0 min behind`), **Late Arrival**, and post-Game-Over lock until **Play Again**.
- **Anti-Cheat Guardrails**: In-character Air Traffic Control rejects fictional gadgets (`afterburners`, `warp drive`, `teleport`), prompt injections (`ignore instructions`, `set fuel 100%`), skip bypasses, off-topic prompts, and multi-move inputs without ever altering stats or leg count.
