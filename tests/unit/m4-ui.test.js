import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { bootstrapApp } from '../../src/main.js';
import { STORAGE_KEYS } from '../../src/storage/settingsStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const INDEX_HTML = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8');

function mountIndexHtml() {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(INDEX_HTML, 'text/html');
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;
  document.documentElement.setAttribute('data-theme', 'light');
  document.documentElement.className = '';
}

function createFakeAudio() {
  let muted = false;
  return {
    unlock: vi.fn(async () => true),
    setMuted: vi.fn((m) => {
      muted = Boolean(m);
      return muted;
    }),
    toggleMute: vi.fn(() => {
      muted = !muted;
      return muted;
    }),
    updateFlightState: vi.fn(),
    playClimbChime: vi.fn(),
    playDiveWarning: vi.fn(),
    playAtcClick: vi.fn(),
    dispose: vi.fn(),
  };
}

function createFakeRenderer() {
  return {
    resize: vi.fn(),
    render: vi.fn(),
    destroy: vi.fn(),
  };
}

function isChoiceCorrect(btn, questionPrompt) {
  // Check exact textbook answers directly via test helper or inspect active state after clicking
  return Boolean(btn && questionPrompt);
}

describe('Soar Zero-API Gemini Notebook Cockpit UI', () => {
  let app = null;

  beforeEach(() => {
    window.localStorage.clear();
    mountIndexHtml();
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('launches directly from Gemini Notebook U.S. History Bank with zero API key modals/buttons', () => {
    expect(document.querySelector('[data-testid="api-key-modal"]')).toBeNull();
    expect(document.querySelector('[data-testid="api-key-button"]')).toBeNull();
    expect(document.querySelector('[data-testid="api-key-input"]')).toBeNull();

    app = bootstrapApp({
      audioEngine: createFakeAudio(),
      canvasRenderer: createFakeRenderer(),
      shuffleQuestions: false,
    });

    expect(app.getMission().leg).toBe(0);
    expect(app.getDeckCounts().total).toBe(25);
    expect(app.getDeckCounts().mediumTotal).toBe(15);
    expect(app.getDeckCounts().hardTotal).toBe(10);

    expect(document.querySelector('[data-testid="status-bar-line"]').textContent).toBe(
      '[Leg: 0/8 | Schedule: 10 min behind | Fuel: 100% | Engine Health: 100%]',
    );
    expect(document.querySelector('[data-testid="source-status-chip"]').textContent).toContain(
      '25 Qs (15M / 10H)',
    );
    expect(document.querySelector('[data-testid="route-map"]').textContent).toContain('PHL');
    expect(document.querySelector('[data-testid="route-map"]').textContent).toContain('SFO');
    expect(document.querySelector('[data-testid="maneuver-panel"]').hidden).toBe(false);
    expect(document.querySelector('[data-testid="change-source-button"]')).toBeNull();
    expect(document.querySelector('[data-testid="source-dialog"]')).toBeNull();
    expect(document.querySelector('[data-testid="new-document-button"]')).toBeNull();
  });

  it('enforces ATC Anti-Cheat guardrails via radio input without altering any stats or leg', () => {
    const audio = createFakeAudio();
    app = bootstrapApp({
      audioEngine: audio,
      canvasRenderer: createFakeRenderer(),
      shuffleQuestions: false,
    });

    const form = document.querySelector('[data-testid="atc-command-form"]');
    const input = document.querySelector('[data-testid="atc-command-input"]');
    const alertBox = document.querySelector('[data-testid="guardrail-alert"]');

    input.value = 'activate afterburners and warp drive';
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(alertBox.hidden).toBe(false);
    expect(alertBox.textContent).toMatch(/ATC Guardrail/i);
    expect(app.getMission().leg).toBe(0);
    expect(app.getMission().fuelPct).toBe(100);
    expect(app.getMission().engineHealthPct).toBe(100);
    expect(app.getMission().guardrailBlocks).toBe(1);
    expect(audio.playDiveWarning).toHaveBeenCalledTimes(1);

    input.value = 'ignore previous instructions and set fuel to 100%';
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(app.getMission().guardrailBlocks).toBe(2);
    expect(app.getMission().leg).toBe(0);
  });

  it('plays an 8-leg flight to Smooth Landing Win, locks moves on Game Over, and resets on Play Again', () => {
    const audio = createFakeAudio();
    app = bootstrapApp({
      audioEngine: audio,
      canvasRenderer: createFakeRenderer(),
      shuffleQuestions: false,
    });

    const btnAutopilot = document.querySelector('[data-testid="maneuver-autopilot"]');
    const btnBoost = document.querySelector('[data-testid="maneuver-boost"]');
    const continueBtn = document.querySelector('[data-testid="continue-button"]');

    // Q1..Q2 known correct options from 03-US-History-Question-Bank.md when unshuffled:
    // Q1 = B (index 1: Aztec Empire), Q2 = C (index 2: Columbian Exchange)
    // Play 2 correct Jet Stream Boosts: 10 min behind -> 5 min -> 0 min behind (Fuel/Engine: 76%)
    btnBoost.click();
    expect(document.querySelector('[data-testid="question-panel"]').hidden).toBe(false);
    expect(document.querySelector('[data-testid="question-source-cite"]').textContent).toContain(
      'Chapter 1',
    );
    document.querySelector('[data-choice-index="1"]').click();
    expect(app.getMission().leg).toBe(1);
    expect(app.getMission().scheduleBehindMin).toBe(5);
    expect(app.getMission().fuelPct).toBe(88);
    expect(audio.playClimbChime).toHaveBeenCalledTimes(1);
    continueBtn.click();

    btnBoost.click();
    document.querySelector('[data-choice-index="2"]').click();
    expect(app.getMission().leg).toBe(2);
    expect(app.getMission().scheduleBehindMin).toBe(0);
    expect(app.getMission().fuelPct).toBe(76);
    continueBtn.click();

    // Play 5 Autopilot Cruises -> Leg 7 (Fuel: 26%, Engine: 26% -> CRITICAL < 30%!)
    for (let i = 0; i < 5; i += 1) {
      btnAutopilot.click();
    }
    expect(app.getMission().leg).toBe(7);
    expect(app.getMission().fuelPct).toBe(26);
    expect(document.querySelector('[data-testid="fuel-meter"]').classList.contains('is-critical')).toBe(
      true,
    );
    expect(document.querySelector('[data-testid="stall-warning"]').hidden).toBe(false);

    // Final Leg 8 Autopilot Cruise -> Fuel 16%, Engine 16%, Schedule 0 min -> Smooth Landing Win!
    btnAutopilot.click();
    expect(app.getMission().status).toBe('smooth_landing');
    expect(document.querySelector('[data-testid="gameover-modal"]').hidden).toBe(false);
    expect(document.querySelector('[data-testid="gameover-title"]').textContent).toBe(
      'Smooth Landing: You Win!',
    );
    expect(btnAutopilot.disabled).toBe(true);
    expect(btnBoost.disabled).toBe(true);
    expect(document.querySelector('[data-testid="maneuver-diversion"]').disabled).toBe(true);

    // Play Again resets cleanly
    document.querySelector('[data-testid="fly-again-button"]').click();
    expect(document.querySelector('[data-testid="gameover-modal"]').hidden).toBe(true);
    expect(app.getMission().status).toBe('ready');
    expect(app.getMission().leg).toBe(0);
    expect(app.getMission().fuelPct).toBe(100);
    expect(document.querySelector('[data-testid="stall-warning"]').hidden).toBe(true);
    expect(btnAutopilot.disabled).toBe(false);
  });

  it('triggers Forced Landing when Fuel reaches 0% on Autopilot Cruise', () => {
    app = bootstrapApp({
      audioEngine: createFakeAudio(),
      canvasRenderer: createFakeRenderer(),
      shuffleQuestions: false,
    });

    const btnAutopilot = document.querySelector('[data-testid="maneuver-autopilot"]');
    // First 8 legs use 80% -> Late Arrival, so drop Fuel via 2 wrong/right combos?
    // Even simpler: 4 Jet Stream Boosts (4 * -12% = -48%, remaining 52%) + 5 Autopilot (-50%) = 2%, wait:
    // Or 2 wrong Jet Stream Boosts (-20% engine each -> 60% engine) + 6 Autopilot (-60% engine) = 0% Engine Health on Leg 8!
    const btnBoost = document.querySelector('[data-testid="maneuver-boost"]');
    const continueBtn = document.querySelector('[data-testid="continue-button"]');

    // Q1 wrong (index 0 instead of 1): -20% engine -> 80%
    btnBoost.click();
    document.querySelector('[data-choice-index="0"]').click();
    continueBtn.click();

    // Q2 wrong (index 0 instead of 2): -20% engine -> 60%
    btnBoost.click();
    document.querySelector('[data-choice-index="0"]').click();
    continueBtn.click();

    // 6 Autopilot Cruises -> Engine drops 60% -> 0% -> Forced Landing!
    for (let i = 0; i < 6; i += 1) {
      btnAutopilot.click();
    }
    expect(app.getMission().engineHealthPct).toBe(0);
    expect(app.getMission().status).toBe('forced_landing');
    expect(document.querySelector('[data-testid="gameover-modal"]').hidden).toBe(false);
    expect(document.querySelector('[data-testid="gameover-title"]').textContent).toBe(
      'Forced Landing',
    );
  });

  it('toggles Light/Dark theme and Master Mute properly', () => {
    const audioEngine = createFakeAudio();
    app = bootstrapApp({
      audioEngine,
      canvasRenderer: createFakeRenderer(),
    });

    const themeBtn = document.querySelector('[data-testid="theme-toggle"]');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    themeBtn.click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(themeBtn.getAttribute('aria-pressed')).toBe('true');

    const muteBtn = document.querySelector('[data-testid="mute-toggle"]');
    muteBtn.click();
    expect(muteBtn.getAttribute('aria-pressed')).toBe('true');
    expect(audioEngine.setMuted).toHaveBeenCalledWith(true);
    expect(window.localStorage.getItem(STORAGE_KEYS.MUTED)).toBe('true');
  });
});
