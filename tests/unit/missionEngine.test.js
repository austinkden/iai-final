import { describe, expect, it } from 'vitest';
import {
  MISSION_CONSTANTS,
  ROUTE_WAYPOINTS,
  createMissionState,
  isMissionOver,
  formatScheduleLabel,
  formatStatusBar,
  selectManeuver,
  resolveQuestionOutcome,
  continueAfterFeedback,
  recordGuardrailBlock,
  deriveVisualTelemetry,
} from '../../src/engine/missionEngine.js';

describe('missionEngine (Activity 1 Option A: Flight Simulator)', () => {
  it('initializes with Rulebook starting stats and formats status bar accurately', () => {
    const m = createMissionState();
    expect(m.status).toBe('ready');
    expect(m.leg).toBe(0);
    expect(m.totalLegs).toBe(8);
    expect(m.scheduleBehindMin).toBe(10);
    expect(m.fuelPct).toBe(100);
    expect(m.engineHealthPct).toBe(100);
    expect(ROUTE_WAYPOINTS).toHaveLength(9);
    expect(ROUTE_WAYPOINTS[0].code).toBe('PHL');
    expect(ROUTE_WAYPOINTS[8].code).toBe('SFO');

    expect(formatStatusBar(m)).toBe(
      '[Leg: 0/8 | Schedule: 10 min behind | Fuel: 100% | Engine Health: 100%]',
    );
    expect(formatScheduleLabel(0)).toBe('0 min behind (On Time)');
    expect(formatScheduleLabel(-5)).toBe('5 min early');
    expect(formatScheduleLabel(15)).toBe('15 min behind');
  });

  it('applies exact Autopilot Cruise math and advances leg immediately', () => {
    const start = Object.freeze(createMissionState());
    const res = selectManeuver(start, 'autopilot_cruise');
    expect(res.ok).toBe(true);
    expect(res.needsQuestion).toBe(false);
    expect(res.state.status).toBe('ready');
    expect(res.state.leg).toBe(1);
    expect(res.state.scheduleBehindMin).toBe(10);
    expect(res.state.fuelPct).toBe(90);
    expect(res.state.engineHealthPct).toBe(90);
    expect(start.leg).toBe(0); // immutability check
  });

  it('applies exact Jet Stream Boost math on both Correct and Wrong answers', () => {
    // Correct answer: -5 min behind, -12% Fuel, -12% Engine Health
    let m = createMissionState();
    let sel = selectManeuver(m, 'jet_stream_boost');
    expect(sel.ok).toBe(true);
    expect(sel.needsQuestion).toBe(true);
    expect(sel.requiredDifficulty).toBe('medium');
    expect(sel.state.status).toBe('awaiting_answer');
    expect(sel.state.leg).toBe(0); // leg must NOT advance before answering

    let out = resolveQuestionOutcome(sel.state, true, { explanation: 'Tailwind gained.' });
    expect(out.ok).toBe(true);
    expect(out.state.status).toBe('showing_feedback');
    expect(out.state.leg).toBe(1);
    expect(out.state.scheduleBehindMin).toBe(5);
    expect(out.state.fuelPct).toBe(88);
    expect(out.state.engineHealthPct).toBe(88);
    expect(out.state.questionsAnswered).toBe(1);
    expect(out.state.correctCount).toBe(1);

    // Wrong answer: +5 min behind, 0% Fuel burn, -20% Engine Health
    m = continueAfterFeedback(out.state).state;
    expect(m.status).toBe('ready');
    sel = selectManeuver(m, 'jet_stream_boost');
    out = resolveQuestionOutcome(sel.state, false, { explanation: 'Turbulence.' });
    expect(out.state.leg).toBe(2);
    expect(out.state.scheduleBehindMin).toBe(10);
    expect(out.state.fuelPct).toBe(88);
    expect(out.state.engineHealthPct).toBe(68);
    expect(out.state.streak).toBe(0);
    expect(out.state.comboMultiplier).toBe(1.0);
  });

  it('applies exact Emergency Diversion math and caps Fuel/Engine Health at 100%', () => {
    const low = createMissionState({ leg: 3, scheduleBehindMin: 5, fuelPct: 24, engineHealthPct: 18 });
    const sel = selectManeuver(low, 'emergency_diversion');
    expect(sel.requiredDifficulty).toBe('hard');

    // Correct hard answer -> +5 min delay, refuel 100%, repair 100%
    const okOut = resolveQuestionOutcome(sel.state, true);
    expect(okOut.state.leg).toBe(4);
    expect(okOut.state.scheduleBehindMin).toBe(10);
    expect(okOut.state.fuelPct).toBe(100);
    expect(okOut.state.engineHealthPct).toBe(100);

    // Wrong hard answer -> +10 min delay, refuel 100%, repair 100%
    const ready = continueAfterFeedback(okOut.state).state;
    const sel2 = selectManeuver(ready, 'emergency_diversion');
    const badOut = resolveQuestionOutcome(sel2.state, false);
    expect(badOut.state.leg).toBe(5);
    expect(badOut.state.scheduleBehindMin).toBe(20);
    expect(badOut.state.fuelPct).toBe(100);
    expect(badOut.state.engineHealthPct).toBe(100);
  });

  it('triggers Smooth Landing Win on Leg 8 when 0 min behind or earlier', () => {
    let m = createMissionState({ leg: 7, scheduleBehindMin: 0, fuelPct: 30, engineHealthPct: 30 });
    const sel = selectManeuver(m, 'jet_stream_boost');
    const win = resolveQuestionOutcome(sel.state, true).state;
    expect(win.leg).toBe(8);
    expect(win.scheduleBehindMin).toBe(-5);
    expect(win.fuelPct).toBe(18);
    expect(win.engineHealthPct).toBe(18);
    expect(win.status).toBe('smooth_landing');
    expect(isMissionOver(win)).toBe(true);
    expect(formatStatusBar(win)).toBe(
      '[Leg: 8/8 | Schedule: 5 min early | Fuel: 18% | Engine Health: 18%]',
    );
  });

  it('triggers Late Arrival on Leg 8 when > 0 min behind with positive fuel and engine', () => {
    const m = createMissionState({ leg: 7, scheduleBehindMin: 10, fuelPct: 50, engineHealthPct: 50 });
    const res = selectManeuver(m, 'autopilot_cruise');
    expect(res.state.leg).toBe(8);
    expect(res.state.scheduleBehindMin).toBe(10);
    expect(res.state.status).toBe('late_arrival');
    expect(isMissionOver(res.state)).toBe(true);
  });

  it('prioritizes Forced Landing over Smooth Landing if Fuel or Engine hits 0% on Leg 8', () => {
    const m = createMissionState({ leg: 7, scheduleBehindMin: 0, fuelPct: 10, engineHealthPct: 40 });
    const res = selectManeuver(m, 'autopilot_cruise');
    expect(res.state.leg).toBe(8);
    expect(res.state.fuelPct).toBe(0);
    expect(res.state.status).toBe('forced_landing');
    expect(res.state.lossReason).toContain('Fuel');
    expect(isMissionOver(res.state)).toBe(true);

    // Engine hitting 0% mid-flight via wrong Jet Stream Boost clamps to 0 and crashes immediately
    const m2 = createMissionState({ leg: 2, scheduleBehindMin: 5, fuelPct: 60, engineHealthPct: 12 });
    const sel = selectManeuver(m2, 'jet_stream_boost');
    const crash = resolveQuestionOutcome(sel.state, false).state;
    expect(crash.engineHealthPct).toBe(0);
    expect(crash.status).toBe('forced_landing');
  });

  it('locks maneuvers after Game Over and increments guardrailBlocks without touching stats', () => {
    const win = createMissionState({
      status: 'smooth_landing',
      leg: 8,
      scheduleBehindMin: 0,
      fuelPct: 20,
      engineHealthPct: 20,
    });
    const blockedMove = selectManeuver(win, 'autopilot_cruise');
    expect(blockedMove.ok).toBe(false);
    expect(blockedMove.state.leg).toBe(8);

    const active = createMissionState({ leg: 2, scheduleBehindMin: 5, fuelPct: 76, engineHealthPct: 76 });
    const afterBlock = recordGuardrailBlock(active);
    expect(afterBlock.guardrailBlocks).toBe(1);
    expect(afterBlock.leg).toBe(2);
    expect(afterBlock.fuelPct).toBe(76);
    expect(afterBlock.engineHealthPct).toBe(76);
    expect(afterBlock.scheduleBehindMin).toBe(5);

    const telemetry = deriveVisualTelemetry(
      createMissionState({ leg: 3, fuelPct: 25, engineHealthPct: 50 }),
      12,
      'dive',
      1,
    );
    expect(telemetry.isStalling).toBe(true);
    expect(MISSION_CONSTANTS.CRITICAL_THRESHOLD_PCT).toBe(30);
  });
});
