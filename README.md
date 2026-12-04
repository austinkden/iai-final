# Soar

**Soar** is a static, client-side aviation flight trivia web game built for GitHub Pages. Pilot an aircraft across a reactive 2D horizon while keeping your altitude up by answering open-ended conceptual questions generated directly from your own documents.

## Features

- **Canvas 2D Flight Simulation & Cockpit HUD**: Endless flight loop with gradual altitude decay (`-3%` per 5s), climb thrust (`+15%` scaled by combo multiplier) on correct answers, dive/altitude loss on misses, altitude-reactive parallax (sky, clouds, mountain terrain silhouette), aircraft climb/dive banking animations, and full crash-landing telemetry.
- **Client-Side Document Ingestion**: Drag-and-drop parsing for PDF (`pdf.js`), DOCX (`mammoth.js`), and Markdown / Plain Text (`FileReader`) files directly in the browser.
- **Gemini 2.5 Flash Question Generation & Semantic Grading**: Generates up to 30 open-ended conceptual questions per document (`temperature: 0.2`) using a user-supplied Gemini API key stored in `localStorage`, and evaluates natural-language answers semantically against source facts.
- **Material 3 Expressive UI**: Styled with seed color **Soar Violet** (`#8859ff`), automatic Light/Dark mode with manual toggle, Large Top App Bar telemetry, elevated surface container layering, floating-label text input, and mobile virtual-keyboard-aware layout.
- **Procedural Audio & Soundscapes**: Synthesized Web Audio / Tone.js stall alarms, throttle hum and climb chimes, radio ATC mic clicks, and a Master Mute toggle.

## Architecture

Soar is a zero-server static web application built with HTML5, Tailwind CSS, and ES6 Modules, deployable directly to GitHub Pages with relative asset paths.
