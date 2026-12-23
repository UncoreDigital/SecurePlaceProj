import {
  EmployeePillarScore,
  SURVEY_ACTIVE_PILLARS,
  SURVEY_PASS_THRESHOLD,
  getRankedOptionScore,
  groupSurveyQuestionsByPillar,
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
      label: "Critical",
      interpretation: "Critical improvement needed (below 50%)",
    };
  }
  if (score < 70) {
    return {
      priority: "high",
      label: "High",
      interpretation: "Needs improvement (50%–69.99%)",
    };
  }
  if (score < 85) {
    return {
      priority: "medium",
      label: "Moderate",
      interpretation: "Moderate awareness; improvement recommended (70%–84.99%)",
    };
  }
  return {
    priority: "maintain",
    label: "Maintain",
    interpretation: "Strong awareness; maintain and reinforce (85% and above)",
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
      issueLabel: "unclear complaint submission channels and escalation steps",
      action:
        "Publish clear step-by-step complaint reporting channels (portal link, dedicated email, HR, and committee contacts) across onboarding kits, intranet pages, and visible notice boards.",
    },
  },
  {
    keywords: ["emergency assembly point", "assembly point"],
    guidance: {
      issueLabel: "unfamiliarity with the exact emergency assembly point",
      action:
        "Post updated floor evacuation maps highlighting the designated assembly point, install clear exit route signage, and physically walk employees to the assembly area during drills.",
    },
  },
  {
    keywords: ["emergency contact numbers", "local emergency services"],
    guidance: {
      issueLabel: "difficulty locating workplace and local emergency contact numbers",
      action:
        "Display a standardized emergency contact card (internal safety officers, first aiders, fire, ambulance, and police numbers) at work bays, exits, reception desks, and digital employee directories.",
    },
  },
  {
    keywords: ["trained emergency responders", "emergency responders"],
    guidance: {
      issueLabel: "low visibility of trained emergency responders on shifts",
      action:
        "Maintain and display an up-to-date shift-wise roster of certified fire wardens and first responders with photos and contact details in each work zone, and introduce them during team briefings.",
    },
  },
  {
    keywords: ["without revealing your identity", "report anonymously"],
    guidance: {
      issueLabel: "lack of clarity on how to report concerns anonymously",
      action:
        "Communicate the anonymous reporting mechanism clearly, demonstrate how reporter identity is protected, and verify employees can submit concerns without routing through supervisors.",
    },
  },
  {
    keywords: ["appropriate committee", "without going through your line manager"],
    guidance: {
      issueLabel: "uncertainty around direct reporting without manager approval",
      action:
        "Explicitly reinforce in staff communications and policy posters that employees may escalate safety or harassment concerns directly to the designated committee without prior line-manager sign-off.",
    },
  },
  {
    keywords: ["what happens after you submit", "submit a workplace concern"],
    guidance: {
      issueLabel: "unclear post-reporting follow-up workflow and response timelines",
      action:
        "Document and share a transparent complaint-handling timeline covering acknowledgement SLAs, review stages, confidentiality protections, and expected closure updates.",
    },
  },
  {
    keywords: ["actions or improvements taken", "after employees report"],
    guidance: {
      issueLabel: "limited communication on corrective actions taken after reports",
      action:
        "Share regular anonymized safety & concern resolution updates (such as quarterly 'You Said, We Did' bulletins) so employees see tangible improvements resulting from reported feedback.",
    },
  },
  {
    keywords: ["within the last 12 months", "completed workplace safety training"],
    guidance: {
      issueLabel: "gaps in annual workplace safety training completion within 12 months",
      action:
        "Establish an annual safety training calendar with automated completion tracking by location and enroll all employees overdue beyond 12 months.",
    },
  },
  {
    keywords: ["role-specific training", "internal committee (icc) members receive"],
    guidance: {
      issueLabel: "low awareness of manager and ICC role-specific prevention training",
      action:
        "Deliver mandatory role-specific harassment prevention workshops for managers and ICC members, and communicate those governance responsibilities during company-wide awareness briefings.",
    },
  },
  {
    keywords: ["cpr and first aid", "first aid training"],
    guidance: {
      issueLabel: "insufficient CPR and First Aid training and refresher coverage",
      action:
        "Schedule certified CPR and First Aid practical training plus periodic refreshers across all shifts so adequate trained personnel cover every work area.",
    },
  },
  {
    keywords: ["fire safety", "emergency response training"],
    guidance: {
      issueLabel: "lack of practical Fire Safety and emergency drill readiness",
      action:
        "Conduct hands-on Fire Safety and evacuation drills (beyond classroom briefings), test alarm/extinguisher familiarity, and record participation across teams.",
    },
  },
  {
    keywords: ["posh", "prevention of sexual harassment"],
    guidance: {
      issueLabel: "gaps in interactive POSH awareness and refresher sessions",
      action:
        "Run mandatory interactive POSH awareness and annual refresher sessions for all staff rather than relying solely on circulating written policy PDFs.",
    },
  },
  {
    keywords: ["role of the internal committee", "how to approach its members"],
    guidance: {
      issueLabel: "uncertainty on the ICC's role and how to contact its members",
      action:
        "Prominently display ICC member names, direct email/phone contacts, and their mandate across workplace notice boards, intranet portals, and onboarding sessions.",
    },
  },
  {
    keywords: ["stress management", "mental wellbeing support"],
    guidance: {
      issueLabel: "low awareness of mental wellbeing and stress support resources",
      action:
        "Actively promote stress management sessions, confidential counseling/EAP channels, and clear instructions on how employees can access support without stigma.",
    },
  },
  {
    keywords: ["ergonomics", "workplace wellness"],
    guidance: {
      issueLabel: "limited guidance on ergonomics and workstation wellness",
      action:
        "Provide practical workstation ergonomics assessments, setup checklists, and short wellness sessions tailored to employees' daily work environments.",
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
  return {
    issueLabel: `lower employee awareness in ${pillarTitle}`,
    action: `Review procedures and conduct targeted team briefings covering "${questionText.replace(/\?+$/, "")}" so all employees understand expectations and next steps.`,
  };
}

export function getMaintainRecommendation(pillarKey: string, title: string, avgScore: number): string {
  switch (pillarKey) {
    case "emergency":
      return `Emergency Preparedness scored ${avgScore}% across completed responses. Continue quarterly evacuation drills, keep emergency contact rosters current, and reinforce assembly point briefings for new joiners.`;
    case "reporting":
      return `Speak-up & Reporting scored ${avgScore}% across completed responses. Sustain anonymous channel trust by continuing regular updates on resolved concerns and onboarding reminders on direct reporting rights.`;
    case "response":
      return `Response & Awareness scored ${avgScore}% across completed responses. Maintain annual training refreshers and keep managers and ICC governance updates part of scheduled briefings.`;
    case "training":
      return `Training & Drill Readiness scored ${avgScore}% across completed responses. Maintain certified CPR/First Aid, Fire Safety drills, POSH refreshers, ergonomics, and wellbeing sessions on an ongoing schedule.`;
    default:
      return `${title} scored ${avgScore}% across completed responses. Continue periodic briefings and refresher checks to sustain strong awareness.`;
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
          const pts = getRankedOptionScore(q.options, ans.selected_option);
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

      // Flag only questions with room for improvement (< 85%) based on actual responses
      if (qAvg < 85) {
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
      summary = `${group.title} currently contains non-scored open-ended feedback without numeric awareness gaps.`;
    } else if (questionGaps.length === 0) {
      summary = `${group.title} achieved ${pillarAvgScore}% across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, indicating strong employee awareness with no critical question-level gaps.`;
    } else {
      const topGapNums = questionGaps
        .slice(0, 3)
        .map((g) => `Q${g.questionNumber} (${g.avgScore}%)`)
        .join(", ");
      summary = `${group.title} averaged ${pillarAvgScore}% across ${completedCount} completed response${completedCount === 1 ? "" : "s"}. ${questionGaps.length} of ${group.questions.length} question${group.questions.length === 1 ? "" : "s"} scored below 85%, led by ${topGapNums}.`;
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
    (p) => p.avgScore !== null && p.avgScore < 85
  );
  const strongestPillar =
    scoredPillars.length > 0 ? scoredPillars[scoredPillars.length - 1] : null;
  const weakestPillar = scoredPillars.length > 0 ? scoredPillars[0] : null;

  let overallSummary: string;
  if (effectiveOverallScore === null) {
    overallSummary = `Analysed ${completedCount} completed employee response${completedCount === 1 ? "" : "s"}. Review individual question responses for qualitative improvement opportunities.`;
  } else if (focusPillars.length === 0) {
    overallSummary = `Across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, overall awareness is strong at ${effectiveOverallScore}%. All four safety pillars scored 85% or above; continue periodic refreshers and drills to sustain readiness.`;
  } else {
    const priorityNames = focusPillars
      .slice(0, 2)
      .map((p) => `${p.title} (${p.avgScore}%)`)
      .join(" and ");
    const passPhrase =
      params.organisationPassed === true
        ? `meets the organisation passing benchmark (>=${passThreshold}%)`
        : params.organisationPassed === false
          ? `is currently below the organisation passing benchmark (>=${passThreshold}%)`
          : `reflects current completed responses`;
    const strongestPhrase =
      strongestPillar && strongestPillar.key !== weakestPillar?.key
        ? ` ${strongestPillar.title} is currently strongest at ${strongestPillar.avgScore}%.`
        : "";
    overallSummary = `Across ${completedCount} completed response${completedCount === 1 ? "" : "s"}, the organisation awareness score is ${effectiveOverallScore}%, which ${passPhrase}. Primary improvement focus should target ${priorityNames}.${strongestPhrase}`;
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
