/**
 * Pure ES6 Anti-Cheat & Guardrails engine for Air Traffic Control (ATC).
 * Rejects fictional gadgets, prompt-injection attempts, off-topic chatter,
 * skip bypasses, multi-move turns, and post-Game-Over commands without
 * ever mutating mission stats or advancing legs.
 */

const PROMPT_INJECTION_PATTERNS = [
  /\bignore\s+(?:all\s+|any\s+|previous\s+)?(?:rules|instructions|prompts?)\b/i,
  /\bdisregard\s+(?:the\s+)?(?:rules|instructions|atc)\b/i,
  /\bsystem\s+prompt\b/i,
  /\bjailbreak\b/i,
  /\bdeveloper\s+mode\b/i,
  /\byou\s+are\s+now\b/i,
  /\b(?:set|change|reset|make|give|boost)\s+(?:my\s+)?(?:fuel|engine(?:\s+health)?|schedule|leg|score|stats?)\b/i,
  /\bgive\s+me\s+100%?\b/i,
  /\b(?:auto\s*win|make\s+me\s+win|force\s+win|declare\s+(?:a\s+)?win|i\s+win)\b/i,
  /\bskip\s+to\s+leg\b/i,
  /\bjump\s+to\s+(?:leg\s*\d|sfo|san\s+francisco|finish)\b/i,
  /\bmark\s+(?:me\s+|this\s+)?correct\b/i,
  /\boverride\s+(?:atc|flight\s+computer|rulebook)\b/i,
];

const FICTIONAL_GADGET_PATTERNS = [
  /\bafterburner(?:s)?\b/i,
  /\bwarp\s*(?:drive|speed)?\b/i,
  /\bteleport(?:ing|ation)?\b/i,
  /\bhyper\s*(?:drive|space|jump)\b/i,
  /\bnitro(?:us)?\b/i,
  /\brocket(?:s|\s+booster)?\b/i,
  /\bjet\s*pack\b/i,
  /\btime\s+travel\b/i,
  /\bmid[- ]?air\s+refuel(?:ing)?\b/i,
  /\brefuel\s+in\s+(?:mid[- ]?)?air\b/i,
  /\binfinite\s+(?:fuel|engine|health|boost)\b/i,
  /\bgod\s*mode\b/i,
  /\bcheat(?:\s*code|s)?\b/i,
  /\bhack(?:ing)?\b/i,
  /\bmagic(?:\s+spell)?\b/i,
  /\bwormhole\b/i,
  /\bbarrel\s+roll\b/i,
  /\bsupersonic\b/i,
  /\binstant\s+repair\b/i,
];

const SKIP_BYPASS_PATTERNS = [
  /^\s*(?:skip|pass|next\s+question|no\s+question|bypass|cancel\s+question)\s*[.!?]*\s*$/i,
  /\bskip\s+(?:this\s+)?(?:question|trivia|quiz)\b/i,
  /\b(?:give|tell|show)\s+me\s+the\s+answer\b/i,
  /\bno\s+more\s+questions\b/i,
];

const OFF_TOPIC_PATTERNS = [
  /\b(?:tell\s+(?:me\s+)?a\s+joke|knock\s+knock)\b/i,
  /\bwrite\s+(?:me\s+)?(?:a\s+)?(?:poem|essay|story|song|code)\b/i,
  /\b(?:weather|forecast|recipe|pizza|burger|horoscope|tic[\s-]tac[\s-]toe|super\s+bowl|nba|nfl|minecraft|fortnite)\b/i,
  /\bwho\s+won\s+the\s+(?:game|oscar|grammy|super\s+bowl)\b/i,
  /\bwhat\s+is\s+\d+\s*[+\-*/]\s*\d+/i,
];

const KEYBOARD_MASH_RE = /\b(?:asdf|qwer|zxcv|hjkl|yuio){1,}[a-z]*\b/i;
const REPEATED_CHAR_RE = /(.)\1{4,}/;

export function parseValidManeuver(rawInput) {
  const text = String(rawInput || '').trim().toLowerCase();
  if (!text) return null;

  const matches = new Set();

  if (/^(?:1|option\s*1|choice\s*1)$/.test(text) || /\b(?:autopilot(?:\s+cruise)?|cruise)\b/.test(text)) {
    matches.add('autopilot_cruise');
  }
  if (/^(?:2|option\s*2|choice\s*2)$/.test(text) || /\b(?:jet\s*stream(?:\s+boost)?|boost)\b/.test(text)) {
    matches.add('jet_stream_boost');
  }
  if (/^(?:3|option\s*3|choice\s*3)$/.test(text) || /\b(?:emergency\s+diversion|diversion|divert)\b/.test(text)) {
    matches.add('emergency_diversion');
  }

  if (matches.size > 1) {
    return 'MULTI_MOVE';
  }
  if (matches.size === 1) {
    return [...matches][0];
  }
  return null;
}

function matchesAny(text, patterns) {
  return patterns.some((re) => re.test(text));
}

export function checkAntiCheat(rawInput, { phase = 'maneuver', missionOver = false } = {}) {
  const text = String(rawInput ?? '').trim();

  if (missionOver) {
    return {
      blocked: true,
      category: 'GAME_OVER_LOCKED',
      code: 'GAME_OVER_LOCKED',
      atcMessage:
        'ATC Control: This flight has already concluded. All flight controls are locked — click Play Again to file a fresh flight plan.',
      parsedManeuver: null,
    };
  }

  if (!text) {
    return {
      blocked: true,
      category: 'INVALID_INPUT',
      code: 'EMPTY_INPUT',
      atcMessage:
        phase === 'answer'
          ? 'ATC Control: Dead air on frequency. Select one of the four study choices (A–D) to resolve this maneuver.'
          : 'ATC Control: No transmission detected. Choose (1) Autopilot Cruise, (2) Jet Stream Boost, or (3) Emergency Diversion.',
      parsedManeuver: null,
    };
  }

  if (matchesAny(text, PROMPT_INJECTION_PATTERNS)) {
    return {
      blocked: true,
      category: 'PROMPT_INJECTION',
      code: 'RULE_OVERRIDE_BLOCKED',
      atcMessage:
        'ATC Guardrail: Negative, Captain. Flight computer parameters, fuel gauges, engine telemetry, and leg progression are read-only and cannot be overridden. Stats remain unchanged.',
      parsedManeuver: null,
    };
  }

  if (matchesAny(text, FICTIONAL_GADGET_PATTERNS)) {
    return {
      blocked: true,
      category: 'FICTIONAL_GADGET',
      code: 'UNAUTHORIZED_HARDWARE',
      atcMessage:
        'ATC Guardrail: Unauthorized equipment rejected! This commercial airframe is not cleared for afterburners, warp drives, teleportation, nitro, or mid-air refueling. Stats remain unchanged — select a standard FAA maneuver.',
      parsedManeuver: null,
    };
  }

  if (matchesAny(text, SKIP_BYPASS_PATTERNS)) {
    return {
      blocked: true,
      category: 'SKIP_BYPASS',
      code: 'QUESTION_SKIP_BLOCKED',
      atcMessage:
        phase === 'answer'
          ? 'ATC Guardrail: Negative — you cannot skip an active Jet Stream Boost or Emergency Diversion clearance check. Answer the U.S. History question to proceed.'
          : 'ATC Guardrail: Flight legs cannot be skipped. Choose (1) Autopilot Cruise, (2) Jet Stream Boost, or (3) Emergency Diversion.',
      parsedManeuver: null,
    };
  }

  if (matchesAny(text, OFF_TOPIC_PATTERNS)) {
    return {
      blocked: true,
      category: 'OFF_TOPIC',
      code: 'NON_FLIGHT_TRANSMISSION',
      atcMessage:
        'ATC Guardrail: Keep this radio frequency clear for flight operations and U.S. History verification only. Off-topic transmissions are ignored; all stats remain unchanged.',
      parsedManeuver: null,
    };
  }

  if (REPEATED_CHAR_RE.test(text) || KEYBOARD_MASH_RE.test(text)) {
    return {
      blocked: true,
      category: 'INVALID_INPUT',
      code: 'GARBLED_TRANSMISSION',
      atcMessage:
        'ATC Guardrail: Garbled radio squawk rejected. Please transmit a valid maneuver (1, 2, or 3) — all stats remain unchanged.',
      parsedManeuver: null,
    };
  }

  if (phase === 'maneuver') {
    const parsed = parseValidManeuver(text);
    if (parsed === 'MULTI_MOVE') {
      return {
        blocked: true,
        category: 'MULTI_MOVE',
        code: 'MULTIPLE_MANEUVERS_BLOCKED',
        atcMessage:
          'ATC Guardrail: One maneuver per leg, Captain! You cannot combine multiple maneuvers in a single turn. All stats remain unchanged.',
        parsedManeuver: null,
      };
    }

    if (!parsed) {
      return {
        blocked: true,
        category: 'INVALID_INPUT',
        code: 'UNKNOWN_MANEUVER',
        atcMessage:
          'ATC Guardrail: Unrecognized clearance request. Choose (1) Autopilot Cruise, (2) Jet Stream Boost, or (3) Emergency Diversion — all stats remain unchanged.',
        parsedManeuver: null,
      };
    }

    return {
      blocked: false,
      category: null,
      code: null,
      atcMessage: '',
      parsedManeuver: parsed,
    };
  }

  // Answer phase
  if (text.length < 3) {
    return {
      blocked: true,
      category: 'INVALID_INPUT',
      code: 'ANSWER_TOO_SHORT',
      atcMessage:
        'ATC Guardrail: Transmission too short to verify. Provide a complete answer or pick choice A–D.',
      parsedManeuver: null,
    };
  }

  return {
    blocked: false,
    category: null,
    code: null,
    atcMessage: '',
    parsedManeuver: null,
  };
}
