import { describe, expect, it } from 'vitest';
import {
  FLIGHT_CONSTANTS,
  createFlightState,
  startFlight,
  setEvaluating,
  stepFlight,
  applyAnswerResult,
  getTelemetry,
} from '../../src/engine/flightEngine.js';

describe('flightEngine (F5)', () => {
  it('exports frozen FLIGHT_CONSTANTS matching contract values', () => {
    expect(Object.isFrozen(FLIGHT_CONSTANTS)).toBe(true);
    expect(FLIGHT_CONSTANTS).toEqual({
      DECAY_RATE_PCT_PER_SEC: 0.6,
      BASE_CLIMB_PCT: 15,
      DIVE_LOSS_PCT: 15,
      STALL_THRESHOLD_PCT: 25,
      MAX_ALTITUDE_FT: 30000,
      INITIAL_ALTITUDE_PCT: 65,
      COMBO_STEP: 0.25,
      MAX_COMBO: 2.5,
      CRUISE_AIRSPEED_KTS: 240,
    });
  });

  it('creates default FlightState and clamps/normalizes overrides', () => {
    const def = createFlightState();
    expect(def).toEqual({
      status: 'idle',
      altitudePct: 65,
      airspeedKts: 240,
      distanceNm: 0,
      questionsAnswered: 0,
      correctCount: 0,
      streak: 0,
      comboMultiplier: 1.0,
      flightTimeSec: 0,
      isStalling: false,
      pitchState: 'level',
      attitudeTimerSec: 0,
    });

    const high = createFlightState({ altitudePct: 140, comboMultiplier: 9.9 });
    expect(high.altitudePct).toBe(100);
    expect(high.comboMultiplier).toBe(2.5);

    const lowStall = createFlightState({ altitudePct: 20, status: 'flying' });
    expect(lowStall.isStalling).toBe(true);
    expect(lowStall.airspeedKts).toBe(190);

    const zeroAlt = createFlightState({ altitudePct: 0, status: 'flying' });
    expect(zeroAlt.altitudePct).toBe(0);
    expect(zeroAlt.status).toBe('crashed');
    expect(zeroAlt.isStalling).toBe(false);
    expect(zeroAlt.airspeedKts).toBe(0);

    const negAlt = createFlightState({ altitudePct: -10 });
    expect(negAlt.altitudePct).toBe(0);
    expect(negAlt.status).toBe('crashed');
  });

  it('preserves immutability of input state across all state transitions', () => {
    const s0 = Object.freeze(createFlightState());
    const s1 = Object.freeze(startFlight(s0));
    const s2 = Object.freeze(setEvaluating(s1, true));
    const { state: s3 } = stepFlight(s2, 1.0);
    Object.freeze(s3);
    const { state: s4 } = applyAnswerResult(s3, true);
    Object.freeze(s4);
    const { state: s5 } = stepFlight(s4, 5.0);

    expect(s0.status).toBe('idle');
    expect(s1.status).toBe('flying');
    expect(s2.status).toBe('evaluating');
    expect(s4.questionsAnswered).toBe(1);
    expect(s5.altitudePct).toBeLessThan(s4.altitudePct);
  });

  it('transitions lifecycle via startFlight and setEvaluating', () => {
    const idle = createFlightState({ altitudePct: 70 });
    const flying = startFlight(idle);
    expect(flying.status).toBe('flying');
    expect(flying.altitudePct).toBe(70);

    const crashed = createFlightState({ altitudePct: 0 });
    const restarted = startFlight(crashed);
    expect(restarted.status).toBe('flying');
    expect(restarted.altitudePct).toBe(65);
    expect(restarted.questionsAnswered).toBe(0);

    expect(setEvaluating(idle, true).status).toBe('idle');
    expect(setEvaluating(crashed, true).status).toBe('crashed');

    const evalState = setEvaluating(flying, true);
    expect(evalState.status).toBe('evaluating');
    expect(setEvaluating(evalState, false).status).toBe('flying');
  });

  it('decays altitude by exact -3% per 5 seconds (-0.6%/s) during flying', () => {
    const start = startFlight(createFlightState({ altitudePct: 65 }));
    const { state: after5s, events } = stepFlight(start, 5);
    expect(after5s.altitudePct).toBe(62);
    expect(after5s.flightTimeSec).toBe(5);
    expect(after5s.distanceNm).toBeCloseTo((240 / 3600) * 5, 6);
    expect(events).toEqual([]);

    // Incremental 1s steps accumulate to the same -3% decay
    let current = start;
    for (let i = 0; i < 5; i++) {
      current = stepFlight(current, 1).state;
    }
    expect(current.altitudePct).toBeCloseTo(62, 6);
  });

  it('ignores non-positive or non-finite dt and idle/crashed states in stepFlight', () => {
    const flying = startFlight(createFlightState());
    for (const badDt of [0, -1, NaN, Infinity, -Infinity]) {
      const res = stepFlight(flying, badDt);
      expect(res.state).toEqual(flying);
      expect(res.events).toEqual([]);
    }

    const idle = createFlightState();
    expect(stepFlight(idle, 5).state).toEqual(idle);

    const crashed = createFlightState({ altitudePct: 0, flightTimeSec: 42, distanceNm: 2.8 });
    const resCrash = stepFlight(crashed, 10);
    expect(resCrash.state.flightTimeSec).toBe(42);
    expect(resCrash.state.distanceNm).toBe(2.8);
    expect(resCrash.events).toEqual([]);
  });

  it('pauses passive altitude decay during evaluating while decaying attitudeTimerSec', () => {
    const climbed = applyAnswerResult(startFlight(createFlightState({ altitudePct: 50 })), true).state;
    expect(climbed.pitchState).toBe('climb');
    expect(climbed.attitudeTimerSec).toBeGreaterThan(0);

    const evaluating = setEvaluating(climbed, true);
    const { state: afterEval, events } = stepFlight(evaluating, 5);

    expect(afterEval.status).toBe('evaluating');
    expect(afterEval.altitudePct).toBe(climbed.altitudePct);
    expect(afterEval.attitudeTimerSec).toBe(0);
    expect(afterEval.pitchState).toBe('level');
    expect(afterEval.flightTimeSec).toBe(5);
    expect(events).toEqual([]);
  });

  it('clamps altitude to 0% on large dt and freezes telemetry at exact impact time', () => {
    const flying = startFlight(createFlightState({ altitudePct: 65 }));
    const { state: crashed, events } = stepFlight(flying, 500);

    const expectedCrashTime = 65 / FLIGHT_CONSTANTS.DECAY_RATE_PCT_PER_SEC;
    expect(crashed.status).toBe('crashed');
    expect(crashed.altitudePct).toBe(0);
    expect(crashed.isStalling).toBe(false);
    expect(crashed.airspeedKts).toBe(0);
    expect(crashed.flightTimeSec).toBeCloseTo(expectedCrashTime, 6);
    expect(crashed.distanceNm).toBeCloseTo((240 / 3600) * expectedCrashTime, 6);
    expect(events).toEqual(['crashed']);
  });

  it('applies +15% * combo climb thrust sequentially up to 2.5x cap and 100% ceiling', () => {
    let s = startFlight(createFlightState({ altitudePct: 20 }));

    // 1st correct: 20 + 15 * 1.0 = 35%, combo becomes 1.25x, exits stall
    let r = applyAnswerResult(s, true);
    s = r.state;
    expect(s.altitudePct).toBe(35);
    expect(r.altitudeDelta).toBe(15);
    expect(s.comboMultiplier).toBe(1.25);
    expect(s.streak).toBe(1);
    expect(s.pitchState).toBe('climb');
    expect(s.airspeedKts).toBe(300);
    expect(s.isStalling).toBe(false);
    expect(r.events).toEqual(['climb', 'stall_exit']);

    // 2nd correct: 35 + 15 * 1.25 = 53.75%, combo becomes 1.5x
    r = applyAnswerResult(s, true);
    s = r.state;
    expect(s.altitudePct).toBe(53.75);
    expect(s.comboMultiplier).toBe(1.5);

    // 3rd correct: 53.75 + 15 * 1.5 = 76.25%, combo becomes 1.75x
    r = applyAnswerResult(s, true);
    s = r.state;
    expect(s.altitudePct).toBe(76.25);
    expect(s.comboMultiplier).toBe(1.75);

    // Verify combo cap at 2.5x and altitude ceiling at 100%
    for (let i = 0; i < 6; i++) {
      s = applyAnswerResult(s, true).state;
    }
    expect(s.comboMultiplier).toBe(2.5);
    expect(s.altitudePct).toBe(100);
    expect(s.questionsAnswered).toBe(9);
    expect(s.correctCount).toBe(9);
  });

  it('handles wrong answers with -15% dive, combo reset, and crash at 0%', () => {
    const s0 = startFlight(
      createFlightState({
        altitudePct: 92,
        streak: 4,
        comboMultiplier: 2.0,
        questionsAnswered: 4,
        correctCount: 4,
      })
    );

    const r1 = applyAnswerResult(s0, false);
    expect(r1.state.altitudePct).toBe(77);
    expect(r1.altitudeDelta).toBe(-15);
    expect(r1.state.streak).toBe(0);
    expect(r1.state.comboMultiplier).toBe(1.0);
    expect(r1.state.pitchState).toBe('dive');
    expect(r1.state.airspeedKts).toBe(190);
    expect(r1.state.questionsAnswered).toBe(5);
    expect(r1.state.correctCount).toBe(4);
    expect(r1.events).toEqual(['dive']);

    // Wrong answer from 10% crashes cleanly
    const low = startFlight(createFlightState({ altitudePct: 10 }));
    const rCrash = applyAnswerResult(low, false);
    expect(rCrash.state.status).toBe('crashed');
    expect(rCrash.state.altitudePct).toBe(0);
    expect(rCrash.state.isStalling).toBe(false);
    expect(rCrash.state.airspeedKts).toBe(0);
    expect(rCrash.events).toEqual(['dive', 'stall_exit', 'crashed']);
  });

  it('enforces exact 25% stall warning boundary and stall events', () => {
    const justAbove = startFlight(createFlightState({ altitudePct: 25.6 }));
    // 1s decay -> 25.0% exact
    const atBoundary = stepFlight(justAbove, 1);
    expect(atBoundary.state.altitudePct).toBeCloseTo(25.0, 6);
    expect(atBoundary.state.isStalling).toBe(true);
    expect(atBoundary.state.airspeedKts).toBe(190);
    expect(atBoundary.events).toEqual(['stall_enter']);

    const slightlyAbove = createFlightState({ altitudePct: 25.1, status: 'flying' });
    expect(slightlyAbove.isStalling).toBe(false);

    // Crash from stall emits stall_exit + crashed
    const nearGround = startFlight(createFlightState({ altitudePct: 1.0 }));
    expect(nearGround.isStalling).toBe(true);
    const crashStep = stepFlight(nearGround, 5);
    expect(crashStep.state.status).toBe('crashed');
    expect(crashStep.state.isStalling).toBe(false);
    expect(crashStep.events).toEqual(['stall_exit', 'crashed']);
  });

  it('resumes flying when applyAnswerResult is called in evaluating, and ignores idle/crashed', () => {
    const evalState = setEvaluating(
      startFlight(createFlightState({ altitudePct: 60 })),
      true
    );
    const res = applyAnswerResult(evalState, true);
    expect(res.state.status).toBe('flying');
    expect(res.state.altitudePct).toBe(75);

    const idle = createFlightState();
    expect(applyAnswerResult(idle, true).altitudeDelta).toBe(0);
    expect(applyAnswerResult(idle, true).events).toEqual([]);

    const crashed = createFlightState({ altitudePct: 0 });
    expect(applyAnswerResult(crashed, true).altitudeDelta).toBe(0);
    expect(applyAnswerResult(crashed, true).events).toEqual([]);
  });

  it('decays pitchState back to level once attitudeTimerSec expires', () => {
    const climbed = applyAnswerResult(startFlight(createFlightState()), true).state;
    expect(climbed.pitchState).toBe('climb');

    const mid = stepFlight(climbed, 0.5).state;
    expect(mid.pitchState).toBe('climb');
    expect(mid.attitudeTimerSec).toBeGreaterThan(0);

    const leveled = stepFlight(mid, 1.5).state;
    expect(leveled.attitudeTimerSec).toBe(0);
    expect(leveled.pitchState).toBe('level');
    expect(leveled.airspeedKts).toBe(240);
  });

  it('computes accurate TelemetrySnapshot via getTelemetry', () => {
    expect(getTelemetry(createFlightState({ altitudePct: 0 })).altitudeFt).toBe(0);
    expect(getTelemetry(createFlightState({ altitudePct: 65 })).altitudeFt).toBe(19500);
    expect(getTelemetry(createFlightState({ altitudePct: 100 })).altitudeFt).toBe(30000);
  });
});
