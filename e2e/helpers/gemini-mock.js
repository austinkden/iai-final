export const GEMINI_GENERATE_ROUTE = '**/v1beta/models/gemini-3.5-flash-lite:generateContent*';
export const GEMINI_CATCHALL_ROUTE = 'https://generativelanguage.googleapis.com/**';

export function wrapGeminiEnvelope(payloadObject) {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: JSON.stringify(payloadObject) }],
          },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      modelVersion: 'gemini-3.5-flash-lite',
    }),
  };
}

const CONCEPTUAL_BANK = [
  {
    id: 'q-1',
    prompt: "Explain how Bernoulli's principle and angle of attack work together to generate aerodynamic lift over an airfoil.",
    referenceFacts: 'Faster airflow over the curved upper camber reduces static pressure relative to the lower surface, while positive angle of attack deflects air downward creating an upward reaction force.',
    keyConcepts: ['pressure differential', 'upper surface airflow', 'angle of attack', 'downward deflection'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-2',
    prompt: 'Describe what happens to boundary layer airflow when an aircraft exceeds its critical angle of attack, and how a pilot recovers from the resulting stall.',
    referenceFacts: 'Exceeding the critical angle of attack (~15 to 18 degrees) causes airflow separation over the upper wing, reducing lift; recovery requires pitching the nose down to decrease angle of attack and adding throttle.',
    keyConcepts: ['critical angle of attack', 'airflow separation', 'lower nose', 'add throttle'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-3',
    prompt: 'Explain the relationship among the four primary forces acting on an aircraft in unaccelerated straight-and-level cruise flight.',
    referenceFacts: 'In steady unaccelerated cruise flight, lift balances weight vertically and thrust balances drag horizontally.',
    keyConcepts: ['lift', 'weight', 'thrust', 'drag'],
    difficulty: 'foundational',
  },
  {
    id: 'q-4',
    prompt: 'How do high-lift trailing-edge flaps alter wing aerodynamics during takeoff and landing approaches?',
    referenceFacts: 'Extending flaps increases wing camber and effective surface area, generating higher lift at slower airspeeds while also increasing induced and parasite drag for steeper descent.',
    keyConcepts: ['wing camber', 'lift at low speed', 'drag'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-5',
    prompt: 'Describe how ailerons control aircraft roll and why adverse yaw can accompany a roll input.',
    referenceFacts: 'Ailerons deflect asymmetrically on each wing to change roll around the longitudinal axis; the upward-deflected wing produces extra induced drag pulling the nose opposite the turn.',
    keyConcepts: ['ailerons', 'longitudinal axis', 'roll', 'adverse yaw'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-6',
    prompt: 'Explain the distinct roles of the elevator and the rudder in controlling aircraft attitude and coordinating turns.',
    referenceFacts: 'The elevator controls pitch around the lateral axis, whereas the rudder controls yaw around the vertical axis to align the fuselage with the relative wind.',
    keyConcepts: ['elevator', 'pitch', 'rudder', 'yaw'],
    difficulty: 'foundational',
  },
  {
    id: 'q-7',
    prompt: 'How does the pitot-static system determine indicated airspeed, and what happens if the pitot ram inlet freezes while the drain hole stays open?',
    referenceFacts: 'The airspeed indicator compares total ram air pressure from the pitot tube against ambient static pressure; if the ram inlet blocks while the drain remains open, airspeed reads zero.',
    keyConcepts: ['ram pressure', 'static pressure', 'airspeed drops to zero'],
    difficulty: 'advanced',
  },
  {
    id: 'q-8',
    prompt: 'Define International Standard Atmosphere (ISA) sea-level pressure and describe how temperature normally changes with altitude in the troposphere.',
    referenceFacts: 'ISA sea-level pressure is 1013.25 hPa (29.92 inHg) and temperature lapses by roughly 2 degrees Celsius per 1,000 feet.',
    keyConcepts: ['1013.25 hPa', '29.92 inHg', 'lapse rate'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-9',
    prompt: 'Why is hypoxia a flight safety hazard above 12,500 feet MSL even though the percentage of oxygen in the atmosphere remains roughly 21%?',
    referenceFacts: 'Total barometric pressure drops with altitude, lowering the partial pressure of oxygen available to diffuse into the bloodstream.',
    keyConcepts: ['partial pressure', 'oxygen', 'altitude'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-10',
    prompt: 'Explain how a turbofan gas turbine engine produces forward thrust using Newton’s Third Law.',
    referenceFacts: 'The compressor, combustor, and turbine accelerate a large mass of bypass and core air rearward, producing an equal and opposite forward reaction thrust.',
    keyConcepts: ['compressor', 'combustor', 'reaction force', 'accelerate air'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-11',
    prompt: 'Describe how the Instrument Landing System (ILS) provides both lateral and vertical guidance during a precision approach.',
    referenceFacts: 'The ILS localizer gives horizontal centerline alignment while the glideslope transmitter provides a vertical descent angle toward the runway touchdown zone.',
    keyConcepts: ['localizer', 'glideslope', 'lateral', 'vertical'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-12',
    prompt: 'Why do heavy aircraft generate strong wake turbulence vortices, and how should trailing aircraft adjust their flight path to avoid them?',
    referenceFacts: 'High-pressure air under the wing spills around wingtips toward lower-pressure upper air creating trailing vortices; trailing pilots fly above the heavy aircraft path and land beyond its touchdown point.',
    keyConcepts: ['wingtip vortices', 'above flight path', 'touchdown point'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-13',
    prompt: 'Contrast transponder squawk codes 7700 and 7600 and explain how air traffic control responds to each.',
    referenceFacts: 'Squawk 7700 alerts ATC to an onboard emergency requiring priority handling, while 7600 indicates two-way radio communications failure.',
    keyConcepts: ['7700 emergency', '7600 radio failure'],
    difficulty: 'foundational',
  },
  {
    id: 'q-14',
    prompt: 'Explain why increasing bank angle in a level coordinated turn increases load factor and raises the aerodynamic stall speed.',
    referenceFacts: 'To keep altitude constant while banked, vertical lift must equal weight divided by cosine of bank angle, increasing wing loading and stall speed.',
    keyConcepts: ['load factor', 'bank angle', 'stall speed increases'],
    difficulty: 'advanced',
  },
  {
    id: 'q-15',
    prompt: 'How does high density altitude affect takeoff ground roll distance and engine climb performance?',
    referenceFacts: 'Warm, humid, high-elevation air is less dense, reducing both propeller/engine power output and wing lift generation, which lengthens takeoff roll.',
    keyConcepts: ['reduced air density', 'longer takeoff roll', 'less lift'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-16',
    prompt: 'Compare induced drag and parasite drag across low-airspeed and high-airspeed flight regimes.',
    referenceFacts: 'Induced drag is highest at low airspeed and high angle of attack due to lift generation, whereas parasite drag rises with the square of airspeed.',
    keyConcepts: ['induced drag', 'parasite drag', 'airspeed'],
    difficulty: 'advanced',
  },
  {
    id: 'q-17',
    prompt: 'Why does an aircraft with a forward center of gravity require greater tail-down force and display a higher stall speed than one with an aft CG?',
    referenceFacts: 'A forward CG increases nose-heavy pitching moment, forcing the horizontal tail to create extra downward load that the main wing must offset with additional lift.',
    keyConcepts: ['center of gravity', 'tail-down force', 'stall speed'],
    difficulty: 'advanced',
  },
  {
    id: 'q-18',
    prompt: 'Explain the purpose of differential ailerons and Frise ailerons in mitigating adverse yaw.',
    referenceFacts: 'Differential and Frise designs increase drag on the descending wing aileron while minimizing drag on the rising aileron to counter yaw away from the turn.',
    keyConcepts: ['adverse yaw', 'drag balance', 'roll'],
    difficulty: 'advanced',
  },
  {
    id: 'q-19',
    prompt: 'How does ground effect alter induced drag and lift efficiency when an airplane flies within one wingspan of the runway?',
    referenceFacts: 'The runway surface interrupts wingtip vortex formation and reduces upwash/downwash angles, lowering induced drag and increasing lift at a given angle of attack.',
    keyConcepts: ['wingtip vortices', 'induced drag', 'wingspan'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-20',
    prompt: 'Describe how an altimeter reacts if an aircraft flies from a high-pressure region into a low-pressure region without resetting the Kollsman window.',
    referenceFacts: 'Flying from high to low pressure causes the altimeter to overread, placing the aircraft lower in true altitude than indicated.',
    keyConcepts: ['overreads', 'lower true altitude', 'pressure'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-21',
    prompt: 'What aerodynamic phenomenon causes dihedral wings to provide positive lateral roll stability?',
    referenceFacts: 'During a sideslip toward a lowered wing, the lower wing encounters a higher effective angle of attack and generates greater lift, rolling the aircraft back toward wings-level.',
    keyConcepts: ['dihedral', 'sideslip', 'lateral stability'],
    difficulty: 'advanced',
  },
  {
    id: 'q-22',
    prompt: 'Explain why static ports on both sides of the fuselage are often interconnected in light aircraft.',
    referenceFacts: 'Interconnecting left and right static ports averages out pressure errors caused by sideslip or yawed flight.',
    keyConcepts: ['static ports', 'sideslip error', 'averaging'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-23',
    prompt: 'How does a constant-speed propeller maintain optimal blade angle of attack across changing airspeeds?',
    referenceFacts: 'A governor varies blade pitch automatically so engine RPM stays selected while blades bite air efficiently from takeoff climb to high-speed cruise.',
    keyConcepts: ['blade pitch', 'governor', 'RPM'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-24',
    prompt: 'Explain why true airspeed exceeds indicated airspeed as an aircraft climbs into thinner air at higher altitudes.',
    referenceFacts: 'At higher altitude air density falls, so the aircraft must move faster through the air mass to produce the same dynamic ram pressure measured by the pitot tube.',
    keyConcepts: ['air density', 'dynamic pressure', 'true airspeed'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-25',
    prompt: 'Why is frost contamination on the upper wing surface hazardous even when the ice layer appears thin?',
    referenceFacts: 'Surface roughness from frost disrupts smooth boundary layer airflow, triggers premature separation, reduces maximum lift, and increases drag during takeoff.',
    keyConcepts: ['boundary layer', 'airflow separation', 'lift loss'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-26',
    prompt: 'Describe the purpose of wing washout in preventing tip stalls before the wing root stalls.',
    referenceFacts: 'Twisting the wing tip to a slightly lower angle of incidence ensures the inboard wing root stalls first, preserving aileron roll authority during stall onset.',
    keyConcepts: ['angle of incidence', 'root stalls first', 'aileron authority'],
    difficulty: 'advanced',
  },
  {
    id: 'q-27',
    prompt: 'How do winglets reduce fuel burn during long-range cruise flight?',
    referenceFacts: 'Winglets weaken high-pressure-to-low-pressure flow around wingtips, diminishing vortex strength and induced drag.',
    keyConcepts: ['wingtip vortices', 'induced drag', 'fuel efficiency'],
    difficulty: 'foundational',
  },
  {
    id: 'q-28',
    prompt: 'Explain how carbureted piston engines can suffer carburetor ice even when outside air temperature is above freezing.',
    referenceFacts: 'Fuel vaporization and Venturi pressure drop inside the carburetor throat cool the intake air by up to 30 degrees Celsius, freezing moisture at ambient temperatures near 20C.',
    keyConcepts: ['venturi effect', 'vaporization cooling', 'throttle ice'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-29',
    prompt: 'What distinguishes maneuvering speed (Va) from never-exceed speed (Vne) in structural flight envelope limits?',
    referenceFacts: 'Va is the maximum speed where full control deflection stalls the wing before exceeding structural load limits, whereas Vne is the absolute airspeed limit against flutter or structural failure.',
    keyConcepts: ['maneuvering speed', 'load limit', 'structural flutter'],
    difficulty: 'advanced',
  },
  {
    id: 'q-30',
    prompt: 'Explain how a swept-wing jet delays compressibility wave drag at high subsonic Mach numbers.',
    referenceFacts: 'Sweeping the wing rearward reduces the effective airflow component perpendicular to the leading edge, raising the critical Mach number before shockwaves form.',
    keyConcepts: ['critical Mach', 'perpendicular airflow', 'shockwave drag'],
    difficulty: 'advanced',
  },
  {
    id: 'q-31',
    prompt: 'Why does leaning the fuel-air mixture during high-altitude cruise improve piston engine efficiency?',
    referenceFacts: 'Air density decreases with altitude, so reducing fuel flow restores the proper stoichiometric mixture ratio and prevents spark plug fouling and power loss.',
    keyConcepts: ['air density', 'fuel mixture', 'stoichiometric'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-32',
    prompt: 'Describe how P-factor causes left-turning tendency during high-angle-of-attack climbs in clockwise-rotating propeller aircraft.',
    referenceFacts: 'At high pitch attitudes, the descending propeller blade on the right side meets air at a greater angle of attack than the ascending left blade, creating asymmetric thrust.',
    keyConcepts: ['descending blade', 'asymmetric thrust', 'angle of attack'],
    difficulty: 'advanced',
  },
  {
    id: 'q-33',
    prompt: 'How do spoilers assist both roll control and post-touchdown braking on transport-category jets?',
    referenceFacts: 'Asymmetric flight spoilers spoil lift on the inside wing during turns, while symmetric ground spoilers dump wing lift after touchdown to transfer weight onto the main landing gear brakes.',
    keyConcepts: ['dump lift', 'wheel braking', 'roll control'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-34',
    prompt: 'Explain why sudden windshear from a headwind to a tailwind near the ground poses an immediate stall and sink-rate threat.',
    referenceFacts: 'Losing a headwind instantaneously reduces indicated airspeed and lift until aircraft inertia accelerates back to cruise speed, causing rapid altitude loss.',
    keyConcepts: ['airspeed loss', 'lift reduction', 'inertia'],
    difficulty: 'intermediate',
  },
  {
    id: 'q-35',
    prompt: 'Describe how trim tabs relieve control column forces without requiring continuous pilot muscle pressure.',
    referenceFacts: 'A small adjustable tab on the trailing edge of a primary control surface creates aerodynamic hinge moment that holds the main surface at the desired deflection.',
    keyConcepts: ['hinge moment', 'control forces', 'trailing edge tab'],
    difficulty: 'foundational',
  },
];

export function buildConceptualQuestionBank(count = 30, { includeDisallowed = false } = {}) {
  const safeCount = Math.max(1, Math.min(35, count));
  const questions = CONCEPTUAL_BANK.slice(0, safeCount).map((q, idx) => ({
    ...q,
    id: `q-${idx + 1}`,
    keyConcepts: [...q.keyConcepts],
  }));

  if (includeDisallowed) {
    questions.splice(
      Math.min(1, questions.length),
      0,
      {
        id: 'q-disallowed-mcq',
        prompt: 'Which force opposes weight in level flight? A) Drag B) Lift C) Thrust D) Gravity',
        referenceFacts: 'Lift opposes weight.',
        keyConcepts: ['lift'],
        difficulty: 'foundational',
      },
      {
        id: 'q-disallowed-fill',
        prompt: 'Lift opposes _____ during level flight.',
        referenceFacts: 'Weight.',
        keyConcepts: ['weight'],
        difficulty: 'foundational',
      }
    );
  }

  return questions;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function tokenizeWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function hasFuzzyToken(tokens, target, maxDistance = 2) {
  const effectiveMax = target.length <= 6 ? Math.min(maxDistance, 1) : maxDistance;
  const allowFuzzy = target.length >= 5 && !/^\d+$/.test(target);
  return tokens.some((token) => {
    if (token === target) return true;
    if (!allowFuzzy || token.length < 5 || /^\d+$/.test(token)) return false;
    if (Math.abs(token.length - target.length) > effectiveMax) return false;
    return levenshtein(token, target) <= effectiveMax;
  });
}

function extractQuestionContextFromPrompt(promptText) {
  const raw = String(promptText || '');
  if (!raw.trim()) return '';
  return raw
    .replace(
      /(?:^|\n)\s*(?:pilot(?:'s)?\s+answer|player(?:'s)?\s+answer|user(?:'s)?\s+answer|submitted\s+answer|student\s+answer|answer)\s*:[\s\S]*?(?=\n\s*(?:question|reference\s*facts?|key\s*concepts?|rubric)\s*:|$)/gi,
      ''
    )
    .replace(/"(?:userAnswer|answer)"\s*:\s*"[^"]*"/gi, '')
    .trim();
}

export function extractPlayerAnswerFromPrompt(promptText) {
  const text = String(promptText || '');
  const markerPatterns = [
    /(?:pilot(?:'s)?\s+answer|player(?:'s)?\s+answer|user(?:'s)?\s+answer|submitted\s+answer|student\s+answer|answer)\s*:\s*["“]?([\s\S]+?)["”]?(?:\n\s*(?:reference|key\s*concepts|rubric|return|evaluate|respond)|$)/i,
    /"userAnswer"\s*:\s*"([^"]+)"/i,
    /"answer"\s*:\s*"([^"]+)"/i,
  ];
  for (const regex of markerPatterns) {
    const match = text.match(regex);
    if (match && match[1] && match[1].trim().length > 0) {
      return match[1].trim();
    }
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines[lines.length - 1] || '';
}

const CONTRADICTORY_PATTERNS = [
  /(?:higher|greater|more)\s+(?:\w+\s+){0,3}pressure\s+(?:is\s+)?(?:on\s+top|above\s+(?:the\s+)?(?:wing|airfoil))/i,
  /pressure\s+is\s+(?:higher|greater)\s+(?:on\s+top|above)/i,
  /pressure\s+(?:on\s+top|above)(?:\s+of)?(?:\s+the)?(?:\s+(?:wing|airfoil))?\s+is\s+(?:higher|greater)/i,
  /lower\s+(?:\w+\s+){0,3}pressure\s+(?:is\s+)?(?:under|beneath|below)\s+(?:the\s+)?(?:wing|airfoil)/i,
  /gravity\s+(?:pushes|pulls|lifts|raises|keeps|holds)\s+(?:the\s+)?(?:plane|aircraft|airplane|wing)\s+(?:up|upward|aloft)/i,
  /gravity\s+(?:creates|generates|produces)\s+lift/i,
  // Wrong four-force relationships (while keeping Lift<->Weight and Thrust<->Drag valid)
  /(?:thrust|propulsion)\s+(?:always\s+|usually\s+|directly\s+)?(?:opposes|balances|counters|equals|offsets)\s+(?:the\s+)?(?:weight|gravity|lift)/i,
  /(?:weight|gravity)\s+(?:always\s+|usually\s+|directly\s+)?(?:opposes|balances|counters|equals|offsets)\s+(?:the\s+)?(?:thrust|propulsion|drag)/i,
  /(?:lift\s+(?:always\s+|usually\s+|directly\s+)?(?:opposes|balances|counters|equals|offsets)\s+(?:the\s+)?(?:drag|thrust)|drag\s+(?:always\s+|usually\s+|directly\s+)?(?:opposes|balances|counters|equals|offsets)\s+(?:the\s+)?(?:lift|weight|gravity))/i,
  /(?:drag|weight|gravity)\s+(?:always\s+|usually\s+|directly\s+)?(?:creates|generates|produces|causes)\s+(?:the\s+)?(?:lift|thrust)/i,
  // Wrong control-surface/axis pairings
  /rudder\s+(?:always\s+|usually\s+|directly\s+)?(?:controls?|governs?)\s+(?:the\s+|aircraft\s+|airplane\s+)?(?:pitch|roll)/i,
  /elevator\s+(?:always\s+|usually\s+|directly\s+)?(?:controls?|governs?)\s+(?:the\s+|aircraft\s+|airplane\s+)?(?:yaw|roll)/i,
  /ailerons?\s+(?:always\s+|usually\s+|directly\s+)?(?:controls?|governs?)\s+(?:the\s+|aircraft\s+|airplane\s+)?(?:pitch|yaw)/i,
  // Swapped squawk codes (guarding against matching across a valid "7700 is emergency and 7600 is radio" clause)
  /\b7700\b(?:(?!\b7600\b|\bemergency\b)[^.,;\n]){0,30}\bradio\b/i,
  /\b7600\b(?:(?!\b7700\b|\bradio\b)[^.,;\n]){0,30}\bemergency\b/i,
  // Explicit causal negations of core mechanisms
  /\b(?:do|does|did)\s+not\s+(?:create|generate|produce|cause|affect|reduce|increase|balance|oppose|control)\b/i,
  /\b(?:doesn't|don't|didn't|never|cannot|can't)\s+(?:create|generate|produce|cause|affect|reduce|increase|balance|oppose|control)\b/i,
  /i\s+don'?t\s+know/i,
  /no\s+idea/i,
  /\bwrong\b/i,
  /\bincorrect\b/i,
  /(?:pull(?:s|ing)?|pitch(?:es|ing)?|rais(?:e|es|ing))\s+(?:the\s+)?nose\s+up\s+(?:to\s+)?recover(?:s|ing)?\s+from\s+(?:a\s+)?stall/i,
  /\b(?:magic|fairy\s+dust|elves|unicorns)\b/i,
];

const POSITIVE_CONCEPT_GROUPS = [
  {
    label: 'pressure differential',
    keywords: ['pressure', 'bernoulli', 'suction', 'differential', 'faster', 'quicker', 'lower'],
  },
  {
    label: 'angle of attack & airflow deflection',
    keywords: ['angle', 'attack', 'tilting', 'downward', 'deflect', 'deflects', 'airflow', 'airfoil', 'wing', 'blade'],
  },
  {
    label: 'aerodynamic lift & forces',
    keywords: ['lift', 'upward', 'weight', 'thrust', 'drag', 'balance', 'balances', 'oppose', 'opposes'],
  },
  {
    label: 'stall recovery & control',
    keywords: ['nose', 'throttle', 'power', 'stall', 'separation', 'boundary', 'aileron', 'elevator', 'rudder', 'roll', 'pitch', 'yaw', 'flaps', 'camber'],
  },
  {
    label: 'atmosphere & avionics',
    keywords: [
      'pitot',
      'static',
      'airspeed',
      'ram',
      'blockage',
      'blocked',
      'zero',
      'indicator',
      'altimeter',
      'density',
      'mach',
      'tube',
      'inlet',
      '1013',
      '29.92',
      'lapse',
      'hypoxia',
      'oxygen',
      '7700',
      '7600',
      'emergency',
      'radio',
      'transponder',
      'squawk',
      'localizer',
      'glideslope',
      'ils',
      'vortices',
      'turbine',
      'turbofan',
      'compressor',
      'combustor',
      'accelerates',
      'newton',
    ],
  },
];

const POSITIVE_KEYWORD_SET = new Set(POSITIVE_CONCEPT_GROUPS.flatMap((group) => group.keywords));

const DOMAIN_SHORT_WORDS = new Set(['yaw', 'ils', 'isa', 'ram']);

const PROMPT_STOPWORDS = new Set([
  'question',
  'reference',
  'facts',
  'concepts',
  'rubric',
  'explain',
  'describe',
  'compare',
  'contrast',
  'define',
  'what',
  'when',
  'where',
  'which',
  'while',
  'with',
  'from',
  'that',
  'this',
  'they',
  'their',
  'there',
  'these',
  'those',
  'have',
  'does',
  'into',
  'onto',
  'over',
  'under',
  'above',
  'below',
  'between',
  'among',
  'around',
  'about',
  'after',
  'before',
  'during',
  'through',
  'until',
  'using',
  'both',
  'each',
  'more',
  'less',
  'than',
  'only',
  'also',
  'most',
  'some',
  'make',
  'makes',
  'many',
  'such',
  'even',
  'your',
  'work',
  'together',
  'happens',
  'causes',
  'affect',
  'affects',
  'acting',
  'aircraft',
  'airplane',
  'plane',
  'flight',
  'pilot',
  'pilots',
  'system',
  'flying',
  'stays',
  'open',
  'true',
  'false',
]);

// Common function words and plain explanatory prose connectors tolerated in natural-language paraphrases
const COHESIVE_ENGLISH_WORDS = new Set([
  ...PROMPT_STOPWORDS,
  'the',
  'and',
  'for',
  'are',
  'was',
  'were',
  'can',
  'could',
  'would',
  'should',
  'will',
  'may',
  'might',
  'must',
  'not',
  'but',
  'yet',
  'nor',
  'all',
  'any',
  'few',
  'one',
  'two',
  'three',
  'four',
  'high',
  'low',
  'air',
  'up',
  'down',
  'out',
  'off',
  'near',
  'away',
  'back',
  'side',
  'top',
  'bottom',
  'front',
  'rear',
  'left',
  'right',
  'moves',
  'move',
  'moving',
  'pulls',
  'pull',
  'pulling',
  'pushes',
  'push',
  'pushing',
  'drops',
  'drop',
  'rises',
  'rise',
  'falls',
  'fall',
  'reads',
  'read',
  'creates',
  'create',
  'creating',
  'generates',
  'generate',
  'generating',
  'produces',
  'produce',
  'producing',
  'causes',
  'cause',
  'causing',
  'reduces',
  'reduce',
  'reducing',
  'increases',
  'increase',
  'increasing',
  'decreases',
  'decrease',
  'decreasing',
  'prevents',
  'prevent',
  'maintains',
  'maintain',
  'controls',
  'control',
  'controlling',
  'recovers',
  'recover',
  'recovering',
  'compares',
  'compare',
  'comparing',
  'alerts',
  'alert',
  'signals',
  'signal',
  'indicates',
  'indicate',
  'requires',
  'require',
  'provides',
  'provide',
  'gives',
  'give',
  'keeps',
  'keep',
  'allows',
  'allow',
  'helps',
  'help',
  'becomes',
  'become',
  'turns',
  'turn',
  'adds',
  'add',
  'adding',
  'lowering',
  'pitching',
  'raising',
  'curved',
  'upper',
  'surface',
  'steady',
  'level',
  'cruise',
  'positive',
  'negative',
  'forward',
  'rearward',
  'lateral',
  'vertical',
  'horizontal',
  'aerodynamic',
  'ambient',
  'total',
  'partial',
  'relative',
  'effective',
  'excessive',
  'failure',
  'guidance',
  'centerline',
  'descent',
  'climb',
  'speed',
  'force',
  'forces',
  'law',
  'third',
  'according',
  'because',
  'since',
  'therefore',
  'thus',
  'whereas',
  'against',
  'toward',
  'towards',
  'across',
  'along',
  'around',
  'inside',
  'outside',
  'without',
  'within',
  'when',
  'then',
  'than',
]);

export function evaluateSemanticAnswer(userAnswer, promptText = '', options = {}) {
  const answer = String(userAnswer || '').trim();
  if (!answer) {
    return {
      isCorrect: false,
      score: 0.0,
      feedback: 'No conceptual explanation provided.',
      matchedConcepts: [],
      missingConcepts: ['conceptual explanation'],
    };
  }

  for (const badPattern of CONTRADICTORY_PATTERNS) {
    if (badPattern.test(answer)) {
      return {
        isCorrect: false,
        score: 0.1,
        feedback: 'Factually incorrect conceptual explanation.',
        matchedConcepts: [],
        missingConcepts: ['accurate aerodynamic relationship'],
      };
    }
  }

  const tokens = tokenizeWords(answer);
  const uniqueTokens = Array.from(new Set(tokens));
  const matchedConcepts = [];
  const matchedAnswerTokens = new Set();

  for (const group of POSITIVE_CONCEPT_GROUPS) {
    let groupHit = false;
    for (const token of uniqueTokens) {
      if (group.keywords.includes(token)) {
        groupHit = true;
        matchedAnswerTokens.add(token);
      } else if (!POSITIVE_KEYWORD_SET.has(token)) {
        const fuzzyHit = group.keywords.some((kw) => hasFuzzyToken([token], kw, 2));
        if (fuzzyHit) {
          groupHit = true;
          matchedAnswerTokens.add(token);
        }
      }
    }
    if (groupHit) {
      matchedConcepts.push(group.label);
    }
  }

  // Check overlap with question / reference / key concepts context (excluding Pilot Answer section)
  const questionContext = extractQuestionContextFromPrompt(promptText);
  const promptTokens = Array.from(
    new Set(
      tokenizeWords(questionContext).filter(
        (w) => !PROMPT_STOPWORDS.has(w) && (w.length >= 4 || DOMAIN_SHORT_WORDS.has(w))
      )
    )
  );
  const hasPromptContext = promptTokens.length > 0;
  const promptMatchedAnswerTokens = new Set();
  let promptKeywordHits = 0;
  for (const kw of promptTokens) {
    const matchedTok = uniqueTokens.find((tok) => hasFuzzyToken([tok], kw, 1));
    if (matchedTok) {
      promptKeywordHits += 1;
      promptMatchedAnswerTokens.add(matchedTok);
    }
  }

  const passesPromptRelevance = !hasPromptContext || promptKeywordHits >= 1;

  // Domain cohesion / anti-keyword-salad check: reject inputs dominated by unrelated nonsense tokens
  const domainTokens = new Set([...matchedAnswerTokens, ...promptMatchedAnswerTokens]);
  const unknownContentTokens = uniqueTokens.filter(
    (tok) =>
      tok.length >= 3 &&
      !domainTokens.has(tok) &&
      !COHESIVE_ENGLISH_WORDS.has(tok) &&
      !/^\d+$/.test(tok)
  );
  const cohesionDenominator = domainTokens.size + unknownContentTokens.length;
  const domainCohesionRatio =
    cohesionDenominator > 0 ? domainTokens.size / cohesionDenominator : 0;
  const hasDomainCohesion =
    domainTokens.size >= 2 &&
    (unknownContentTokens.length === 0 || domainCohesionRatio >= 0.65);

  const hasMultiKeywordGrounding =
    matchedAnswerTokens.size >= 2 || matchedConcepts.length >= 2;
  const isParaphraseOrFuzzyMatch =
    matchedConcepts.length >= 1 && hasMultiKeywordGrounding;
  const isStrongMatch =
    matchedConcepts.length >= 2 ||
    (matchedConcepts.length >= 1 &&
      matchedAnswerTokens.size >= 2 &&
      promptKeywordHits >= 2 &&
      tokens.length >= 4);

  if (
    options.forceResult === true ||
    (passesPromptRelevance && hasDomainCohesion && (isStrongMatch || isParaphraseOrFuzzyMatch))
  ) {
    return {
      isCorrect: true,
      score: isStrongMatch ? 0.94 : 0.86,
      feedback: isStrongMatch
        ? 'Accurate conceptual explanation.'
        : 'Accepted semantic paraphrase / minor spelling tolerance.',
      matchedConcepts: matchedConcepts.length > 0 ? matchedConcepts : ['conceptual understanding'],
      missingConcepts: [],
    };
  }

  if (matchedConcepts.length > 0 && !passesPromptRelevance) {
    return {
      isCorrect: false,
      score: 0.2,
      feedback: 'Answer mentions aviation concepts but does not address the current question.',
      matchedConcepts: [],
      missingConcepts: ['question-relevant explanation'],
    };
  }

  if (matchedConcepts.length > 0 && !hasDomainCohesion) {
    return {
      isCorrect: false,
      score: 0.15,
      feedback: 'Answer lacks a coherent aviation explanation.',
      matchedConcepts: [],
      missingConcepts: ['coherent conceptual mechanism'],
    };
  }

  return {
    isCorrect: false,
    score: 0.2,
    feedback: 'Answer does not sufficiently explain the underlying aviation concept.',
    matchedConcepts: [],
    missingConcepts: ['core aviation mechanism'],
  };
}

const ERROR_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Retry-After',
};

function buildErrorSpec(mode) {
  switch (mode) {
    case '401':
      return {
        status: 401,
        headers: { ...ERROR_CORS_HEADERS },
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 401, message: 'API key not valid.', status: 'UNAUTHENTICATED' },
        }),
      };
    case '403':
      return {
        status: 403,
        headers: { ...ERROR_CORS_HEADERS },
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 403, message: 'Permission denied / quota exceeded.', status: 'PERMISSION_DENIED' },
        }),
      };
    case '429':
      return {
        status: 429,
        headers: { ...ERROR_CORS_HEADERS, 'Retry-After': '2' },
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 429, message: 'Resource exhausted.', status: 'RESOURCE_EXHAUSTED' },
        }),
      };
    case '500':
      return {
        status: 500,
        headers: { ...ERROR_CORS_HEADERS },
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 500, message: 'Internal error.', status: 'INTERNAL' },
        }),
      };
    case 'malformed-json':
      return {
        status: 200,
        headers: { ...ERROR_CORS_HEADERS },
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: '{ invalid json :::' }] },
              finishReason: 'STOP',
            },
          ],
        }),
      };
    case 'empty-candidates':
      return {
        status: 200,
        headers: { ...ERROR_CORS_HEADERS },
        contentType: 'application/json',
        body: JSON.stringify({ candidates: [] }),
      };
    case 'missing-schema-fields':
      return {
        ...wrapGeminiEnvelope({ foo: 'bar' }),
        headers: { ...ERROR_CORS_HEADERS },
      };
    default:
      return null;
  }
}

export async function installGeminiMock(page, options = {}) {
  const state = {
    expectedApiKey: options.expectedApiKey ?? null,
    invalidApiKeys: [...(options.invalidApiKeys || [])],
    questionCount: options.questionCount ?? 10,
    includeDisallowedPatterns: Boolean(options.includeDisallowedPatterns),
    expectedDocumentSubstrings: [...(options.expectedDocumentSubstrings || [])],
    expectedGradeSubstrings: [...(options.expectedGradeSubstrings || [])],
    delayMs: options.delayMs ?? 0,
    assertRequestContract: options.assertRequestContract !== false,
    customQuestions: options.customQuestions ?? null,
    customGrader: options.customGrader ?? null,
    errorQueue: [...(options.errorQueue || [])],
    gradeResultQueue: [...(options.gradeResultQueue || [])],
    calls: [],
    unexpectedCalls: [],
    contractViolations: [],
  };

  // Register catch-all FIRST, then specific generateContent SECOND (LIFO evaluation).
  await page.route(GEMINI_CATCHALL_ROUTE, async (route, request) => {
    const url = request.url();
    state.unexpectedCalls.push({ method: request.method(), url });
    await route.abort('failed');
  });

  await page.route(GEMINI_GENERATE_ROUTE, async (route, request) => {
    const rawUrl = request.url();
    const parsedUrl = new URL(rawUrl);
    const headers = request.headers();
    let body = null;
    try {
      body = request.postDataJSON();
    } catch {
      body = null;
    }

    const promptText = Array.isArray(body?.contents)
      ? body.contents
          .flatMap((c) => (Array.isArray(c?.parts) ? c.parts.map((p) => p?.text || '') : []))
          .join('\n')
      : '';

    const schemaProps = body?.generationConfig?.responseSchema?.properties || {};
    const kind = Object.prototype.hasOwnProperty.call(schemaProps, 'questions')
      ? 'qgen'
      : Object.prototype.hasOwnProperty.call(schemaProps, 'isCorrect')
        ? 'grade'
        : 'unknown';

    const callRecord = {
      method: request.method(),
      url: rawUrl,
      apiKey: headers['x-goog-api-key'] || '',
      kind,
      body,
      promptText,
      timestamp: Date.now(),
    };
    state.calls.push(callRecord);

    if (state.assertRequestContract) {
      const violations = [];
      if (request.method() !== 'POST') {
        violations.push(`Expected POST, got ${request.method()}`);
      }
      if (!parsedUrl.pathname.endsWith('/v1beta/models/gemini-3.5-flash-lite:generateContent')) {
        violations.push(`Unexpected Gemini endpoint path: ${parsedUrl.pathname}`);
      }
      if (parsedUrl.searchParams.has('key')) {
        violations.push('API key must not appear in URL query params');
      }
      if (!headers['x-goog-api-key']) {
        violations.push('Missing x-goog-api-key header');
      } else if (state.expectedApiKey && headers['x-goog-api-key'] !== state.expectedApiKey) {
        violations.push(`Expected x-goog-api-key "${state.expectedApiKey}", got "${headers['x-goog-api-key']}"`);
      }
      if (!headers['content-type']?.includes('application/json')) {
        violations.push(`Expected application/json content-type, got "${headers['content-type']}"`);
      }
      if (body?.generationConfig?.temperature !== 0.2) {
        violations.push(`Expected generationConfig.temperature === 0.2, got ${body?.generationConfig?.temperature}`);
      }
      if (body?.generationConfig?.responseMimeType !== 'application/json') {
        violations.push(`Expected responseMimeType "application/json", got ${body?.generationConfig?.responseMimeType}`);
      }
      if (!body?.generationConfig?.responseSchema || typeof body.generationConfig.responseSchema !== 'object') {
        violations.push('Missing generationConfig.responseSchema object');
      }
      if (body?.generationConfig?.thinkingConfig?.thinkingBudget !== 0) {
        violations.push(`Expected thinkingConfig.thinkingBudget === 0, got ${body?.generationConfig?.thinkingConfig?.thinkingBudget}`);
      }
      if (!promptText.trim()) {
        violations.push('Empty prompt contents');
      }
      if (kind === 'qgen' && state.expectedDocumentSubstrings.length > 0) {
        for (const sub of state.expectedDocumentSubstrings) {
          if (!promptText.toLowerCase().includes(sub.toLowerCase())) {
            violations.push(`Q-gen prompt missing expected document substring "${sub}"`);
          }
        }
      }
      if (kind === 'grade' && state.expectedGradeSubstrings.length > 0) {
        for (const sub of state.expectedGradeSubstrings) {
          if (!promptText.toLowerCase().includes(sub.toLowerCase())) {
            violations.push(`Grading prompt missing expected substring "${sub}"`);
          }
        }
      }

      if (violations.length > 0) {
        callRecord.contractViolations = violations;
        state.contractViolations.push({
          method: request.method(),
          url: rawUrl,
          kind,
          violations: [...violations],
        });
        await route.abort('failed');
        return;
      }
    }

    if (state.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    }

    if (state.invalidApiKeys.includes(callRecord.apiKey)) {
      await route.fulfill(buildErrorSpec('401'));
      return;
    }

    if (state.errorQueue.length > 0) {
      const nextError = state.errorQueue.shift();
      if (nextError === 'network-abort') {
        await route.abort('failed');
        return;
      }
      if (typeof nextError === 'object' && nextError !== null && nextError.status) {
        await route.fulfill(nextError);
        return;
      }
      const spec = buildErrorSpec(nextError);
      if (spec) {
        await route.fulfill(spec);
        return;
      }
    }

    if (kind === 'qgen') {
      const questions = state.customQuestions
        ? state.customQuestions(promptText, body)
        : buildConceptualQuestionBank(state.questionCount, {
            includeDisallowed: state.includeDisallowedPatterns,
          });
      await route.fulfill(wrapGeminiEnvelope({ questions }));
      return;
    }

    if (kind === 'grade') {
      const userAnswer = extractPlayerAnswerFromPrompt(promptText);
      let result;
      if (state.gradeResultQueue.length > 0) {
        result = state.gradeResultQueue.shift();
      } else if (state.customGrader) {
        result = state.customGrader({ userAnswer, promptText, body });
      } else {
        result = evaluateSemanticAnswer(userAnswer, promptText);
      }
      await route.fulfill(wrapGeminiEnvelope(result));
      return;
    }

    await route.fulfill(buildErrorSpec('missing-schema-fields'));
  });

  return {
    getCalls: () => [...state.calls],
    getQGenCalls: () => state.calls.filter((c) => c.kind === 'qgen'),
    getGradeCalls: () => state.calls.filter((c) => c.kind === 'grade'),
    getUnexpectedCalls: () => [...state.unexpectedCalls],
    getContractViolations: () =>
      state.contractViolations.map((entry) => ({
        ...entry,
        violations: [...entry.violations],
      })),
    assertNoContractViolations: () => {
      if (state.contractViolations.length > 0) {
        const formatted = state.contractViolations
          .map((entry) => `${entry.method} ${entry.url} (${entry.kind}): ${entry.violations.join('; ')}`)
          .join('\n  - ');
        throw new Error(`Gemini request contract violation(s):\n  - ${formatted}`);
      }
    },
    clearCalls: () => {
      state.calls.length = 0;
      state.unexpectedCalls.length = 0;
      state.contractViolations.length = 0;
    },
    setExpectedApiKey: (k) => {
      state.expectedApiKey = k;
    },
    setInvalidApiKeys: (list) => {
      state.invalidApiKeys = [...list];
    },
    setQuestionCount: (n) => {
      state.questionCount = n;
    },
    setIncludeDisallowed: (flag) => {
      state.includeDisallowedPatterns = Boolean(flag);
    },
    setExpectedDocumentSubstrings: (list) => {
      state.expectedDocumentSubstrings = [...list];
    },
    setExpectedGradeSubstrings: (list) => {
      state.expectedGradeSubstrings = [...list];
    },
    setDelayMs: (ms) => {
      state.delayMs = ms;
    },
    queueError: (mode) => {
      state.errorQueue.push(mode);
    },
    setNextError: (mode) => {
      state.errorQueue.unshift(mode);
    },
    queueGradeResult: (result) => {
      state.gradeResultQueue.push(result);
    },
  };
}
