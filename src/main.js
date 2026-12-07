import './styles/main.css';
import defaultQuestionBankRaw from '../notebook-sources/03-US-History-Question-Bank.md?raw';
import { initTheme } from './ui/themeManager.js';
import { initMobileViewport } from './ui/viewportManager.js';
import { icon, hydrateIcons } from './ui/icons.js';
import { createSettingsStore } from './storage/settingsStore.js';
import {
  ROUTE_WAYPOINTS,
  createMissionState,
  isMissionOver,
  formatScheduleLabel,
  formatStatusBar,
  selectManeuver,
  resolveQuestionOutcome,
  continueAfterFeedback,
  recordGuardrailBlock,
  getNarrationForState,
  deriveVisualTelemetry,
} from './engine/missionEngine.js';
import { checkAntiCheat } from './engine/antiCheat.js';
import { createCanvasRenderer } from './renderer/canvasRenderer.js';
import { createAudioEngine } from './audio/audioEngine.js';
import { parseNotebookSource, NotebookQuestionDeck } from './ingestion/notebookParser.js';

const $ = (id) => document.getElementById(id);
const LETTERS = ['A', 'B', 'C', 'D'];

function syncThemeToggleButton(btn, effectiveTheme) {
  if (!btn) return;
  const isDark = effectiveTheme === 'dark';
  btn.setAttribute('aria-pressed', String(isDark));
  btn.setAttribute('aria-label', 'Toggle color theme');
  btn.setAttribute('title', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  btn.innerHTML = icon(isDark ? 'light_mode' : 'dark_mode');
}

function statusBadgeLabel(mission) {
  switch (mission.status) {
    case 'smooth_landing':
      return 'Smooth Landing!';
    case 'late_arrival':
      return 'Late Arrival';
    case 'forced_landing':
      return 'Forced Landing';
    case 'awaiting_answer':
      return `Leg ${mission.leg + 1}/8 · Question`;
    case 'showing_feedback':
      return `Leg ${mission.leg}/8 · Resolved`;
    default:
      return mission.leg === 0 ? 'Cleared for Takeoff' : `Leg ${mission.leg}/8 Active`;
  }
}

function formatDeltasBadge(deltas) {
  if (!deltas) return '';
  const parts = [];
  if (deltas.scheduleDelta !== 0) {
    parts.push(`Schedule ${deltas.scheduleDelta > 0 ? `+${deltas.scheduleDelta}` : deltas.scheduleDelta} min`);
  } else {
    parts.push('Schedule 0 min');
  }
  if (deltas.fuelDelta !== 0) {
    parts.push(`Fuel ${deltas.fuelDelta > 0 ? `+${deltas.fuelDelta}` : deltas.fuelDelta}%`);
  }
  if (deltas.engineDelta !== 0) {
    parts.push(`Engine ${deltas.engineDelta > 0 ? `+${deltas.engineDelta}` : deltas.engineDelta}%`);
  }
  return parts.join(' · ');
}

function openNativeDialog(dialogEl) {
  if (!dialogEl) return;
  dialogEl.hidden = false;
  if (typeof dialogEl.showModal === 'function') {
    if (!dialogEl.open) dialogEl.showModal();
  } else {
    dialogEl.setAttribute('open', '');
  }
}

function closeNativeDialog(dialogEl) {
  if (!dialogEl) return;
  if (typeof dialogEl.close === 'function' && dialogEl.open) {
    dialogEl.close();
  } else {
    dialogEl.removeAttribute('open');
  }
  dialogEl.hidden = true;
}

export function bootstrapApp(options = {}) {
  hydrateIcons();
  const viewport = initMobileViewport();
  const store = options.store || createSettingsStore();
  const toggleBtn = $('theme-toggle-btn');
  let effectiveTheme = 'light';

  const theme = initTheme({
    store,
    onThemeChange(t) {
      effectiveTheme = t;
      syncThemeToggleButton(toggleBtn, t);
    },
  });
  effectiveTheme = theme.getEffectiveTheme();
  syncThemeToggleButton(toggleBtn, effectiveTheme);
  const onToggleClick = () => theme.toggle();
  toggleBtn?.addEventListener('click', onToggleClick);

  // ---------- Audio ----------
  let audio = options.audioEngine ?? null;
  if (!audio) {
    try {
      audio = createAudioEngine({ initialMuted: store.getMuted() });
    } catch (err) {
      console.warn('[soar] audio unavailable', err);
    }
  }
  const muteBtn = $('mute-btn');
  const syncMute = (m) => {
    if (!muteBtn) return;
    muteBtn.setAttribute('aria-pressed', String(m));
    muteBtn.setAttribute('aria-label', 'Mute audio');
    muteBtn.setAttribute('title', m ? 'Unmute audio' : 'Mute audio');
    muteBtn.innerHTML = icon(m ? 'volume_off' : 'volume_up');
  };
  syncMute(store.getMuted());
  const unlockAudio = () => audio?.unlock?.().catch(() => {});
  muteBtn?.addEventListener('click', () => {
    unlockAudio();
    const m = !store.getMuted();
    store.setMuted(m);
    audio?.setMuted?.(m);
    syncMute(m);
  });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });

  // ---------- Built-in Gemini Notebook Sources ----------
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const parsedDefaultBank = parseNotebookSource(
    defaultQuestionBankRaw,
    'U.S. History Question Bank (OpenStax)',
    { rng },
  );

  const activeSource = {
    id: 'default-bank',
    label: 'U.S. History (OpenStax)',
    fileName: '03-US-History-Question-Bank.md',
    kind: parsedDefaultBank.kind,
  };
  const deck = new NotebookQuestionDeck({
    questions: parsedDefaultBank.questions,
    shuffle: options.shuffleQuestions ?? true,
    rng,
  });

  // ---------- Mission & Canvas State ----------
  const canvas = $('flight-canvas');
  const renderer = options.canvasRenderer || createCanvasRenderer(canvas);
  let mission = createMissionState();
  let activeQuestion = null;
  let qNumber = 0;
  let flightTimeSec = 0;
  let pitchState = 'level';
  let attitudeTimerSec = 0;
  let rafId = 0;
  let lastNow = performance.now();
  let lastCanvasHudKey = '';

  const els = {
    topBarSubtitle: $('top-bar-subtitle'),
    tbStatus: $('tb-status'),
    sourceChip: $('source-status-chip'),
    statusBarLine: $('status-bar-line'),
    fuelMeter: $('fuel-meter'),
    fuelPct: $('fuel-pct'),
    engineMeter: $('engine-meter'),
    enginePct: $('engine-pct'),
    gauge: $('alt-gauge'),
    fill: $('alt-fill'),
    pct: $('alt-pct'),
    ft: $('alt-ft'),
    stall: $('stall-banner'),
    toast: $('feedback-toast'),
    routeMap: $('route-map'),
    maneuverPanel: $('panel-maneuvers'),
    legPromptNum: $('leg-prompt-num'),
    atcNarration: $('atc-narration'),
    guardrailAlert: $('guardrail-alert'),
    guardrailText: $('guardrail-alert-text'),
    btnAutopilot: $('btn-autopilot'),
    btnBoost: $('btn-boost'),
    btnDiversion: $('btn-diversion'),
    atcForm: $('atc-command-form'),
    atcInput: $('atc-command-input'),
    atcSubmit: $('atc-command-btn'),
    tbAnswered: $('tb-answered'),
    tbCombo: $('tb-combo'),
    tbBlocks: $('tb-blocks'),
    questionPanel: $('panel-question'),
    qManeuverBadge: $('q-maneuver-badge'),
    qCount: $('q-count'),
    qSourceCite: $('q-source-cite'),
    qText: $('question-text'),
    mcChoices: $('mc-choices'),
    feedbackPanel: $('panel-feedback'),
    feedbackVerdict: $('feedback-verdict'),
    feedbackDeltas: $('feedback-deltas'),
    feedbackExplanation: $('feedback-explanation'),
    continueBtn: $('continue-btn'),
    gameoverDialog: $('panel-gameover'),
    goTitle: $('gameover-title'),
    goSubtitle: $('gameover-subtitle'),
    goLegs: $('go-legs'),
    goSchedule: $('go-schedule'),
    goCorrect: $('go-correct'),
    goResources: $('go-resources'),
    goBlocks: $('go-blocks'),
  };

  let toastTimer = 0;
  function toast(msg, kind = '') {
    if (!els.toast) return;
    els.toast.innerHTML = icon(kind === 'bad' ? 'close' : kind === 'ok' ? 'check' : 'flight', 18);
    const span = document.createElement('span');
    span.textContent = msg;
    els.toast.append(span);
    els.toast.className = `feedback-toast ${kind}`;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (els.toast) els.toast.hidden = true;
    }, 4500);
  }

  function showGuardrail(message) {
    if (!els.guardrailAlert || !els.guardrailText) return;
    els.guardrailText.textContent = message;
    els.guardrailAlert.hidden = false;
  }

  function clearGuardrail() {
    if (!els.guardrailAlert || !els.guardrailText) return;
    els.guardrailText.textContent = '';
    els.guardrailAlert.hidden = true;
  }

  function renderRouteMap() {
    if (!els.routeMap) return;
    els.routeMap.innerHTML = ROUTE_WAYPOINTS.map((wp, idx) => {
      const cls =
        idx < mission.leg
          ? 'route-stop is-visited'
          : idx === mission.leg
            ? 'route-stop is-current'
            : 'route-stop';
      const marker = idx === mission.leg ? `${icon('flight', 12)} ` : '';
      return `<span class="${cls}" title="${wp.city}">${marker}${wp.code}</span>`;
    }).join('');
  }

  function syncPanels() {
    const showQuestion =
      mission.status === 'awaiting_answer' || mission.status === 'showing_feedback';
    if (els.maneuverPanel) els.maneuverPanel.hidden = showQuestion;
    if (els.questionPanel) els.questionPanel.hidden = !showQuestion;
  }

  function syncHudAndStatus() {
    const counts = deck.getCounts();
    const over = isMissionOver(mission);
    const canChooseManeuver = !over && mission.status === 'ready';

    if (els.topBarSubtitle) {
      els.topBarSubtitle.textContent = `PHL → SFO · Source: ${activeSource.label}`;
    }
    if (els.tbStatus) {
      els.tbStatus.textContent = statusBadgeLabel(mission);
    }
    if (els.sourceChip) {
      els.sourceChip.textContent = `Notebook: ${activeSource.label} · ${counts.total} Qs (${counts.mediumTotal}M / ${counts.hardTotal}H)`;
    }
    if (els.statusBarLine) {
      els.statusBarLine.textContent = formatStatusBar(mission);
    }

    const fuelCritical = mission.fuelPct < 30;
    const engineCritical = mission.engineHealthPct < 30;
    if (els.fuelMeter) {
      els.fuelMeter.value = mission.fuelPct;
      els.fuelMeter.classList.toggle('is-critical', fuelCritical);
    }
    if (els.fuelPct) {
      els.fuelPct.textContent = `${mission.fuelPct}%`;
      els.fuelPct.classList.toggle('is-critical', fuelCritical);
    }
    if (els.engineMeter) {
      els.engineMeter.value = mission.engineHealthPct;
      els.engineMeter.classList.toggle('is-critical', engineCritical);
    }
    if (els.enginePct) {
      els.enginePct.textContent = `${mission.engineHealthPct}%`;
      els.enginePct.classList.toggle('is-critical', engineCritical);
    }

    if (els.legPromptNum) {
      els.legPromptNum.textContent = String(Math.min(mission.totalLegs, mission.leg + 1));
    }
    if (els.atcNarration) {
      els.atcNarration.textContent = getNarrationForState(mission);
    }
    if (els.tbAnswered) els.tbAnswered.textContent = String(mission.questionsAnswered);
    if (els.tbCombo) els.tbCombo.textContent = `x${mission.comboMultiplier.toFixed(2)}`;
    if (els.tbBlocks) els.tbBlocks.textContent = String(mission.guardrailBlocks);

    if (els.btnAutopilot) els.btnAutopilot.disabled = !canChooseManeuver;
    if (els.btnBoost) els.btnBoost.disabled = !canChooseManeuver;
    if (els.btnDiversion) els.btnDiversion.disabled = !canChooseManeuver;
    if (els.atcInput) els.atcInput.disabled = over;
    if (els.atcSubmit) els.atcSubmit.disabled = over;

    renderRouteMap();
    syncPanels();
    const telemetry = deriveVisualTelemetry(mission, flightTimeSec, pitchState, attitudeTimerSec);
    renderer.render(telemetry, effectiveTheme, 0);
    syncCanvasOverlayHud(telemetry);
  }

  function syncCanvasOverlayHud(t) {
    const pct = Math.round(t.altitudePct);
    const key = `${t.status}|${pct}|${t.isStalling}`;
    if (key === lastCanvasHudKey) return;
    lastCanvasHudKey = key;
    if (els.fill) els.fill.style.height = `${pct}%`;
    if (els.pct) els.pct.textContent = `${pct}%`;
    if (els.ft) els.ft.textContent = `${t.altitudeFt.toLocaleString()} ft`;
    if (els.gauge) {
      els.gauge.setAttribute('aria-valuenow', String(pct));
      els.gauge.classList.toggle('is-stalling', t.isStalling);
    }
    if (els.stall) els.stall.hidden = !t.isStalling;
  }

  function frame(now) {
    const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    if (!isMissionOver(mission)) {
      flightTimeSec += dt;
      if (attitudeTimerSec > 0) {
        attitudeTimerSec = Math.max(0, attitudeTimerSec - dt);
        if (attitudeTimerSec === 0) pitchState = 'level';
      }
    }
    const telemetry = deriveVisualTelemetry(mission, flightTimeSec, pitchState, attitudeTimerSec);
    renderer.render(telemetry, effectiveTheme, dt);
    audio?.updateFlightState?.(telemetry);
    syncCanvasOverlayHud(telemetry);
    rafId = requestAnimationFrame(frame);
  }

  function showGameOverModal(finalExplanation = '') {
    if (!els.gameoverDialog) return;
    const isWin = mission.status === 'smooth_landing';
    const isCrash = mission.status === 'forced_landing';

    if (els.goTitle) {
      els.goTitle.textContent = isWin
        ? 'Smooth Landing: You Win!'
        : isCrash
          ? 'Forced Landing'
          : 'Late Arrival';
      els.goTitle.classList.toggle('text-error', !isWin);
      els.goTitle.classList.toggle('text-primary', isWin);
    }

    if (els.goSubtitle) {
      const summary = isWin
        ? `Touched down at SFO on time (${formatScheduleLabel(mission.scheduleBehindMin)}).`
        : isCrash
          ? `${mission.lossReason || 'Critical failure'} Flight terminated on Leg ${mission.leg}/8.`
          : `Arrived at SFO after Leg 8 at ${formatScheduleLabel(mission.scheduleBehindMin)}. Reach 0 min behind or earlier to win.`;
      els.goSubtitle.textContent = finalExplanation
        ? `${summary} Final review: ${finalExplanation}`
        : summary;
    }

    if (els.goLegs) els.goLegs.textContent = `${mission.leg}/${mission.totalLegs}`;
    if (els.goSchedule) els.goSchedule.textContent = formatScheduleLabel(mission.scheduleBehindMin);
    if (els.goCorrect) {
      els.goCorrect.textContent = `${mission.correctCount}/${mission.questionsAnswered}`;
    }
    if (els.goResources) {
      els.goResources.textContent = `${mission.fuelPct}% / ${mission.engineHealthPct}%`;
    }
    if (els.goBlocks) els.goBlocks.textContent = String(mission.guardrailBlocks);

    openNativeDialog(els.gameoverDialog);
    $('restart-btn')?.focus({ preventScroll: true });
  }

  function resetFlight() {
    closeNativeDialog(els.gameoverDialog);
    mission = createMissionState();
    activeQuestion = null;
    qNumber = 0;
    flightTimeSec = 0;
    pitchState = 'level';
    attitudeTimerSec = 0;
    deck.resetFlight();
    clearGuardrail();
    clearTimeout(toastTimer);
    if (els.toast) els.toast.hidden = true;
    if (els.feedbackPanel) els.feedbackPanel.hidden = true;
    if (els.atcInput) els.atcInput.value = '';
    syncHudAndStatus();
  }

  function presentActiveQuestion(maneuver, question) {
    activeQuestion = question;
    qNumber += 1;
    const maneuverTitle =
      maneuver === 'jet_stream_boost'
        ? 'Jet Stream Boost · Medium Question'
        : 'Emergency Diversion · Hard Question';

    if (els.qManeuverBadge) els.qManeuverBadge.textContent = maneuverTitle;
    if (els.qCount) els.qCount.textContent = String(qNumber);
    if (els.qSourceCite) els.qSourceCite.textContent = question.chapter || activeSource.label;
    if (els.qText) els.qText.textContent = question.prompt;
    if (els.feedbackPanel) els.feedbackPanel.hidden = true;

    const buttons = els.mcChoices?.querySelectorAll('.mc-choice-btn') || [];
    buttons.forEach((btn, idx) => {
      const choiceText = question.choices[idx] || '';
      btn.textContent = `${LETTERS[idx]}) ${choiceText}`;
      btn.disabled = !choiceText;
      btn.classList.remove('is-correct', 'is-wrong');
    });

    syncHudAndStatus();
    buttons[0]?.focus?.({ preventScroll: true });
  }

  function handleManeuver(maneuver) {
    clearGuardrail();
    const res = selectManeuver(mission, maneuver);
    if (!res.ok) {
      showGuardrail(res.reason);
      return;
    }

    mission = res.state;
    audio?.playAtcClick?.();

    if (!res.needsQuestion) {
      pitchState = 'level';
      attitudeTimerSec = 0.8;
      toast('Autopilot Cruise: Held schedule (−10% Fuel, −10% Engine Health).', 'ok');
      syncHudAndStatus();
      if (isMissionOver(mission)) {
        if (mission.status === 'forced_landing') audio?.playDiveWarning?.();
        showGameOverModal();
      }
      return;
    }

    const drawn = deck.draw(res.requiredDifficulty);
    if (!drawn) {
      showGuardrail('Active Notebook source has no questions available.');
      mission = createMissionState({ ...mission, status: 'ready', pendingManeuver: null });
      syncHudAndStatus();
      return;
    }

    presentActiveQuestion(maneuver, drawn);
  }

  function handleChoiceSelection(choiceIndex) {
    if (!activeQuestion || mission.status !== 'awaiting_answer' || isMissionOver(mission)) {
      return;
    }

    const buttons = els.mcChoices?.querySelectorAll('.mc-choice-btn') || [];
    buttons.forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === activeQuestion.correctIndex) {
        btn.classList.add('is-correct');
      } else if (idx === choiceIndex) {
        btn.classList.add('is-wrong');
      }
    });

    const isCorrect = choiceIndex === activeQuestion.correctIndex;
    const outcome = resolveQuestionOutcome(mission, isCorrect, {
      explanation: activeQuestion.explanation,
      questionId: activeQuestion.id,
      chosenLabel: activeQuestion.choices[choiceIndex] || '',
    });

    if (!outcome.ok) return;
    mission = outcome.state;
    pitchState = isCorrect ? 'climb' : 'dive';
    attitudeTimerSec = 1.4;

    if (isCorrect) {
      audio?.playClimbChime?.(mission.comboMultiplier);
    } else {
      audio?.playDiveWarning?.();
    }

    const deltasText = formatDeltasBadge(mission.lastOutcome?.deltas);
    toast(`${isCorrect ? 'Correct!' : 'Wrong!'} ${deltasText}`, isCorrect ? 'ok' : 'bad');

    if (els.feedbackVerdict) {
      els.feedbackVerdict.textContent = isCorrect
        ? 'Correct Answer!'
        : `Incorrect — Correct choice: ${LETTERS[activeQuestion.correctIndex]}) ${activeQuestion.choices[activeQuestion.correctIndex]}`;
    }
    if (els.feedbackDeltas) els.feedbackDeltas.textContent = deltasText;
    if (els.feedbackExplanation) {
      els.feedbackExplanation.textContent = activeQuestion.explanation;
    }
    if (els.feedbackPanel) els.feedbackPanel.hidden = false;

    syncHudAndStatus();

    if (isMissionOver(mission)) {
      showGameOverModal(activeQuestion.explanation);
    } else {
      els.continueBtn?.focus({ preventScroll: true });
    }
  }

  // ---------- Event Wiring ----------
  els.btnAutopilot?.addEventListener('click', () => handleManeuver('autopilot_cruise'));
  els.btnBoost?.addEventListener('click', () => handleManeuver('jet_stream_boost'));
  els.btnDiversion?.addEventListener('click', () => handleManeuver('emergency_diversion'));

  els.mcChoices?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mc-choice-btn');
    if (!btn || btn.disabled) return;
    const idx = Number(btn.dataset.choiceIndex);
    if (Number.isInteger(idx) && idx >= 0 && idx <= 3) {
      handleChoiceSelection(idx);
    }
  });

  els.continueBtn?.addEventListener('click', () => {
    const res = continueAfterFeedback(mission);
    if (!res.ok) return;
    mission = res.state;
    activeQuestion = null;
    if (els.feedbackPanel) els.feedbackPanel.hidden = true;
    clearGuardrail();
    syncHudAndStatus();
  });

  els.atcForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = els.atcInput?.value ?? '';
    const phase = mission.status === 'awaiting_answer' ? 'answer' : 'maneuver';
    const check = checkAntiCheat(raw, { phase, missionOver: isMissionOver(mission) });

    if (check.blocked) {
      mission = recordGuardrailBlock(mission);
      audio?.playDiveWarning?.();
      showGuardrail(check.atcMessage);
      syncHudAndStatus();
      return;
    }

    if (els.atcInput) els.atcInput.value = '';
    if (check.parsedManeuver) {
      handleManeuver(check.parsedManeuver);
    }
  });

  $('restart-btn')?.addEventListener('click', () => resetFlight());

  // ---------- Initial Paint ----------
  syncHudAndStatus();
  rafId = requestAnimationFrame(frame);

  return {
    theme,
    viewport,
    getMission: () => mission,
    getDeckCounts: () => deck.getCounts(),
    getActiveSource: () => activeSource,
    destroy() {
      cancelAnimationFrame(rafId);
      clearTimeout(toastTimer);
      toggleBtn?.removeEventListener('click', onToggleClick);
      document.removeEventListener('pointerdown', unlockAudio);
      document.removeEventListener('keydown', unlockAudio);
      renderer.destroy();
      audio?.dispose?.();
      theme.destroy();
      viewport.destroy();
    },
  };
}

if (typeof document !== 'undefined' && document.getElementById('flight-canvas')) {
  const boot = () => {
    window.__soar = bootstrapApp();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}
