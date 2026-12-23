export type SurveyQuestionType = "rating" | "multiple_choice" | "yes_no" | "text";

export type SurveyStatus = "draft" | "published";

export const SURVEY_TITLE_MAX_LENGTH = 255;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export interface SurveyQuestionInput {
  id?: string;
  question_text: string;
  question_type: SurveyQuestionType;
  is_required: boolean;
  options: string[];
  order_index?: number;
}

export const SURVEY_QUESTION_TYPES: {
  value: SurveyQuestionType;
  label: string;
  hint: string;
}[] = [
    { value: "rating", label: "Rating (1–5)", hint: "1 = Poor, 5 = Excellent" },
    { value: "multiple_choice", label: "Multiple Choice", hint: "Single selection from custom options" },
    { value: "yes_no", label: "Yes / No", hint: "Simple Yes or No response" },
    { value: "text", label: "Written Answer", hint: "Open-ended text feedback" },
  ];

export const RATING_LABELS: Record<number, string> = {
  1: "Poor",
  2: "Fair",
  3: "Good",
  4: "Very Good",
  5: "Excellent",
};

export const SURVEY_OPTION_RANK_SCORES = [100, 75, 50, 25] as const;

export const SURVEY_PASS_THRESHOLD = 70;

/**
 * Scaled integer weights (ten-thousandths of a percent; sum = 1,000,000 = 100.0000%)
 * redistributed proportionally from the original Secure Score weights after removing
 * Compliance & Governance.
 */
export const SURVEY_TOTAL_SCALED_WEIGHT = 1_000_000;

export const SURVEY_ACTIVE_PILLARS = [
  {
    key: "emergency",
    title: "Emergency Preparedness",
    count: 4,
    weightPercent: 29.4118,
    weightScaled: 294118,
  },
  {
    key: "reporting",
    title: "Speak-up & Reporting",
    count: 4,
    weightPercent: 29.4118,
    weightScaled: 294118,
  },
  {
    key: "response",
    title: "Response & Awareness",
    count: 2,
    weightPercent: 23.5294,
    weightScaled: 235294,
  },
  {
    key: "training",
    title: "Training & Drill Readiness",
    count: 6,
    weightPercent: 17.647,
    weightScaled: 176470,
  },
] as const;

export const SURVEY_REMOVED_QUESTION_TEXTS: readonly string[] = [
  "Did you receive workplace safety induction during your first week of joining?",
  "Do you receive regular safety training refreshers after your initial training?",
  "Are you aware of the fire safety approval (Fire NOC) status at your workplace?",
  "Do you know whether your workplace has a safety committee that meets regularly?",
  "Do you know how your workplace records and maintains employee safety training and drill participation?",
  "Have you been informed about workplace safety audits and the improvements made following those audits?",
];

export function roundSurveyScore(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b;
}

export interface SurveySnapshotAnswerInput {
  questionId?: string | null;
  questionText?: string | null;
  questionType?: string | null;
  options?: unknown;
  ratingValue?: number | null;
  selectedOption?: string | null;
  textAnswer?: string | null;
  answerScore?: number | null;
}

function normalizeOptionText(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function parseOptionsArray(options: unknown): string[] | null {
  if (Array.isArray(options)) {
    return options.filter((o): o is string => typeof o === "string");
  }
  if (typeof options === "string") {
    try {
      const parsed = JSON.parse(options);
      if (Array.isArray(parsed)) {
        return parsed.filter((o): o is string => typeof o === "string");
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Derives the 100 / 75 / 50 / 25 score for a ranked 4-option multiple-choice
 * question based on the selected option's 0-based rank in `options`.
 */
export function getRankedOptionScore(
  options: unknown,
  selectedOption: string | null | undefined
): number | null {
  if (!selectedOption || typeof selectedOption !== "string") return null;
  const trimmedSelected = selectedOption.trim();
  if (!trimmedSelected) return null;

  const optionList = parseOptionsArray(options);
  if (!optionList || optionList.length !== 4) return null;

  let idx = optionList.findIndex((opt) => opt.trim() === trimmedSelected);
  if (idx < 0) {
    const normalizedSelected = normalizeOptionText(trimmedSelected);
    idx = optionList.findIndex(
      (opt) => normalizeOptionText(opt) === normalizedSelected
    );
  }
  if (idx < 0 || idx >= SURVEY_OPTION_RANK_SCORES.length) return null;
  return SURVEY_OPTION_RANK_SCORES[idx];
}

export function findMatchingSnapshotItem(
  question: { id: string; question_text: string; question_type: string },
  questionsSnapshot?: readonly SurveySnapshotAnswerInput[] | null
): SurveySnapshotAnswerInput | undefined {
  if (!Array.isArray(questionsSnapshot) || questionsSnapshot.length === 0) {
    return undefined;
  }
  return (
    questionsSnapshot.find((s) => s.questionId && s.questionId === question.id) ??
    questionsSnapshot.find(
      (s) =>
        s.questionText === question.question_text &&
        (!s.questionType || s.questionType === question.question_type)
    )
  );
}

/**
 * Resolves the 100 / 75 / 50 / 25 score for a multiple-choice answer by preferring
 * the frozen option ordering/score in `questions_snapshot` (preserving historical
 * submissions when question wording is later edited) before falling back to the
 * current question's options.
 */
export function resolveMultipleChoiceAnswerScore(params: {
  question: {
    id: string;
    question_text: string;
    question_type: string;
    options?: unknown;
  };
  selectedOption: string | null | undefined;
  snapshotItem?: SurveySnapshotAnswerInput | null;
}): number | null {
  const { question, selectedOption, snapshotItem } = params;
  if (!selectedOption || typeof selectedOption !== "string" || !selectedOption.trim()) {
    return null;
  }

  if (snapshotItem && snapshotItem.options !== undefined && snapshotItem.options !== null) {
    const snapPts = getRankedOptionScore(snapshotItem.options, selectedOption);
    if (snapPts !== null) return snapPts;
  }

  if (
    snapshotItem &&
    typeof snapshotItem.answerScore === "number" &&
    (SURVEY_OPTION_RANK_SCORES as readonly number[]).includes(snapshotItem.answerScore) &&
    (!snapshotItem.selectedOption ||
      normalizeOptionText(snapshotItem.selectedOption) ===
        normalizeOptionText(selectedOption))
  ) {
    return snapshotItem.answerScore;
  }

  return getRankedOptionScore(question.options, selectedOption);
}

export interface SurveyPillarGroup<T> {
  key: string;
  title: string;
  questions: { question: T; globalNumber: number }[];
}

export function groupSurveyQuestionsByPillar<T>(
  questions: readonly T[]
): SurveyPillarGroup<T>[] {
  if (questions.length === 0) return [];

  const groups: SurveyPillarGroup<T>[] = [];
  let offset = 0;

  for (let i = 0; i < SURVEY_ACTIVE_PILLARS.length; i++) {
    if (offset >= questions.length) break;
    const def = SURVEY_ACTIVE_PILLARS[i];
    const isLastDef = i === SURVEY_ACTIVE_PILLARS.length - 1;
    const slice = isLastDef
      ? questions.slice(offset)
      : questions.slice(offset, offset + def.count);

    groups.push({
      key: def.key,
      title: def.title,
      questions: slice.map((question, idx) => ({
        question,
        globalNumber: offset + idx + 1,
      })),
    });

    offset += slice.length;
  }

  return groups;
}

export interface EmployeePillarScore {
  key: string;
  title: string;
  weightPercent: number;
  questionCount: number;
  answeredCount: number;
  scoredCount: number;
  avgScore: number | null;
}

export interface OrganisationSurveyResult {
  completedCount: number;
  organisationAverage: number | null;
  passed: boolean | null;
  passThreshold: number;
}

/**
 * Evaluates completeness against active survey questions, computes per-pillar
 * score averages (using the 100 / 75 / 50 / 25 ranking), and derives the
 * employee's weighted overall awareness score using exact integer-scaled weights.
 */
export function evaluateEmployeePillarScores(
  activeQuestions: readonly {
    id: string;
    question_text: string;
    question_type: string;
    is_required?: boolean | null;
    options?: unknown;
  }[],
  rawAnswers: readonly {
    question_id?: string | null;
    question_text?: string | null;
    question_type?: string | null;
    rating_value?: number | null;
    selected_option?: string | null;
    text_answer?: string | null;
  }[],
  questionsSnapshot?: readonly SurveySnapshotAnswerInput[] | null
): {
  isComplete: boolean;
  pillarScores: EmployeePillarScore[];
  overallScore: number | null;
} {
  const findAnswer = (q: (typeof activeQuestions)[number]) =>
    rawAnswers.find(
      (a) =>
        a.question_id === q.id ||
        (a.question_id === null &&
          a.question_text === q.question_text &&
          a.question_type === q.question_type)
    );

  let isComplete = activeQuestions.length > 0;
  for (const q of activeQuestions) {
    const ans = findAnswer(q);
    if (!ans) {
      if (q.is_required !== false) {
        isComplete = false;
        break;
      }
      continue;
    }
    const hasVal =
      q.question_type === "rating"
        ? typeof ans.rating_value === "number" &&
        ans.rating_value >= 1 &&
        ans.rating_value <= 5
        : q.question_type === "multiple_choice" || q.question_type === "yes_no"
          ? Boolean(ans.selected_option?.trim())
          : Boolean(ans.text_answer?.trim());
    if (!hasVal && q.is_required !== false) {
      isComplete = false;
      break;
    }
  }

  const groups = groupSurveyQuestionsByPillar(activeQuestions);
  const weightMap = new Map<string, { weightPercent: number; weightScaled: number }>(
    SURVEY_ACTIVE_PILLARS.map((p) => [
      p.key,
      { weightPercent: p.weightPercent, weightScaled: p.weightScaled },
    ])
  );

  const rawPillarEntries: {
    key: string;
    scoreSum: number;
    scoredCount: number;
    weightScaled: number;
  }[] = [];

  const pillarScores: EmployeePillarScore[] = groups.map((group) => {
    let answeredCount = 0;
    let scoreSum = 0;
    let scoredCount = 0;

    for (const { question: q } of group.questions) {
      const ans = findAnswer(q);
      if (!ans) continue;

      if (q.question_type === "multiple_choice") {
        if (ans.selected_option?.trim()) answeredCount++;
        const pts = resolveMultipleChoiceAnswerScore({
          question: q,
          selectedOption: ans.selected_option,
          snapshotItem: findMatchingSnapshotItem(q, questionsSnapshot),
        });
        if (pts !== null) {
          scoreSum += pts;
          scoredCount++;
        }
      } else if (q.question_type === "rating") {
        if (typeof ans.rating_value === "number") answeredCount++;
      } else if (q.question_type === "yes_no") {
        if (ans.selected_option?.trim()) answeredCount++;
      } else if (q.question_type === "text") {
        if (ans.text_answer?.trim()) answeredCount++;
      }
    }

    const meta = weightMap.get(group.key) ?? { weightPercent: 0, weightScaled: 0 };
    rawPillarEntries.push({
      key: group.key,
      scoreSum,
      scoredCount,
      weightScaled: meta.weightScaled,
    });

    return {
      key: group.key,
      title: group.title,
      weightPercent: meta.weightPercent,
      questionCount: group.questions.length,
      answeredCount,
      scoredCount,
      avgScore: scoredCount > 0 ? roundSurveyScore(scoreSum / scoredCount) : null,
    };
  });

  // Compute weighted overall score only when all 4 pillars have scored answers
  let overallScore: number | null = null;
  if (
    isComplete &&
    rawPillarEntries.length === SURVEY_ACTIVE_PILLARS.length &&
    rawPillarEntries.every((e) => e.scoredCount > 0)
  ) {
    const commonDenom = rawPillarEntries.reduce(
      (acc, e) => lcm(acc, e.scoredCount),
      1
    );
    const totalWeightedScaled = rawPillarEntries.reduce(
      (acc, e) =>
        acc + e.scoreSum * e.weightScaled * (commonDenom / e.scoredCount),
      0
    );
    const exactScore =
      totalWeightedScaled / (SURVEY_TOTAL_SCALED_WEIGHT * commonDenom);
    overallScore = roundSurveyScore(exactScore);
  }

  return { isComplete, pillarScores, overallScore };
}

/**
 * Computes organisation average strictly from completed employees' overall
 * awareness scores. Organisation passes only when average > 75%.
 */
export function evaluateOrganisationSurveyResult(
  submissions: readonly { isComplete: boolean; overallScore: number | null }[]
): OrganisationSurveyResult {
  const completedScores = submissions
    .filter((s) => s.isComplete && typeof s.overallScore === "number")
    .map((s) => s.overallScore as number);

  if (completedScores.length === 0) {
    return {
      completedCount: 0,
      organisationAverage: null,
      passed: null,
      passThreshold: SURVEY_PASS_THRESHOLD,
    };
  }

  // Convert 2-decimal percentages to integer hundredths to sum without float drift
  const scaledSum = completedScores.reduce(
    (acc, score) => acc + Math.round(score * 100),
    0
  );
  const organisationAverage = roundSurveyScore(
    scaledSum / (completedScores.length * 100)
  );

  return {
    completedCount: completedScores.length,
    organisationAverage,
    passed: organisationAverage >= SURVEY_PASS_THRESHOLD,
    passThreshold: SURVEY_PASS_THRESHOLD,
  };
}

export const DEFAULT_SURVEY_TITLE = "Workplace Safety Awareness Survey";

export const DEFAULT_SURVEY_DESCRIPTION =
  "Help us understand your awareness of workplace safety, emergency preparedness, reporting procedures and employee wellbeing. Your responses will help identify areas where additional information, guidance and training may be needed.";

/**
 * Default 16 questions for the Workplace Safety Awareness Survey across 4 active pillars:
 * 1. Emergency Preparedness (4 questions)
 * 2. Speak-up & Reporting (4 questions)
 * 3. Response & Awareness (2 questions)
 * 4. Training & Drill Readiness (6 questions)
 *
 * Admins can edit, reorder, toggle required/optional, or delete any item in the builder.
 */
export function buildSuggestedSurveyQuestions(): SurveyQuestionInput[] {
  return [
    // PILLAR 1: EMERGENCY PREPAREDNESS (4 questions)
    {
      question_text: "Do you know where and how to raise a workplace complaint?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know the channel and how to use it.",
        "I know a channel exists, but I'm not sure how to use it.",
        "I think complaints can only be raised through HR or managers.",
        "I don't know where to raise a complaint.",
      ],
    },
    {
      question_text: "Do you know your workplace's designated emergency assembly point?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know exactly where it is.",
        "I know the general location but not the exact point.",
        "I've heard about it but don't know where it is.",
        "No, I don't know where it is.",
      ],
    },
    {
      question_text:
        "Do you know where to find emergency contact numbers for your workplace and local emergency services?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know exactly where to find them.",
        "I know where to find some emergency contacts.",
        "I've seen a contact list but don't know where it is now.",
        "No, I don't know where to find them.",
      ],
    },
    {
      question_text:
        "Do you know who the trained emergency responders are in your work area or during your shift?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know who they are.",
        "I know some of the emergency responders.",
        "I've heard that trained responders are available, but don't know who they are.",
        "No, I'm not aware of any trained responders.",
      ],
    },

    // PILLAR 2: SPEAK-UP & REPORTING (Q5–Q8)
    {
      question_text:
        "Do you know how to report a workplace concern without revealing your identity?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know how to report anonymously.",
        "I know a confidential reporting option exists, but I'm unsure how it works.",
        "I would have to report through a manager.",
        "No, I don't know how to report a concern.",
      ],
    },
    {
      question_text:
        "Do you know whether you can report a concern directly to the appropriate committee without going through your line manager?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know the direct reporting process.",
        "I think it's possible, but I'm not sure about the process.",
        "I believe I must inform my line manager first.",
        "No, I don't know the reporting process.",
      ],
    },
    {
      question_text:
        "Do you know what happens after you submit a workplace concern or complaint?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know the expected response time and follow-up process.",
        "I know there is a response process, but not the timeline.",
        "I have a general idea, but nothing has been clearly explained.",
        "No, I don't know what happens next.",
      ],
    },
    {
      question_text:
        "Are you informed about the actions or improvements taken after employees report workplace concerns?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, updates are shared regularly.",
        "Sometimes, when updates are available.",
        "Only occasionally, or when I ask.",
        "No, I don't receive such updates.",
      ],
    },

    // PILLAR 3: RESPONSE & AWARENESS (2 questions)
    {
      question_text:
        "Have you completed workplace safety training within the last 12 months?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, within the last 12 months.",
        "Yes, but more than 12 months ago.",
        "No, I haven't received safety training.",
        "I'm not sure.",
      ],
    },
    {
      question_text:
        "Are you aware that managers and Internal Committee (ICC) members receive role-specific training for harassment prevention?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I'm aware of separate role-specific training.",
        "I've heard about the training, but don't know the details.",
        "I only know about general awareness sessions.",
        "No, I wasn't aware of such training.",
      ],
    },

    // PILLAR 4: TRAINING & DRILL READINESS (6 questions)
    {
      question_text: "Have you received CPR and First Aid training provided by your workplace?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I've received certified training and regular refreshers.",
        "Yes, but I haven't attended.",
        "Only a few designated employees have received training, as far as I know.",
        "No, I haven't received this training.",
      ],
    },
    {
      question_text:
        "Have you received Fire Safety and Emergency Response training?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, including practical drills.",
        "Yes, but I haven't attended.",
        "Only designated fire wardens have received training, as far as I know.",
        "No, I haven't received this training.",
      ],
    },
    {
      question_text:
        "Have you attended POSH (Prevention of Sexual Harassment) awareness training?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, and I receive regular refresher sessions.",
        "No, I haven't attended.",
        "I've only received or seen the POSH policy.",
        "No, I haven't received POSH awareness training.",
      ],
    },
    {
      question_text:
        "Do you know the role of the Internal Committee (ICC) and how to approach its members?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know their responsibilities and how to contact them.",
        "I know about the ICC but don't know how to approach it.",
        "I've heard of the ICC but don't know its role.",
        "No, I'm not aware of the ICC.",
      ],
    },
    {
      question_text:
        "Are you aware of the stress management and mental wellbeing support provided by your workplace?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, I know about the regular sessions and available support.",
        "I know some support is available.",
        "I've seen information or resources, but don't know how to access support.",
        "No, I'm not aware of any support.",
      ],
    },
    {
      question_text:
        "Have you received training or guidance on ergonomics and workplace wellness?",
      question_type: "multiple_choice",
      is_required: true,
      options: [
        "Yes, including guidance relevant to my work setup.",
        "Yes, but I haven't attended.",
        "I've received written guidelines but no training.",
        "No, I haven't received any guidance.",
      ],
    },
  ];
}

export function normalizeSurveyQuestions(raw: unknown): {
  ok: true;
  questions: SurveyQuestionInput[];
} | {
  ok: false;
  error: string;
} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: "At least one survey question is required." };
  }

  const validTypes = new Set<SurveyQuestionType>([
    "rating",
    "multiple_choice",
    "yes_no",
    "text",
  ]);

  const normalized: SurveyQuestionInput[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Partial<SurveyQuestionInput> | null;

    let questionId: string | undefined;
    if (item?.id !== undefined && item?.id !== null && item?.id !== "") {
      if (!isValidUuid(item.id)) {
        return { ok: false, error: `Question ${i + 1} has an invalid question ID.` };
      }
      const normalizedId = item.id.trim();
      if (seenIds.has(normalizedId)) {
        return { ok: false, error: `Duplicate question ID at question ${i + 1}.` };
      }
      seenIds.add(normalizedId);
      questionId = normalizedId;
    }

    const text = typeof item?.question_text === "string" ? item.question_text.trim() : "";
    if (!text) {
      return { ok: false, error: `Question ${i + 1} text is required.` };
    }

    const qType = item?.question_type;
    if (!qType || !validTypes.has(qType)) {
      return { ok: false, error: `Question ${i + 1} has an invalid question type.` };
    }

    let options: string[] = [];
    if (qType === "multiple_choice") {
      const cleaned = Array.isArray(item?.options)
        ? item.options
          .map((o) => (typeof o === "string" ? o.trim() : ""))
          .filter(Boolean)
        : [];
      const unique = Array.from(new Set(cleaned));
      if (unique.length < 2) {
        return {
          ok: false,
          error: `Question ${i + 1} (Multiple Choice) must have at least 2 distinct options.`,
        };
      }
      options = unique;
    } else if (qType === "yes_no") {
      options = ["Yes", "No"];
    }

    normalized.push({
      ...(questionId ? { id: questionId } : {}),
      question_text: text,
      question_type: qType,
      is_required: item?.is_required !== false,
      options,
      order_index: i,
    });
  }

  return { ok: true, questions: normalized };
}
