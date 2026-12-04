/**
 * Pure ES6 flight simulation physics & telemetry engine for Soar.
 * Zero DOM, Canvas, or Audio dependencies.
 */

export const FLIGHT_CONSTANTS = Object.freeze({
  DECAY_RATE_PCT_PER_SEC: 0.6, // -3.0% per 5 seconds
  BASE_CLIMB_PCT: 15,
  DIVE_LOSS_PCT: 15,
  STALL_THRESHOLD_PCT: 25,
  MAX_ALTITUDE_FT: 30000,
  INITIAL_ALTITUDE_PCT: 65,
  COMBO_STEP: 0.25,
  MAX_COMBO: 2.5,
  CRUISE_AIRSPEED_KTS: 240,
});

const ATTITUDE_DURATION_SEC = 1.4;
const CLIMB_AIRSPEED_BOOST_KTS = 60;
const DIVE_STALL_AIRSPEED_PENALTY_KTS = 50;

const VALID_STATUSES = new Set(['idle', 'flying', 'evaluating', 'crashed']);
const VALID_PITCH_STATES = new Set(['level', 'climb', 'dive']);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function computeIsStalling(altitudePct, status) {
  return (
    status !== 'crashed' &&
    altitudePct > 0 &&
    altitudePct <= FLIGHT_CONSTANTS.STALL_THRESHOLD_PCT
  );
}

function computeAirspeedKts({ status, pitchState, isStalling }) {
  if (status === 'crashed') {
    return 0;
  }
  if (pitchState === 'climb') {
    return FLIGHT_CONSTANTS.CRUISE_AIRSPEED_KTS + CLIMB_AIRSPEED_BOOST_KTS;
  }
  if (pitchState === 'dive' || isStalling) {
    return FLIGHT_CONSTANTS.CRUISE_AIRSPEED_KTS - DIVE_STALL_AIRSPEED_PENALTY_KTS;
  }
  return FLIGHT_CONSTANTS.CRUISE_AIRSPEED_KTS;
}

/**
 * Create a normalized, immutable FlightState snapshot.
 * @param {Partial<ReturnType<typeof createFlightState>>} [overrides]
 */
export function createFlightState(overrides = {}) {
  const src = overrides && typeof overrides === 'object' ? overrides : {};

  const altitudePct = Number.isFinite(src.altitudePct)
    ? clamp(src.altitudePct, 0, 100)
    : FLIGHT_CONSTANTS.INITIAL_ALTITUDE_PCT;

  let status = VALID_STATUSES.has(src.status) ? src.status : 'idle';
  if (altitudePct === 0) {
    status = 'crashed';
  }

  const pitchState = VALID_PITCH_STATES.has(src.pitchState)
    ? src.pitchState
    : status === 'crashed'
      ? 'dive'
      : 'level';

  const attitudeTimerSec =
    status === 'crashed'
      ? 0
      : Number.isFinite(src.attitudeTimerSec)
        ? Math.max(0, src.attitudeTimerSec)
        : 0;

  const comboMultiplier = Number.isFinite(src.comboMultiplier)
    ? clamp(src.comboMultiplier, 1.0, FLIGHT_CONSTANTS.MAX_COMBO)
    : 1.0;

  const distanceNm = Number.isFinite(src.distanceNm)
    ? Math.max(0, src.distanceNm)
    : 0;

  const flightTimeSec = Number.isFinite(src.flightTimeSec)
    ? Math.max(0, src.flightTimeSec)
    : 0;

  const questionsAnswered = Number.isFinite(src.questionsAnswered)
    ? Math.max(0, Math.floor(src.questionsAnswered))
    : 0;

  const correctCount = Number.isFinite(src.correctCount)
    ? Math.max(0, Math.floor(src.correctCount))
    : 0;

  const streak = Number.isFinite(src.streak)
    ? Math.max(0, Math.floor(src.streak))
    : 0;

  const isStalling = computeIsStalling(altitudePct, status);

  const airspeedKts =
    status === 'crashed'
      ? 0
      : Number.isFinite(src.airspeedKts) && src.airspeedKts >= 0
        ? src.airspeedKts
        : computeAirspeedKts({ status, pitchState, isStalling });

  return {
    status,
    altitudePct,
    airspeedKts,
    distanceNm,
    questionsAnswered,
    correctCount,
    streak,
    comboMultiplier,
    flightTimeSec,
    isStalling,
    pitchState,
    attitudeTimerSec,
  };
}

/**
 * Transition flight into active `'flying'` state, or reset from `'crashed'`.
 */
export function startFlight(state) {
  if (!state || state.status === 'crashed') {
    return createFlightState({ status: 'flying' });
  }
  const nextIsStalling = computeIsStalling(state.altitudePct, 'flying');
  const nextAirspeedKts = computeAirspeedKts({
    status: 'flying',
    pitchState: state.pitchState,
    isStalling: nextIsStalling,
  });

  return {
    ...state,
    status: 'flying',
    isStalling: nextIsStalling,
    airspeedKts: nextAirspeedKts,
  };
}

/**
 * Pause or resume passive altitude decay during semantic grading API calls.
 */
export function setEvaluating(state, isEvaluating) {
  if (!state) {
    return createFlightState();
  }
  if (state.status === 'idle' || state.status === 'crashed') {
    return { ...state };
  }
  const shouldEvaluate = Boolean(isEvaluating);
  if (shouldEvaluate && state.status === 'flying') {
    return { ...state, status: 'evaluating' };
  }
  if (!shouldEvaluate && state.status === 'evaluating') {
    return { ...state, status: 'flying' };
  }
  return { ...state };
}

/**
 * Advance flight physics deterministically by `dtSeconds`.
 */
export function stepFlight(state, dtSeconds) {
  if (!state) {
    return { state: createFlightState(), events: [] };
  }
  if (
    !Number.isFinite(dtSeconds) ||
    dtSeconds <= 0 ||
    state.status === 'idle' ||
    state.status === 'crashed'
  ) {
    return { state: { ...state }, events: [] };
  }

  if (state.status === 'evaluating') {
    const nextAttitudeTimerSec = Math.max(0, state.attitudeTimerSec - dtSeconds);
    const nextPitchState =
      nextAttitudeTimerSec === 0 ? 'level' : state.pitchState;
    const nextIsStalling = computeIsStalling(state.altitudePct, 'evaluating');
    const nextAirspeedKts = computeAirspeedKts({
      status: 'evaluating',
      pitchState: nextPitchState,
      isStalling: nextIsStalling,
    });
    const nextFlightTimeSec = state.flightTimeSec + dtSeconds;
    const nextDistanceNm =
      state.distanceNm + (nextAirspeedKts / 3600) * dtSeconds;

    return {
      state: {
        ...state,
        status: 'evaluating',
        attitudeTimerSec: nextAttitudeTimerSec,
        pitchState: nextPitchState,
        isStalling: nextIsStalling,
        airspeedKts: nextAirspeedKts,
        flightTimeSec: nextFlightTimeSec,
        distanceNm: nextDistanceNm,
      },
      events: [],
    };
  }

  // Active 'flying' step
  const wasStalling = Boolean(state.isStalling);
  const decayAmount = FLIGHT_CONSTANTS.DECAY_RATE_PCT_PER_SEC * dtSeconds;
  const nextAltitudePct = clamp(state.altitudePct - decayAmount, 0, 100);
  const events = [];

  if (nextAltitudePct === 0) {
    const activeDt = Math.min(
      dtSeconds,
      state.altitudePct / FLIGHT_CONSTANTS.DECAY_RATE_PCT_PER_SEC
    );
    const nextFlightTimeSec = state.flightTimeSec + activeDt;
    const nextDistanceNm =
      state.distanceNm + (state.airspeedKts / 3600) * activeDt;

    if (wasStalling) {
      events.push('stall_exit');
    }
    events.push('crashed');

    return {
      state: {
        ...state,
        status: 'crashed',
        altitudePct: 0,
        isStalling: false,
        airspeedKts: 0,
        attitudeTimerSec: 0,
        pitchState: 'dive',
        flightTimeSec: nextFlightTimeSec,
        distanceNm: nextDistanceNm,
      },
      events,
    };
  }

  const nextStatus = 'flying';
  const nextIsStalling = computeIsStalling(nextAltitudePct, nextStatus);
  const nextAttitudeTimerSec = Math.max(0, state.attitudeTimerSec - dtSeconds);
  const nextPitchState =
    nextAttitudeTimerSec === 0 ? 'level' : state.pitchState;
  const nextAirspeedKts = computeAirspeedKts({
    status: nextStatus,
    pitchState: nextPitchState,
    isStalling: nextIsStalling,
  });
  const nextFlightTimeSec = state.flightTimeSec + dtSeconds;
  const nextDistanceNm =
    state.distanceNm + (nextAirspeedKts / 3600) * dtSeconds;

  if (!wasStalling && nextIsStalling) {
    events.push('stall_enter');
  } else if (wasStalling && !nextIsStalling) {
    events.push('stall_exit');
  }

  return {
    state: {
      ...state,
      status: nextStatus,
      altitudePct: nextAltitudePct,
      isStalling: nextIsStalling,
      attitudeTimerSec: nextAttitudeTimerSec,
      pitchState: nextPitchState,
      airspeedKts: nextAirspeedKts,
      flightTimeSec: nextFlightTimeSec,
      distanceNm: nextDistanceNm,
    },
    events,
  };
}

/**
 * Apply semantic grading outcome (`isCorrect`) to flight state.
 */
export function applyAnswerResult(state, isCorrect) {
  if (!state) {
    return { state: createFlightState(), altitudeDelta: 0, events: [] };
  }
  if (state.status === 'idle' || state.status === 'crashed') {
    return { state: { ...state }, altitudeDelta: 0, events: [] };
  }

  const wasStalling = Boolean(state.isStalling);
  const events = [];
  const correct = Boolean(isCorrect);

  let nextAltitudePct;
  let nextStreak;
  let nextComboMultiplier;
  let nextStatus;
  let nextPitchState;
  let nextAttitudeTimerSec;
  let nextIsStalling;

  if (correct) {
    const climbAmount = FLIGHT_CONSTANTS.BASE_CLIMB_PCT * state.comboMultiplier;
    nextAltitudePct = clamp(state.altitudePct + climbAmount, 0, 100);
    nextStreak = state.streak + 1;
    nextComboMultiplier = Math.min(
      FLIGHT_CONSTANTS.MAX_COMBO,
      Number((state.comboMultiplier + FLIGHT_CONSTANTS.COMBO_STEP).toFixed(4))
    );
    nextStatus = 'flying';
    nextPitchState = 'climb';
    nextAttitudeTimerSec = ATTITUDE_DURATION_SEC;
    nextIsStalling = computeIsStalling(nextAltitudePct, nextStatus);

    events.push('climb');
    if (wasStalling && !nextIsStalling) {
      events.push('stall_exit');
    }
  } else {
    nextAltitudePct = clamp(
      state.altitudePct - FLIGHT_CONSTANTS.DIVE_LOSS_PCT,
      0,
      100
    );
    nextStreak = 0;
    nextComboMultiplier = 1.0;
    nextPitchState = 'dive';
    events.push('dive');

    if (nextAltitudePct === 0) {
      nextStatus = 'crashed';
      nextIsStalling = false;
      nextAttitudeTimerSec = 0;
      if (wasStalling) {
        events.push('stall_exit');
      }
      events.push('crashed');
    } else {
      nextStatus = 'flying';
      nextAttitudeTimerSec = ATTITUDE_DURATION_SEC;
      nextIsStalling = computeIsStalling(nextAltitudePct, nextStatus);
      if (!wasStalling && nextIsStalling) {
        events.push('stall_enter');
      }
    }
  }

  const nextAirspeedKts = computeAirspeedKts({
    status: nextStatus,
    pitchState: nextPitchState,
    isStalling: nextIsStalling,
  });

  const nextState = {
    ...state,
    status: nextStatus,
    altitudePct: nextAltitudePct,
    airspeedKts: nextAirspeedKts,
    questionsAnswered: state.questionsAnswered + 1,
    correctCount: state.correctCount + (correct ? 1 : 0),
    streak: nextStreak,
    comboMultiplier: nextComboMultiplier,
    isStalling: nextIsStalling,
    pitchState: nextPitchState,
    attitudeTimerSec: nextAttitudeTimerSec,
  };

  return {
    state: nextState,
    altitudeDelta: nextAltitudePct - state.altitudePct,
    events,
  };
}

/**
 * Derive a read-only telemetry snapshot for HUD, Canvas, and Audio consumers.
 */
export function getTelemetry(state) {
  const s = state || createFlightState();
  return {
    status: s.status,
    altitudePct: s.altitudePct,
    altitudeFt: Math.round(
      (s.altitudePct / 100) * FLIGHT_CONSTANTS.MAX_ALTITUDE_FT
    ),
    airspeedKts: s.airspeedKts,
    distanceNm: s.distanceNm,
    questionsAnswered: s.questionsAnswered,
    correctCount: s.correctCount,
    streak: s.streak,
    comboMultiplier: s.comboMultiplier,
    flightTimeSec: s.flightTimeSec,
    isStalling: s.isStalling,
    pitchState: s.pitchState,
    attitudeTimerSec: s.attitudeTimerSec,
  };
}
