import './styles/main.css';
import { initTheme } from './ui/themeManager.js';
import { initMobileViewport } from './ui/viewportManager.js';
import { icon, hydrateIcons } from './ui/icons.js';
import { createSettingsStore } from './storage/settingsStore.js';
import {
  FLIGHT_CONSTANTS,
  createFlightState,
  startFlight,
  setEvaluating,
  stepFlight,
  applyAnswerResult,
  getTelemetry,
} from './engine/flightEngine.js';
import { createCanvasRenderer } from './renderer/canvasRenderer.js';
import { createAudioEngine } from './audio/audioEngine.js';
import { parseDocument } from './ingestion/documentParser.js';
import { GeminiClient } from './ai/geminiClient.js';
import { generateQuestions, gradeAnswer, QuestionQueue } from './ai/questionService.js';

const $ = (id) => document.getElementById(id);
const MIN_ANSWER_CHARS = 3;

function syncThemeToggleButton(btn, effectiveTheme) {
  if (!btn) return;
  const isDark = effectiveTheme === 'dark';
  btn.setAttribute('aria-pressed', String(isDark));
  btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  btn.innerHTML = icon(isDark ? 'light_mode' : 'dark_mode');
}

function fmtTime(sec) {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function errMessage(err) {
  if (!err) return 'Unknown error.';
  if (err.name === 'AbortError') return 'Request cancelled.';
  const code = err.code ? String(err.code) : '';
  if (/KEY|AUTH|PERMISSION|401|403/i.test(code) || err.status === 401 || err.status === 403) {
    return 'Gemini rejected the API key. Check it in Settings.';
  }
  if (err.status === 429 || /RATE|QUOTA/i.test(code)) return 'Gemini rate limit reached. Wait a moment and try again.';
  return err.message || String(err);
}

export function bootstrapApp() {
  hydrateIcons();
  const viewport = initMobileViewport();
  const store = createSettingsStore();
  const toggleBtn = $('theme-toggle-btn');
  let effectiveTheme = 'light';

  const theme = initTheme({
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
  let audio = null;
  try {
    audio = createAudioEngine({ initialMuted: store.getMuted() });
  } catch (err) {
    console.warn('[soar] audio unavailable', err);
  }
  const muteBtn = $('mute-btn');
  const syncMute = (m) => {
    muteBtn.setAttribute('aria-pressed', String(m));
    muteBtn.setAttribute('aria-label', m ? 'Unmute audio' : 'Mute audio');
    muteBtn.innerHTML = icon(m ? 'volume_off' : 'volume_up');
  };
  syncMute(store.getMuted());
  const unlockAudio = () => audio?.unlock().catch(() => {});
  muteBtn.addEventListener('click', () => {
    unlockAudio();
    const m = !store.getMuted();
    store.setMuted(m);
    audio?.setMuted(m);
    syncMute(m);
  });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });

  // ---------- Panels ----------
  const panels = ['upload', 'loading', 'question', 'gameover'];
  const show = (name) => {
    for (const p of panels) $(`panel-${p}`).hidden = p !== name;
  };

  // ---------- API key dialog ----------
  const dialog = $('api-dialog');
  const apiInput = $('api-key-input');
  const apiField = $('api-field');
  const apiSupport = $('api-support');
  let pendingAfterKey = null;
  const validateKey = () => {
    const v = apiInput.value.trim();
    const ok = v.length >= 20 && !/\s/.test(v);
    apiField.classList.toggle('is-invalid', v.length > 0 && !ok);
    apiField.classList.toggle('is-valid', ok);
    apiSupport.classList.toggle('is-error', v.length > 0 && !ok);
    apiSupport.textContent = v.length > 0 && !ok ? 'That does not look like a valid Gemini API key.' : 'Get one at aistudio.google.com/apikey';
    return ok;
  };
  const openDialog = (after = null) => {
    pendingAfterKey = after;
    apiInput.value = store.getApiKey() || '';
    validateKey();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    apiInput.focus();
  };
  const closeDialog = () => (typeof dialog.close === 'function' ? dialog.close() : dialog.removeAttribute('open'));
  apiInput.addEventListener('input', validateKey);
  $('settings-btn').addEventListener('click', () => openDialog());
  $('api-cancel-btn').addEventListener('click', () => { pendingAfterKey = null; closeDialog(); });
  $('api-clear-btn').addEventListener('click', () => { store.clearApiKey(); apiInput.value = ''; validateKey(); });
  $('api-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validateKey()) { apiInput.focus(); return; }
    store.setApiKey(apiInput.value.trim());
    closeDialog();
    const fn = pendingAfterKey;
    pendingAfterKey = null;
    fn?.();
  });

  // ---------- Flight + render loop ----------
  const canvas = $('flight-canvas');
  const renderer = createCanvasRenderer(canvas);
  let flight = createFlightState();
  let queue = null;
  let current = null;
  let qNumber = 0;
  let abort = null;
  let rafId = 0;
  let last = performance.now();
  let lastHudKey = '';

  const els = {
    tbAlt: $('tb-alt'), tbSpd: $('tb-spd'), tbDist: $('tb-dist'), tbCombo: $('tb-combo'),
    gauge: $('alt-gauge'), fill: $('alt-fill'), pct: $('alt-pct'), ft: $('alt-ft'),
    stall: $('stall-banner'), toast: $('feedback-toast'),
  };

  function updateHud(t) {
    const pct = Math.round(t.altitudePct);
    const key = `${pct}|${Math.round(t.airspeedKts)}|${t.distanceNm.toFixed(1)}|${t.comboMultiplier}|${t.isStalling}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    els.tbAlt.textContent = `${t.altitudeFt.toLocaleString()} ft`;
    els.tbSpd.textContent = `${Math.round(t.airspeedKts)} kt`;
    els.tbDist.textContent = `${t.distanceNm.toFixed(1)} nm`;
    els.tbCombo.textContent = `x${t.comboMultiplier.toFixed(2)}`;
    els.fill.style.height = `${t.altitudePct}%`;
    els.pct.textContent = `${pct}%`;
    els.ft.textContent = `${t.altitudeFt.toLocaleString()} ft`;
    els.gauge.setAttribute('aria-valuenow', String(pct));
    els.gauge.classList.toggle('is-stalling', t.isStalling);
    els.stall.hidden = !t.isStalling;
  }

  function frame(now) {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (flight.status === 'flying' || flight.status === 'evaluating') {
      const res = stepFlight(flight, dt);
      flight = res.state;
      if (res.events.includes('crashed')) onCrash();
    }
    const t = getTelemetry(flight);
    renderer.render(t, effectiveTheme, dt);
    audio?.updateFlightState(t);
    updateHud(t);
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  let toastTimer = 0;
  function toast(msg, kind) {
    els.toast.innerHTML = icon(kind === 'bad' ? 'close' : kind === 'ok' ? 'check' : 'flight', 18);
    const span = document.createElement('span');
    span.textContent = msg;
    els.toast.append(span);
    els.toast.className = `feedback-toast ${kind || ''}`;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 4500);
  }

  // ---------- Questions ----------
  const qText = $('question-text');
  const answer = $('answer-input');
  const answerField = $('answer-field');
  const answerSupport = $('answer-support');
  const submitBtn = $('submit-btn');
  const skipBtn = $('skip-btn');

  function nextQuestion() {
    current = queue.next();
    qNumber += 1;
    $('q-count').textContent = String(qNumber);
    qText.textContent = current?.prompt || '';
    answer.value = '';
    answerField.classList.remove('is-invalid', 'is-valid');
    answerSupport.classList.remove('is-error');
    answerSupport.textContent = 'Type a full answer in your own words. Enter to transmit.';
    audio?.playAtcClick();
  }

  function validateAnswer(showErr) {
    const v = answer.value.trim();
    const ok = v.length >= MIN_ANSWER_CHARS;
    answerField.classList.toggle('is-invalid', showErr && !ok);
    answerField.classList.toggle('is-valid', ok);
    answerSupport.classList.toggle('is-error', showErr && !ok);
    if (showErr && !ok) answerSupport.textContent = 'Please type an answer before transmitting.';
    else if (ok) answerSupport.textContent = 'Ready to transmit.';
    return ok;
  }
  answer.addEventListener('input', () => validateAnswer(false));
  answer.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $('panel-question').requestSubmit();
    }
  });

  function applyResult(correct, feedback) {
    const res = applyAnswerResult(flight, correct);
    flight = res.state;
    if (correct) audio?.playClimbChime();
    else audio?.playDiveWarning();
    if (feedback) toast(`${correct ? 'Climb!' : 'Dive!'} ${feedback}`, correct ? 'ok' : 'bad');
    if (res.events.includes('crashed') || flight.status === 'crashed') onCrash();
    else nextQuestion();
  }

  $('panel-question').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!current || submitBtn.disabled || flight.status === 'crashed') return;
    if (!validateAnswer(true)) { answer.focus(); return; }
    const client = makeClient();
    if (!client) { openDialog(); return; }
    submitBtn.disabled = true;
    skipBtn.disabled = true;
    submitBtn.textContent = 'Evaluating…';
    flight = setEvaluating(flight, true);
    abort = new AbortController();
    try {
      const grade = await gradeAnswer(client, current, answer.value.trim(), { signal: abort.signal });
      flight = setEvaluating(flight, false);
      if (flight.status !== 'crashed') applyResult(Boolean(grade.isCorrect), grade.feedback);
    } catch (err) {
      flight = setEvaluating(flight, false);
      if (err?.name !== 'AbortError') {
        console.warn('[soar] grading failed', err);
        toast(`Radio failure: ${errMessage(err)}`, 'bad');
      }
    } finally {
      abort = null;
      submitBtn.disabled = false;
      skipBtn.disabled = false;
      submitBtn.textContent = 'Transmit';
      if (!$('panel-question').hidden) answer.focus({ preventScroll: true });
    }
  });
  skipBtn.addEventListener('click', () => {
    if (!current || flight.status === 'crashed') return;
    applyResult(false, `Skipped. Key facts: ${current.referenceFacts}`);
  });

  function makeClient() {
    const key = store.getApiKey();
    return key ? new GeminiClient({ apiKey: key }) : null;
  }

  function startGame() {
    flight = startFlight(createFlightState());
    qNumber = 0;
    queue.reset?.();
    show('question');
    nextQuestion();
    answer.focus({ preventScroll: true });
  }

  function onCrash() {
    abort?.abort();
    const t = getTelemetry(flight);
    $('go-dist').textContent = `${t.distanceNm.toFixed(1)} nm`;
    $('go-answered').textContent = String(t.questionsAnswered);
    $('go-correct').textContent = String(t.correctCount);
    $('go-time').textContent = fmtTime(t.flightTimeSec);
    show('gameover');
    $('restart-btn').focus({ preventScroll: true });
  }

  $('restart-btn').addEventListener('click', () => queue && startGame());
  $('newdoc-btn').addEventListener('click', () => { flight = createFlightState(); show('upload'); });

  // ---------- Upload ----------
  const dropzone = $('dropzone');
  const fileInput = $('file-input');
  const uploadErr = $('upload-error');
  const setUploadError = (msg) => { uploadErr.textContent = msg || ''; uploadErr.hidden = !msg; };

  async function handleFile(file) {
    if (!file) return;
    setUploadError('');
    if (!store.getApiKey()) { openDialog(() => handleFile(file)); return; }
    show('loading');
    $('loading-text').textContent = `Reading ${file.name}…`;
    try {
      const doc = await parseDocument(file);
      $('loading-text').textContent = 'Filing flight plan with ATC — generating questions…';
      const questions = await generateQuestions(makeClient(), doc.text);
      queue = new QuestionQueue(questions);
      toast(`${questions.length} questions loaded from ${doc.fileName}. Cleared for takeoff!`, 'ok');
      startGame();
    } catch (err) {
      console.warn('[soar] load failed', err);
      show('upload');
      setUploadError(errMessage(err));
    } finally {
      fileInput.value = '';
    }
  }

  fileInput.addEventListener('change', () => handleFile(fileInput.files?.[0]));
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  for (const ev of ['dragenter', 'dragover']) {
    dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('is-dragover'); });
  }
  for (const ev of ['dragleave', 'drop']) {
    dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('is-dragover'); });
  }
  dropzone.addEventListener('drop', (e) => handleFile(e.dataTransfer?.files?.[0]));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  show('upload');
  if (!store.getApiKey()) openDialog();

  return {
    theme,
    viewport,
    getFlight: () => flight,
    destroy() {
      cancelAnimationFrame(rafId);
      toggleBtn?.removeEventListener('click', onToggleClick);
      renderer.destroy();
      audio?.dispose();
      theme.destroy();
      viewport.destroy();
    },
  };
}

if (typeof document !== 'undefined' && document.getElementById('flight-canvas')) {
  const boot = () => { window.__soar = bootstrapApp(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}

export { FLIGHT_CONSTANTS };
