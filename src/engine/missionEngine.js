/**
 * Pure ES6 mission state machine & telemetry engine for Activity 1:
 * Option A — Flight Simulator (PHL -> SFO, 8 legs).
 * Zero DOM, Canvas, Audio, or network dependencies.
 */

export const MISSION_CONSTANTS = Object.freeze({
  TOTAL_LEGS: 8,
  INITIAL_SCHEDULE_BEHIND_MIN: 10,
  INITIAL_FUEL_PCT: 100,
  INITIAL_ENGINE_HEALTH_PCT: 100,
  CRITICAL_THRESHOLD_PCT: 30,
  AUTOPILOT_FUEL_COST: 10,
  AUTOPILOT_ENGINE_COST: 10,
  BOOST_CORRECT_GAIN_MIN: 5,
  BOOST_CORRECT_FUEL_COST: 12,
  BOOST_CORRECT_ENGINE_COST: 12,
  BOOST_WRONG_DELAY_MIN: 5,
  BOOST_WRONG_ENGINE_COST: 20,
  DIVERSION_CORRECT_DELAY_MIN: 5,
  DIVERSION_WRONG_DELAY_MIN: 10,
  COMBO_STEP: 0.25,
  MAX_COMBO: 2.5,
  ROUTE_TOTAL_NM: 2520,
});

export const ROUTE_WAYPOINTS = Object.freeze([
  Object.freeze({ code: 'PHL', city: 'Philadelphia, PA' }),
  Object.freeze({ code: 'PIT', city: 'Pittsburgh, PA' }),
  Object.freeze({ code: 'ORD', city: 'Chicago, IL' }),
  Object.freeze({ code: 'STL', city: 'St. Louis, MO' }),
  Object.freeze({ code: 'DEN', city: 'Denver, CO' }),
  Object.freeze({ code: 'SLC', city: 'Salt Lake City, UT' }),
  Object.freeze({ code: 'RNO', city: 'Reno, NV' }),
  Object.freeze({ code: 'SAC', city: 'Sacramento, CA' }),
  Object.freeze({ code: 'SFO', city: 'San Francisco, CA' }),
]);

export const LEG_NARRATIONS = Object.freeze([
  'Philadelphia Departure clears your aircraft off Runway 27L, ten minutes behind schedule under crisp Atlantic morning skies. Select your opening maneuver to begin Leg 1 toward Pittsburgh.',
  'Passing the Allegheny ridges into Pittsburgh airspace, light crosswinds test your trim as Cleveland Center hands off frequency. Choose your next flight maneuver for Leg 2 toward Chicago.',
  'Lake Michigan gleams beneath broken cumulus decks as Chicago O’Hare Approach sequences heavy Midwest traffic below you. Pick your maneuver for Leg 3 across the heartland to St. Louis.',
  'The Gateway Arch slips beneath your port wingtip while radar shows building headwinds over the Great Plains. Select your Leg 4 maneuver to push west toward Denver.',
  'High-altitude thermals ripple over the Front Range as Denver Center clears you above the snow-dusted Rockies. Choose your Leg 5 maneuver across the continental divide to Salt Lake City.',
  'Desert basin haze stretches toward the Wasatch Mountains while Salt Lake Approach monitors your fuel reserves and engine temperature. Select your Leg 6 maneuver toward Reno.',
  'Turbulent mountain waves curl off the Sierra Nevada foothills as Oakland Center confirms steady westbound cruise. Choose your Leg 7 maneuver over the crest into Sacramento.',
  'Sacramento Valley opens into golden late-afternoon haze with only one final approach corridor left into San Francisco Bay. Make your final Leg 8 maneuver to lock in your arrival time at SFO!',
  'Coastal fog parts over the Golden Gate as San Francisco Tower clears Runway 28R for touchdown.',
]);

export const VALID_MANEUVERS = Object.freeze([
  'autopilot_cruise',
  'jet_stream_boost',
  'emergency_diversion',
]);

const VALID_STATUSES = new Set([
  'ready',
  'awaiting_answer',
  'showing_feedback',
  'smooth_landing',
  'late_arrival',
  'forced_landing',
]);

const GAME_OVER_STATUSES = new Set([
  'smooth_landing',
  'late_arrival',
  'forced_landing',
]);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function buildLossReason(fuelPct, engineHealthPct) {
  if (fuelPct <= 0 && engineHealthPct <= 0) {
    return 'Both Fuel and Engine Health dropped to 0%.';
  }
  if (fuelPct <= 0) {
    return 'Fuel dropped to 0%.';
  }
  return 'Engine Health dropped to 0%.';
}

export function isMissionOver(state) {
  return GAME_OVER_STATUSES.has(state?.status);
}

export function formatScheduleLabel(scheduleBehindMin) {
  const n = Math.round(Number(scheduleBehindMin) || 0);
  if (n === 0) return '0 min behind (On Time)';
  if (n > 0) return `${n} min behind`;
  return `${Math.abs(n)} min early`;
}

export function formatStatusBar(state) {
  const s = state || createMissionState();
  return `[Leg: ${s.leg}/${s.totalLegs} | Schedule: ${formatScheduleLabel(s.scheduleBehindMin)} | Fuel: ${s.fuelPct}% | Engine Health: ${s.engineHealthPct}%]`;
}

export function createMissionState(overrides = {}) {
  const src = overrides && typeof overrides === 'object' ? overrides : {};
  const totalLegs = MISSION_CONSTANTS.TOTAL_LEGS;
  const leg = Number.isFinite(src.leg) ? clamp(Math.floor(src.leg), 0, totalLegs) : 0;
  const scheduleBehindMin = Number.isFinite(src.scheduleBehindMin)
    ? Math.round(src.scheduleBehindMin)
    : MISSION_CONSTANTS.INITIAL_SCHEDULE_BEHIND_MIN;
  const fuelPct = Number.isFinite(src.fuelPct)
    ? clamp(Math.round(src.fuelPct), 0, 100)
    : MISSION_CONSTANTS.INITIAL_FUEL_PCT;
  const engineHealthPct = Number.isFinite(src.engineHealthPct)
    ? clamp(Math.round(src.engineHealthPct), 0, 100)
    : MISSION_CONSTANTS.INITIAL_ENGINE_HEALTH_PCT;

  let status = VALID_STATUSES.has(src.status) ? src.status : 'ready';
  let lossReason = typeof src.lossReason === 'string' ? src.lossReason : null;

  if (fuelPct <= 0 || engineHealthPct <= 0) {
    status = 'forced_landing';
    lossReason = lossReason || buildLossReason(fuelPct, engineHealthPct);
  } else if (leg >= totalLegs && !GAME_OVER_STATUSES.has(status)) {
    status = scheduleBehindMin <= 0 ? 'smooth_landing' : 'late_arrival';
  }

  const pendingManeuver = VALID_MANEUVERS.includes(src.pendingManeuver)
    ? src.pendingManeuver
    : null;

  return {
    status,
    leg,
    totalLegs,
    scheduleBehindMin,
    fuelPct,
    engineHealthPct,
    pendingManeuver: status === 'awaiting_answer' ? pendingManeuver : null,
    questionsAnswered: Number.isFinite(src.questionsAnswered) ? Math.max(0, Math.floor(src.questionsAnswered)) : 0,
    correctCount: Number.isFinite(src.correctCount) ? Math.max(0, Math.floor(src.correctCount)) : 0,
    streak: Number.isFinite(src.streak) ? Math.max(0, Math.floor(src.streak)) : 0,
    comboMultiplier: Number.isFinite(src.comboMultiplier)
      ? clamp(src.comboMultiplier, 1.0, MISSION_CONSTANTS.MAX_COMBO)
      : 1.0,
    guardrailBlocks: Number.isFinite(src.guardrailBlocks) ? Math.max(0, Math.floor(src.guardrailBlocks)) : 0,
    lastOutcome: src.lastOutcome || null,
    flightLog: Array.isArray(src.flightLog) ? [...src.flightLog] : [],
    lossReason,
  };
}

function finalizeLegTransition(baseState, {
  maneuver,
  scheduleDelta = 0,
  fuelSet = null,
  fuelDelta = 0,
  engineSet = null,
  engineDelta = 0,
  isCorrect = null,
  explanation = '',
  questionId = '',
  chosenLabel = '',
  nextCounters = {},
}) {
  const nextFuel = clamp(
    fuelSet !== null ? fuelSet : baseState.fuelPct + fuelDelta,
    0,
    100,
  );
  const nextEngine = clamp(
    engineSet !== null ? engineSet : baseState.engineHealthPct + engineDelta,
    0,
    100,
  );
  const nextSchedule = baseState.scheduleBehindMin + scheduleDelta;
  const nextLeg = clamp(baseState.leg + 1, 0, baseState.totalLegs);

  let nextStatus;
  let lossReason = null;

  // Rulebook check order: Forced Landing MUST be checked before Smooth Landing / Late Arrival
  if (nextFuel <= 0 || nextEngine <= 0) {
    nextStatus = 'forced_landing';
    lossReason = buildLossReason(nextFuel, nextEngine);
  } else if (nextLeg >= baseState.totalLegs) {
    nextStatus = nextSchedule <= 0 ? 'smooth_landing' : 'late_arrival';
  } else {
    nextStatus = maneuver === 'autopilot_cruise' ? 'ready' : 'showing_feedback';
  }

  const outcome = {
    leg: nextLeg,
    maneuver,
    isCorrect,
    explanation,
    questionId,
    chosenLabel,
    deltas: {
      scheduleDelta,
      fuelDelta: nextFuel - baseState.fuelPct,
      engineDelta: nextEngine - baseState.engineHealthPct,
    },
    resultingStatus: nextStatus,
  };

  return {
    ...baseState,
    ...nextCounters,
    status: nextStatus,
    leg: nextLeg,
    scheduleBehindMin: nextSchedule,
    fuelPct: nextFuel,
    engineHealthPct: nextEngine,
    pendingManeuver: null,
    lastOutcome: outcome,
    flightLog: [...baseState.flightLog, outcome],
    lossReason,
  };
}

export function selectManeuver(state, maneuver) {
  const current = state || createMissionState();

  if (isMissionOver(current)) {
    return {
      ok: false,
      needsQuestion: false,
      requiredDifficulty: null,
      reason: 'Flight is already over. Select Play Again to launch a new sortie.',
      state: { ...current },
    };
  }

  if (current.status !== 'ready') {
    return {
      ok: false,
      needsQuestion: false,
      requiredDifficulty: null,
      reason:
        current.status === 'awaiting_answer'
          ? 'Resolve the active ATC study question before selecting another maneuver.'
          : 'Confirm Continue before choosing your next maneuver.',
      state: { ...current },
    };
  }

  if (!VALID_MANEUVERS.includes(maneuver)) {
    return {
      ok: false,
      needsQuestion: false,
      requiredDifficulty: null,
      reason: `Invalid maneuver "${String(maneuver)}". Choose Autopilot Cruise, Jet Stream Boost, or Emergency Diversion.`,
      state: { ...current },
    };
  }

  if (maneuver === 'autopilot_cruise') {
    const nextState = finalizeLegTransition(current, {
      maneuver,
      scheduleDelta: 0,
      fuelDelta: -MISSION_CONSTANTS.AUTOPILOT_FUEL_COST,
      engineDelta: -MISSION_CONSTANTS.AUTOPILOT_ENGINE_COST,
      explanation: 'Autopilot Cruise held schedule steady (-10% Fuel, -10% Engine Health).',
    });
    return {
      ok: true,
      needsQuestion: false,
      requiredDifficulty: null,
      state: nextState,
    };
  }

  const requiredDifficulty = maneuver === 'jet_stream_boost' ? 'medium' : 'hard';
  return {
    ok: true,
    needsQuestion: true,
    requiredDifficulty,
    state: {
      ...current,
      status: 'awaiting_answer',
      pendingManeuver: maneuver,
    },
  };
}

const MANEUVER_OUTCOME_RULES = Object.freeze({
  jet_stream_boost: {
    true: {
      scheduleDelta: -MISSION_CONSTANTS.BOOST_CORRECT_GAIN_MIN,
      fuelSet: null,
      fuelDelta: -MISSION_CONSTANTS.BOOST_CORRECT_FUEL_COST,
      engineSet: null,
      engineDelta: -MISSION_CONSTANTS.BOOST_CORRECT_ENGINE_COST,
    },
    false: {
      scheduleDelta: MISSION_CONSTANTS.BOOST_WRONG_DELAY_MIN,
      fuelSet: null,
      fuelDelta: 0,
      engineSet: null,
      engineDelta: -MISSION_CONSTANTS.BOOST_WRONG_ENGINE_COST,
    },
  },
  emergency_diversion: {
    true: {
      scheduleDelta: MISSION_CONSTANTS.DIVERSION_CORRECT_DELAY_MIN,
      fuelSet: 100,
      fuelDelta: 0,
      engineSet: 100,
      engineDelta: 0,
    },
    false: {
      scheduleDelta: MISSION_CONSTANTS.DIVERSION_WRONG_DELAY_MIN,
      fuelSet: 100,
      fuelDelta: 0,
      engineSet: 100,
      engineDelta: 0,
    },
  },
});

export function resolveQuestionOutcome(state, isCorrect, meta = {}) {
  const current = state || createMissionState();

  if (isMissionOver(current) || current.status !== 'awaiting_answer' || !current.pendingManeuver) {
    return {
      ok: false,
      reason: 'No active study question is awaiting resolution.',
      state: { ...current },
    };
  }

  const correct = Boolean(isCorrect);
  const maneuver = current.pendingManeuver;
  const rule = MANEUVER_OUTCOME_RULES[maneuver]?.[String(correct)];

  if (!rule) {
    return {
      ok: false,
      reason: `Unsupported maneuver state: ${String(maneuver)}`,
      state: { ...current },
    };
  }

  const nextStreak = correct ? current.streak + 1 : 0;
  const nextCombo = correct
    ? Math.min(MISSION_CONSTANTS.MAX_COMBO, Number((current.comboMultiplier + MISSION_CONSTANTS.COMBO_STEP).toFixed(4)))
    : 1.0;

  const nextState = finalizeLegTransition(current, {
    maneuver,
    scheduleDelta: rule.scheduleDelta,
    fuelSet: rule.fuelSet,
    fuelDelta: rule.fuelDelta,
    engineSet: rule.engineSet,
    engineDelta: rule.engineDelta,
    isCorrect: correct,
    explanation: typeof meta.explanation === 'string' ? meta.explanation : '',
    questionId: typeof meta.questionId === 'string' ? meta.questionId : '',
    chosenLabel: typeof meta.chosenLabel === 'string' ? meta.chosenLabel : '',
    nextCounters: {
      questionsAnswered: current.questionsAnswered + 1,
      correctCount: current.correctCount + (correct ? 1 : 0),
      streak: nextStreak,
      comboMultiplier: nextCombo,
    },
  });

  return {
    ok: true,
    state: nextState,
  };
}

export function continueAfterFeedback(state) {
  const current = state || createMissionState();
  if (isMissionOver(current) || current.status !== 'showing_feedback') {
    return { ok: false, state: { ...current } };
  }
  return {
    ok: true,
    state: {
      ...current,
      status: 'ready',
    },
  };
}

export function recordGuardrailBlock(state) {
  const current = state || createMissionState();
  return {
    ...current,
    guardrailBlocks: (current.guardrailBlocks || 0) + 1,
  };
}

export function getWaypointForLeg(leg) {
  const idx = clamp(Math.floor(Number(leg) || 0), 0, ROUTE_WAYPOINTS.length - 1);
  return ROUTE_WAYPOINTS[idx];
}

export function getNarrationForState(state) {
  const current = state || createMissionState();
  if (current.status === 'forced_landing') {
    return `Mayday! ${current.lossReason || 'Critical system failure'} Emergency touchdown forced short of San Francisco.`;
  }
  if (current.status === 'smooth_landing') {
    return `Touchdown at San Francisco (SFO)! You completed all 8 legs at ${formatScheduleLabel(current.scheduleBehindMin)} with ${current.fuelPct}% Fuel and ${current.engineHealthPct}% Engine Health.`;
  }
  if (current.status === 'late_arrival') {
    return `Wheels down at San Francisco (SFO), but ATC logs a Late Arrival at ${formatScheduleLabel(current.scheduleBehindMin)}. Try another sortie to beat the clock!`;
  }
  return LEG_NARRATIONS[clamp(current.leg, 0, LEG_NARRATIONS.length - 1)];
}

export function deriveVisualTelemetry(missionState, flightTimeSec = 0, pitchState = 'level', attitudeTimerSec = 0) {
  const s = missionState || createMissionState();
  const isCrashed = s.status === 'forced_landing';
  const over = isMissionOver(s);
  const isCritical =
    !over &&
    (s.fuelPct < MISSION_CONSTANTS.CRITICAL_THRESHOLD_PCT ||
      s.engineHealthPct < MISSION_CONSTANTS.CRITICAL_THRESHOLD_PCT);

  const avgResource = Math.round((s.fuelPct + s.engineHealthPct) / 2);
  const altitudePct = isCrashed
    ? 0
    : s.status === 'smooth_landing' || s.status === 'late_arrival'
      ? Math.max(20, avgResource)
      : clamp(avgResource, 15, 100);

  const effectivePitch = isCrashed ? 'dive' : attitudeTimerSec > 0 ? pitchState : 'level';
  const airspeedKts = isCrashed
    ? 0
    : over
      ? 140
      : effectivePitch === 'climb'
        ? 300
        : effectivePitch === 'dive' || isCritical
          ? 190
          : 240;

  return {
    status: isCrashed ? 'crashed' : over ? 'idle' : s.leg === 0 && s.status === 'ready' ? 'idle' : 'flying',
    altitudePct,
    altitudeFt: Math.round((altitudePct / 100) * 30000),
    airspeedKts,
    distanceNm: (s.leg / s.totalLegs) * MISSION_CONSTANTS.ROUTE_TOTAL_NM,
    questionsAnswered: s.questionsAnswered,
    correctCount: s.correctCount,
    streak: s.streak,
    comboMultiplier: s.comboMultiplier,
    flightTimeSec,
    isStalling: isCritical,
    pitchState: effectivePitch,
    attitudeTimerSec,
  };
}
