import {
  EmployeePillarScore,
  SURVEY_ACTIVE_PILLARS,
  SURVEY_PASS_THRESHOLD,
  SurveySnapshotAnswerInput,
  findMatchingSnapshotItem,
  groupSurveyQuestionsByPillar,
  resolveMultipleChoiceAnswerScore,
  roundSurveyScore,
} from "@/lib/survey-defaults";

export type ImprovementPriority = "critical" | "high" | "medium" | "maintain";

export interface QuestionGapItem {
  questionId: string;
  questionNumber: number;
  questionText: string;
  avgScore: number;
  answeredCount: number;
  lowAwarenessCount: number;
  lowAwarenessPercent: number;
  priority: ImprovementPriority;
  priorityLabel: string;
  gapSummary: string;
  recommendedAction: string;
}

export interface PillarRecommendedAction {
  priority: ImprovementPriority;
  priorityLabel: string;
  sourceQuestionNumber: number | null;
  action: string;
}

export interface PillarImprovementPlan {
  pillarNumber: number;
  key: string;
  title: string;
  avgScore: number | null;
  weightPercent: number;
  questionCount: number;
  priority: ImprovementPriority;
  priorityLabel: string;
  bandInterpretation: string;
  summary: string;
  gaps: QuestionGapItem[];
  recommendedActions: PillarRecommendedAction[];
}

export interface SurveyImprovementPlan {
  hasCompletedResponses: boolean;
  completedResponsesCount: number;
  organisationAverage: number | null;
  organisationPassed: boolean | null;
  passThreshold: number;
  overallPriority: ImprovementPriority | null;
  overallPriorityLabel: string | null;
  overallBandInterpretation: string | null;
  overallSummary: string;
  emptyStateMessage: string | null;
  generatedAt: string;
  pillars: PillarImprovementPlan[];
}

export interface ImprovementPlanQuestionInput {
  id: string;
  question_text: string;
  question_type: string;
  is_required?: boolean | null;
  options?: unknown;
}

export interface ImprovementPlanSubmissionAnswerInput {
  question_id?: string | null;
  question_text?: string | null;
  question_type?: string | null;
  rating_value?: number | null;
  selected_option?: string | null;
  text_answer?: string | null;
}

export interface ImprovementPlanSubmissionInput {
  id: string;
  isComplete: boolean;
  overallScore: number | null;
  pillarScores: EmployeePillarScore[];
  rawAnswers: readonly ImprovementPlanSubmissionAnswerInput[];
  questionsSnapshot?: readonly SurveySnapshotAnswerInput[] | null;
}

interface PriorityMeta {
  priority: ImprovementPriority;
  label: string;
  interpretation: string;
}

const PRIORITY_RANK: Record<ImprovementPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  maintain: 3,
};

export function getImprovementPriority(score: number): PriorityMeta {
  if (score < 50) {
    return {
      priority: "critical",
      label: "Needs Improvement",
      interpretation: `Below ${SURVEY_PASS_THRESHOLD}% benchmark; critical focus needed (below 50%)`,
    };
  }
  if (score < SURVEY_PASS_THRESHOLD) {
    return {
      priority: "high",
      label: "Needs Improvement",
      interpretation: `Below ${SURVEY_PASS_THRESHOLD}% benchmark; needs improvement (50%–69.99%)`,
    };
  }
  return {
    priority: "maintain",
    label: "Maintain",
    interpretation: `Meets ${SURVEY_PASS_THRESHOLD}% benchmark; maintain and reinforce (${SURVEY_PASS_THRESHOLD}% and above)`,
  };
}

interface QuestionGuidance {
  issueLabel: string;
  action: string;
}

const TOPIC_GUIDANCE_RULES: { keywords: string[]; guidance: QuestionGuidance }[] = [
  {
    keywords: ["raise a workplace complaint", "workplace complaint"],
    guidance: {
      issueLabel: "complaint reporting channels and escalation steps",
      action:
        "Clarify complaint reporting channels and escalation steps across onboarding kits, intranet pages, and workplace notices.",
    },
  },
  {
    keywords: ["emergency assembly point", "assembly point"],
    guidance: {
      issueLabel: "designated emergency assembly points",
      action:
        "Post updated evacuation maps marking assembly locations and walk employees through exit routes during drills.",
    },
  },
  {
    keywords: ["emergency contact numbers", "local emergency services"],
    guidance: {
      issueLabel: "emergency contact numbers",
      action:
        "Display internal safety officer and local emergency contact cards at work bays, exits, and digital directories.",
    },
  },
  {
    keywords: ["trained emergency responders", "emergency responders"],
    guidance: {
      issueLabel: "trained shift emergency responder availability",
      action:
        "Publish a current shift-wise roster of trained fire wardens and first responders across every work zone.",
    },
  },
  {
    keywords: ["without revealing your identity", "report anonymously"],
    guidance: {
      issueLabel: "anonymous concern reporting mechanisms",
      action:
        "Communicate anonymous reporting steps clearly and demonstrate how employee confidentiality is protected throughout review.",
    },
  },
  {
    keywords: ["appropriate committee", "without going through your line manager"],
    guidance: {
      issueLabel: "direct committee reporting rights",
      action:
        "Reinforce that staff can escalate safety or harassment concerns directly to the committee without manager sign-off.",
    },
  },
  {
    keywords: ["what happens after you submit", "submit a workplace concern"],
    guidance: {
      issueLabel: "post-reporting follow-up timelines",
      action:
        "Share a transparent complaint-handling timeline covering acknowledgement, investigation steps, confidentiality, and closure updates.",
    },
  },
  {
    keywords: ["actions or improvements taken", "after employees report"],
    guidance: {
      issueLabel: "corrective actions taken after reports",
      action:
        "Share anonymized quarterly updates highlighting workplace improvements implemented from employee safety feedback.",
    },
  },
  {
    keywords: ["within the last 12 months", "completed workplace safety training"],
    guidance: {
      issueLabel: "annual workplace safety training completion",
      action:
        "Track annual safety training compliance by location and enroll employees overdue beyond 12 months.",
    },
  },
  {
    keywords: ["role-specific training", "internal committee (icc) members receive"],
    guidance: {
      issueLabel: "manager and ICC prevention training",
      action:
        "Deliver role-specific prevention training for managers and ICC members and share their mandate with all staff.",
    },
  },
  {
    keywords: ["cpr and first aid", "first aid training"],
    guidance: {
      issueLabel: "CPR and First Aid certification coverage",
      action:
        "Schedule hands-on CPR and First Aid training with periodic refreshers across all shifts and work areas.",
    },
  },
  {
    keywords: ["fire safety", "emergency response training"],
    guidance: {
      issueLabel: "practical fire safety and evacuation drills",
      action:
        "Conduct practical fire evacuation drills and extinguisher briefings beyond classroom sessions, tracking team participation.",
    },
  },
  {
    keywords: ["posh", "prevention of sexual harassment"],
    guidance: {
      issueLabel: "interactive POSH awareness sessions",
      action:
        "Run mandatory interactive POSH awareness and annual refresher sessions for staff instead of policy circulation alone.",
    },
  },
  {
    keywords: ["role of the internal committee", "how to approach its members"],
    guidance: {
      issueLabel: "ICC roles and member contact details",
      action:
        "Display ICC member names, direct contacts, and complaint scope across workplace boards, intranet, and onboarding.",
    },
  },
  {
    keywords: ["stress management", "mental wellbeing support"],
    guidance: {
      issueLabel: "stress management and wellbeing support",
      action:
        "Promote stress management sessions and confidential counselling resources with clear access instructions for all staff.",
    },
  },
  {
    keywords: ["ergonomics", "workplace wellness"],
    guidance: {
      issueLabel: "ergonomics and workstation wellness",
      action:
        "Provide workstation ergonomics checklists and short wellness briefings tailored to employees' daily work setups.",
    },
  },
];

export function resolveQuestionGuidance(
  questionText: string,
  pillarTitle: string
): QuestionGuidance {
  const lower = questionText.toLowerCase();
  for (const rule of TOPIC_GUIDANCE_RULES) {
    if (rule.keywords.some((kw) => lower.includes(kw))) {
      return rule.guidance;
    }
  }
  const cleanTopic = questionText.replace(/\?+$/, "").trim();
  return {
    issueLabel: cleanTopic.length > 48 ? `${pillarTitle.toLowerCase()} awareness` : cleanTopic.toLowerCase(),
    action: `Address gaps on "${cleanTopic}" through targeted team briefings and clear workplace guidance.`,
  };
}

export function buildConciseImprovementAction(params: {
  topics: readonly string[];
  singleAction?: string;
  pillarTitle: string;
}): string {
  const uniqueTopics = Array.from(
    new Set(params.topics.map((t) => t.trim().replace(/\.+$/, "")).filter(Boolean))
  );

  if (uniqueTopics.length === 0) {
    return `Reinforce ${params.pillarTitle} standards through targeted briefings and follow-up awareness checks.`;
  }

  if (uniqueTopics.length === 1) {
    if (params.singleAction?.trim()) {
      return params.singleAction.trim();
    }
    return `Clarify ${uniqueTopics[0]} through targeted team briefings and accessible workplace guidance.`;
  }

  if (uniqueTopics.length === 2) {
    return `Clarify ${uniqueTopics[0]}. Reinforce ${uniqueTopics[1]} through regular awareness briefings and refresher checks.`;
  }

  return `Clarify ${uniqueTopics[0]}. Reinforce ${uniqueTopics[1]} and ${uniqueTopics[2]} through regular awareness sessions.`;
}

export function getMaintainRecommendation(pillarKey: string, title: string, avgScore: number): string {
  switch (pillarKey) {
    case "emergency":
      return `Meets the ${SURVEY_PASS_THRESHOLD}% benchmark (${avgScore}%). Continue quarterly evacuation drills and keep emergency contact rosters current.`;
    case "reporting":
      return `Meets the ${SURVEY_PASS_THRESHOLD}% benchmark (${avgScore}%). Sustain anonymous channel trust with onboarding reminders and resolution updates.`;
    case "response":
      return `Meets the ${SURVEY_PASS_THRESHOLD}% benchmark (${avgScore}%). Maintain annual safety refreshers and regular manager-ICC briefings.`;
    case "training":
      return `Meets the ${SURVEY_PASS_THRESHOLD}% benchmark (${avgScore}%). Sustain scheduled CPR/First Aid, fire drills, POSH, and ergonomics sessions.`;
    default:
      return `Meets the ${SURVEY_PASS_THRESHOLD}% benchmark (${avgScore}%). Continue periodic briefings and refreshers for ${title}.`;
  }
}

function findMatchedAnswer(
  q: ImprovementPlanQuestionInput,
  rawAnswers: readonly ImprovementPlanSubmissionAnswerInput[]
) {
  return rawAnswers.find(
    (a) =>
      a.question_id === q.id ||
      (a.question_id === null &&
        a.question_text === q.question_text &&
        a.question_type === q.question_type)
  );
}

export function generateSurveyImprovementPlan(params: {
  questions: readonly ImprovementPlanQuestionInput[];
  completedSubmissions: readonly ImprovementPlanSubmissionInput[];
  organisationAverage: number | null;
  organisationPassed: boolean | null;
  passThreshold?: number;
  generatedAt?: string;
}): SurveyImprovementPlan {
  const passThreshold = params.passThreshold ?? SURVEY_PASS_THRESHOLD;
  const generatedAt = params.generatedAt ?? new Date().toISOString();
  const completedSubmissions = params.completedSubmissions.filter((s) => s.isComplete);
  const completedCount = completedSubmissions.length;

  if (completedCount === 0) {
    return {
      hasCompletedResponses: false,
      completedResponsesCount: 0,
      organisationAverage: params.organisationAverage,
      organisationPassed: params.organisationPassed,
      passThreshold,
      overallPriority: null,
      overallPriorityLabel: null,
      overallBandInterpretation: null,
      overallSummary:
        "Improvement recommendations will appear automatically once at least one completed employee survey response is submitted.",
      emptyStateMessage:
        "No completed employee responses are available yet for this scope, so the Company Improvement Plan cannot be generated.",
      generatedAt,
      pillars: [],
    };
  }

  const pillarGroups = groupSurveyQuestionsByPillar(params.questions);
  const weightByKey = new Map<string, number>(
    SURVEY_ACTIVE_PILLARS.map((p) => [p.key, p.weightPercent])
  );

  const builtPillars: PillarImprovementPlan[] = pillarGroups.map((group, pillarIdx) => {
    const pillarNumber = pillarIdx + 1;
    const pillarScores = completedSubmissions
      .map((s) => s.pillarScores.find((p) => p.key === group.key)?.avgScore)
      .filter((v): v is number => typeof v === "number");

    // Fallback to unweighted average across numeric question averages if custom survey has non-4-option questions
    const questionGaps: QuestionGapItem[] = [];
    const scorableQuestionAvgs: number[] = [];

    for (const { question: q, globalNumber } of group.questions) {
      let scoreSum = 0;
      let answeredCount = 0;
      let lowAwarenessCount = 0; // ranked <= 50 pts, rating <= 3, or yes_no = "No"
      let partialAwarenessCount = 0; // ranked = 75 pts

      for (const sub of completedSubmissions) {
        const ans = findMatchedAnswer(q, sub.rawAnswers);
        if (!ans) continue;

        if (q.question_type === "multiple_choice") {
          const pts = resolveMultipleChoiceAnswerScore({
            question: q,
            selectedOption: ans.selected_option,
            snapshotItem: findMatchingSnapshotItem(q, sub.questionsSnapshot),
          });
          if (pts !== null) {
            scoreSum += pts;
            answeredCount++;
            if (pts <= 50) lowAwarenessCount++;
            else if (pts < 100) partialAwarenessCount++;
          }
        } else if (q.question_type === "rating") {
          if (typeof ans.rating_value === "number" && ans.rating_value >= 1 && ans.rating_value <= 5) {
            scoreSum += (ans.rating_value / 5) * 100;
            answeredCount++;
            if (ans.rating_value <= 2) lowAwarenessCount++;
            else if (ans.rating_value === 3) partialAwarenessCount++;
          }
        } else if (q.question_type === "yes_no" && ans.selected_option) {
          const isYes = ans.selected_option.trim().toLowerCase() === "yes";
          scoreSum += isYes ? 100 : 25;
          answeredCount++;
          if (!isYes) lowAwarenessCount++;
        }
      }

      if (answeredCount === 0) continue;

      const qAvg = roundSurveyScore(scoreSum / answeredCount);
      scorableQuestionAvgs.push(qAvg);

      // Flag only questions below the official passing criterion (< 70%) based on actual responses
      if (qAvg < passThreshold) {
        const qPriority = getImprovementPriority(qAvg);
        const guidance = resolveQuestionGuidance(q.question_text, group.title);
        const affectedCount =
          lowAwarenessCount > 0 ? lowAwarenessCount : partialAwarenessCount;
        const affectedPercent = Math.round((affectedCount / answeredCount) * 100);

        const gapSummary =
          lowAwarenessCount > 0
            ? `Scored ${qAvg}% across ${answeredCount} completed response${answeredCount === 1 ? "" : "s"}; ${lowAwarenessCount} of ${answeredCount} (${affectedPercent}%) indicated low or absent awareness regarding ${guidance.issueLabel}.`
            : `Scored ${qAvg}% across ${answeredCount} completed response${answeredCount === 1 ? "" : "s"}; ${partialAwarenessCount} of ${answeredCount} (${affectedPercent}%) indicated only partial awareness regarding ${guidance.issueLabel}.`;

        questionGaps.push({
          questionId: q.id,
          questionNumber: globalNumber,
          questionText: q.question_text,
          avgScore: qAvg,
          answeredCount,
          lowAwarenessCount: affectedCount,
          lowAwarenessPercent: affectedPercent,
          priority: qPriority.priority,
          priorityLabel: qPriority.label,
          gapSummary,
          recommendedAction: guidance.action,
        });
      }
    }

    const pillarAvgScore =
      pillarScores.length > 0
        ? roundSurveyScore(
            pillarScores.reduce((acc, v) => acc + v, 0) / pillarScores.length
          )
        : scorableQuestionAvgs.length > 0
          ? roundSurveyScore(
              scorableQuestionAvgs.reduce((acc, v) => acc + v, 0) /
                scorableQuestionAvgs.length
            )
          : null;

    // Order identified gaps from lowest score (highest severity) to highest
    questionGaps.sort((a, b) => a.avgScore - b.avgScore || a.questionNumber - b.questionNumber);

    const priorityScore = pillarAvgScore ?? 100;
    const priorityMeta = getImprovementPriority(priorityScore);

    let summary: string;
    if (pillarAvgScore === null) {
      summary = `${group.title} contains open-ended feedback without numeric scores.`;
    } else if (questionGaps.length === 0 && pillarAvgScore >= passThreshold) {
      summary = `${group.title} scored ${pillarAvgScore}% across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, meeting the ${passThreshold}% benchmark.`;
    } else if (questionGaps.length === 0) {
      summary = `${group.title} averaged ${pillarAvgScore}% across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, below the ${passThreshold}% benchmark.`;
    } else {
      const topGapNums = questionGaps
        .slice(0, 3)
        .map((g) => `Q${g.questionNumber} (${g.avgScore}%)`)
        .join(", ");
      summary = `${group.title} averaged ${pillarAvgScore}% across ${completedCount} completed response${completedCount === 1 ? "" : "s"}. ${questionGaps.length} of ${group.questions.length} question${group.questions.length === 1 ? "" : "s"} scored below ${passThreshold}%, led by ${topGapNums}.`;
    }

    const recommendedActions: PillarRecommendedAction[] =
      questionGaps.length > 0
        ? questionGaps.map((g) => ({
            priority: g.priority,
            priorityLabel: g.priorityLabel,
            sourceQuestionNumber: g.questionNumber,
            action: g.recommendedAction,
          }))
        : pillarAvgScore !== null
          ? [
              {
                priority: "maintain",
                priorityLabel: "Maintain",
                sourceQuestionNumber: null,
                action: getMaintainRecommendation(group.key, group.title, pillarAvgScore),
              },
            ]
          : [];

    return {
      pillarNumber,
      key: group.key,
      title: group.title,
      avgScore: pillarAvgScore,
      weightPercent: weightByKey.get(group.key) ?? 0,
      questionCount: group.questions.length,
      priority: priorityMeta.priority,
      priorityLabel: priorityMeta.label,
      bandInterpretation: priorityMeta.interpretation,
      summary,
      gaps: questionGaps,
      recommendedActions,
    };
  });

  // Sort pillars from most urgent (lowest score / highest priority) to strongest
  const sortedPillars = [...builtPillars].sort((a, b) => {
    const rankDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (rankDiff !== 0) return rankDiff;
    const scoreA = a.avgScore ?? 999;
    const scoreB = b.avgScore ?? 999;
    if (scoreA !== scoreB) return scoreA - scoreB;
    return a.pillarNumber - b.pillarNumber;
  });

  const scoredPillars = sortedPillars.filter(
    (p): p is PillarImprovementPlan & { avgScore: number } => p.avgScore !== null
  );

  const effectiveOverallScore =
    params.organisationAverage ??
    (scoredPillars.length > 0
      ? roundSurveyScore(
          scoredPillars.reduce((acc, p) => acc + p.avgScore, 0) / scoredPillars.length
        )
      : null);

  const overallPriorityMeta =
    effectiveOverallScore !== null
      ? getImprovementPriority(effectiveOverallScore)
      : null;

  const focusPillars = sortedPillars.filter(
    (p) => p.avgScore !== null && p.avgScore < passThreshold
  );
  const strongestPillar =
    scoredPillars.length > 0 ? scoredPillars[scoredPillars.length - 1] : null;
  const weakestPillar = scoredPillars.length > 0 ? scoredPillars[0] : null;

  let overallSummary: string;
  if (effectiveOverallScore === null) {
    overallSummary = `Analysed ${completedCount} completed employee response${completedCount === 1 ? "" : "s"}. Review individual question responses for qualitative improvement opportunities.`;
  } else if (focusPillars.length === 0 && params.organisationPassed !== false) {
    overallSummary = `Across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, overall awareness is ${effectiveOverallScore}%. All four pillars scored ${passThreshold}% or above; maintain readiness with periodic refreshers.`;
  } else {
    const prioritySource = focusPillars.length > 0 ? focusPillars : scoredPillars;
    const priorityNames = prioritySource
      .slice(0, 2)
      .map((p) => `${p.title} (${p.avgScore}%)`)
      .join(" and ");
    const passPhrase =
      params.organisationPassed === true
        ? `passes the ${passThreshold}% benchmark`
        : params.organisationPassed === false
          ? `does not pass the ${passThreshold}% benchmark`
          : `reflects current completed responses`;
    const strongestPhrase =
      strongestPillar && strongestPillar.key !== weakestPillar?.key
        ? ` ${strongestPillar.title} is strongest at ${strongestPillar.avgScore}%.`
        : "";
    overallSummary = `Across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, the organisation awareness score is ${effectiveOverallScore}% (${passPhrase}). Improvement focus should target ${priorityNames}.${strongestPhrase}`;
  }

  return {
    hasCompletedResponses: true,
    completedResponsesCount: completedCount,
    organisationAverage: params.organisationAverage,
    organisationPassed: params.organisationPassed,
    passThreshold,
    overallPriority: overallPriorityMeta?.priority ?? null,
    overallPriorityLabel: overallPriorityMeta?.label ?? null,
    overallBandInterpretation: overallPriorityMeta?.interpretation ?? null,
    overallSummary,
    emptyStateMessage: null,
    generatedAt,
    pillars: sortedPillars,
  };
}
