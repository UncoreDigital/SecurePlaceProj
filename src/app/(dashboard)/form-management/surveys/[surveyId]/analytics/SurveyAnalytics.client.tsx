"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ArrowLeft,
  ChartBar,
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  MessageSquare,
  Pencil,
  Search,
  ShieldAlert,
  Star,
  ThumbsUp,
  TriangleAlert,
  Users,
} from "lucide-react";
import { RATING_LABELS, SurveyQuestionType } from "@/lib/survey-defaults";
import type {
  ImprovementPriority,
  SurveyImprovementPlan,
} from "@/lib/survey-improvement-plan";
import type { UserRole } from "@/lib/auth-utils";

interface FirmOption {
  id: string;
  name: string;
}

interface RatingQuestionAnalytic {
  questionId: string;
  questionText: string;
  questionType: "rating";
  isRequired: boolean;
  pillarKey: string | null;
  pillarTitle: string | null;
  totalAnswered: number;
  avgRating: number | null;
  avgScore: null;
  distribution: { rating: number; count: number; percentage: number }[];
}

interface OptionQuestionAnalytic {
  questionId: string;
  questionText: string;
  questionType: "multiple_choice" | "yes_no";
  isRequired: boolean;
  pillarKey: string | null;
  pillarTitle: string | null;
  totalAnswered: number;
  avgScore: number | null;
  options: {
    option: string;
    count: number;
    percentage: number;
    points: number | null;
  }[];
}

interface WrittenResponseItem {
  id: string;
  text: string;
  employeeName: string;
  firmName: string;
  submittedAt: string;
}

interface TextQuestionAnalytic {
  questionId: string;
  questionText: string;
  questionType: "text";
  isRequired: boolean;
  pillarKey: string | null;
  pillarTitle: string | null;
  totalAnswered: number;
  avgScore: null;
  writtenResponses: WrittenResponseItem[];
}

type QuestionAnalytic =
  | RatingQuestionAnalytic
  | OptionQuestionAnalytic
  | TextQuestionAnalytic;

interface SubmissionAnswerSnapshot {
  questionId: string | null;
  questionText: string;
  questionType: SurveyQuestionType;
  ratingValue: number | null;
  selectedOption: string | null;
  textAnswer: string | null;
  answerScore?: number | null;
}

interface EmployeePillarScoreItem {
  key: string;
  title: string;
  weightPercent: number;
  questionCount: number;
  answeredCount: number;
  scoredCount: number;
  avgScore: number | null;
}

interface PillarAverageSummary {
  key: string;
  title: string;
  weightPercent: number;
  questionCount: number;
  completedCount: number;
  avgScore: number | null;
}

interface SubmissionItem {
  id: string;
  employeeName: string;
  employeeEmail: string | null;
  firmId: string;
  firmName: string;
  locationName: string | null;
  submittedAt: string;
  isComplete: boolean;
  overallScore: number | null;
  pillarScores: EmployeePillarScoreItem[];
  answers: SubmissionAnswerSnapshot[];
}

interface SurveyAnalyticsPayload {
  surveyId: string;
  title: string;
  description: string | null;
  status: "draft" | "published";
  safetyClassTitle: string | null;
  totalResponses: number;
  completedResponsesCount: number;
  incompleteResponsesCount: number;
  hasRankedScoring: boolean;
  pillarWeightsConfigured: boolean;
  organisationAverage: number | null;
  organisationPassed: boolean | null;
  passThreshold: number;
  pillarAverages: PillarAverageSummary[];
  improvementPlan?: SurveyImprovementPlan;
  overallAvgRating: number | null;
  positiveSatisfactionPercent: number | null;
  yesRatePercent: number | null;
  questionAnalytics: QuestionAnalytic[];
  submissions: SubmissionItem[];
}

const PRIORITY_STYLES: Record<
  ImprovementPriority,
  { badge: string; border: string; bg: string }
> = {
  critical: {
    badge: "bg-red-100 text-red-800 hover:bg-red-100",
    border: "border-red-200",
    bg: "bg-red-50/40",
  },
  high: {
    badge: "bg-orange-100 text-orange-800 hover:bg-orange-100",
    border: "border-orange-200",
    bg: "bg-orange-50/40",
  },
  medium: {
    badge: "bg-amber-100 text-amber-800 hover:bg-amber-100",
    border: "border-amber-200",
    bg: "bg-amber-50/40",
  },
  maintain: {
    badge: "bg-green-100 text-green-800 hover:bg-green-100",
    border: "border-green-200",
    bg: "bg-green-50/40",
  },
};

function PriorityIcon({ priority }: { priority: ImprovementPriority | null }) {
  if (priority === "critical") return <ShieldAlert className="h-4 w-4 text-red-600" />;
  if (priority === "high" || priority === "medium") {
    return <TriangleAlert className="h-4 w-4 text-amber-600" />;
  }
  return <Check className="h-4 w-4 text-green-600" />;
}

const PAGE_SIZE = 10;

export default function SurveyAnalyticsClient({
  surveyId,
  userRole,
  defaultFirmId,
  defaultLocationId,
  firms,
}: {
  surveyId: string;
  userRole: UserRole;
  defaultFirmId: string | null;
  defaultLocationId: string | null;
  firms: FirmOption[];
}) {
  const [selectedFirmId, setSelectedFirmId] = useState<string>(
    userRole === "super_admin" ? "" : defaultFirmId ?? ""
  );
  const [data, setData] = useState<SurveyAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<"summary" | "responses">("summary");
  const [improvementPlanExpanded, setImprovementPlanExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedSubmission, setSelectedSubmission] = useState<SubmissionItem | null>(
    null
  );

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (userRole === "super_admin" && selectedFirmId) {
        params.set("firmId", selectedFirmId);
      } else if (defaultFirmId) {
        params.set("firmId", defaultFirmId);
      }
      if (defaultLocationId) {
        params.set("locationId", defaultLocationId);
      }

      const qs = params.toString();
      const res = await fetch(
        `/api/surveys/${surveyId}/analytics${qs ? `?${qs}` : ""}`
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error || "Failed to load survey analytics.");
        return;
      }
      setData(json);
    } catch {
      setErrorMsg("Network error while loading survey analytics.");
    } finally {
      setLoading(false);
    }
  }, [surveyId, userRole, selectedFirmId, defaultFirmId, defaultLocationId]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const filteredSubmissions = useMemo(() => {
    const list = data?.submissions ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.employeeName.toLowerCase().includes(q) ||
        (s.employeeEmail ?? "").toLowerCase().includes(q) ||
        s.firmName.toLowerCase().includes(q) ||
        (s.locationName ?? "").toLowerCase().includes(q)
    );
  }, [data, search]);

  const totalPages = Math.max(1, Math.ceil(filteredSubmissions.length / PAGE_SIZE));
  const paginatedSubmissions = filteredSubmissions.slice(
    (page - 1) * PAGE_SIZE,
    page * PAGE_SIZE
  );

  const exportQuerySuffix = useMemo(() => {
    const params = new URLSearchParams();
    if (userRole === "super_admin" && selectedFirmId) {
      params.set("firmId", selectedFirmId);
    } else if (defaultFirmId) {
      params.set("firmId", defaultFirmId);
    }
    if (defaultLocationId) {
      params.set("locationId", defaultLocationId);
    }
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  }, [userRole, selectedFirmId, defaultFirmId, defaultLocationId]);

  const exportUrl = `/api/surveys/${surveyId}/export${exportQuerySuffix}`;
  const pdfExportUrl = `/api/surveys/${surveyId}/export/pdf${exportQuerySuffix}`;
  const getEmployeeExcelUrl = (responseId: string) =>
    `/api/surveys/${surveyId}/responses/${responseId}/export${exportQuerySuffix}`;
  const getEmployeePdfUrl = (responseId: string) =>
    `/api/surveys/${surveyId}/responses/${responseId}/pdf${exportQuerySuffix}`;

  const backHref =
    userRole === "super_admin"
      ? "/form-management?tab=surveys"
      : "/form-analytics";

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <nav className="text-sm text-gray-500 mb-1 flex items-center gap-1.5">
            <Link href={backHref} className="hover:text-brand-blue">
              {userRole === "super_admin" ? "Forms & Surveys" : "Form Analytics"}
            </Link>
            <span>&gt;</span>
            <span>Survey Responses &amp; Analytics</span>
          </nav>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold text-brand-blue">
              {data?.title ?? "Survey Analytics"}
            </h1>
            {data?.status && (
              <Badge
                variant="secondary"
                className={
                  data.status === "published"
                    ? "bg-green-100 text-green-800"
                    : "bg-amber-100 text-amber-800"
                }
              >
                {data.status === "published" ? "Published" : "Draft"}
              </Badge>
            )}
            {data?.safetyClassTitle && (
              <Badge variant="outline" className="font-normal">
                Session: {data.safetyClassTitle}
              </Badge>
            )}
          </div>
          {data?.description && (
            <p className="text-sm text-gray-600 mt-1 max-w-3xl">{data.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={backHref}>
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1.5" /> Back
            </Button>
          </Link>

          {userRole === "super_admin" && (
            <>
              <select
                aria-label="Filter by company"
                value={selectedFirmId}
                onChange={(e) => {
                  setSelectedFirmId(e.target.value);
                  setPage(1);
                }}
                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">All Companies</option>
                {firms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>

              <Link href={`/form-management/surveys/${surveyId}`}>
                <Button variant="outline" size="sm">
                  <Pencil className="h-4 w-4 mr-1.5" /> Edit Survey
                </Button>
              </Link>
            </>
          )}

          <a href={exportUrl}>
            <Button
              size="sm"
              className="bg-brand-blue hover:bg-brand-blue/90 text-white"
              disabled={!data || data.totalResponses === 0}
            >
              <Download className="h-4 w-4 mr-1.5" /> Export Excel
            </Button>
          </a>

          {data ? (
            <a href={pdfExportUrl}>
              <Button
                variant="outline"
                size="sm"
                className="border-brand-blue/30 text-brand-blue hover:bg-blue-50"
              >
                <FileText className="h-4 w-4 mr-1.5" /> Download PDF
              </Button>
            </a>
          ) : (
            <Button variant="outline" size="sm" disabled>
              <FileText className="h-4 w-4 mr-1.5" /> Download PDF
            </Button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          {errorMsg}
        </div>
      )}

      {loading && !data ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-gray-500">
            Loading survey analytics...
          </CardContent>
        </Card>
      ) : data ? (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardContent className="pt-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-gray-500 uppercase">
                    Completed Responses
                  </p>
                  <p className="text-3xl font-bold text-gray-900 mt-1">
                    {data.completedResponsesCount}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {data.totalResponses} total
                    {data.incompleteResponsesCount > 0
                      ? ` · ${data.incompleteResponsesCount} incomplete excluded`
                      : ""}
                  </p>
                </div>
                <div className="h-10 w-10 rounded-full bg-blue-50 flex items-center justify-center text-brand-blue">
                  <Users className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            {data.overallAvgRating !== null ? (
              <Card>
                <CardContent className="pt-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-gray-500 uppercase">
                      Overall Rating
                    </p>
                    <p className="text-3xl font-bold text-gray-900 mt-1">
                      {`${data.overallAvgRating} / 5`}
                    </p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-amber-50 flex items-center justify-center text-amber-500">
                    <Star className="h-5 w-5 fill-amber-400" />
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="pt-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-gray-500 uppercase">
                      Scoring Scale
                    </p>
                    <p className="text-xl font-bold text-gray-900 mt-1">
                      100 / 75 / 50 / 25
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Option rank points
                    </p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-amber-50 flex items-center justify-center text-amber-500">
                    <Star className="h-5 w-5 fill-amber-400" />
                  </div>
                </CardContent>
              </Card>
            )}

            {data.positiveSatisfactionPercent !== null ? (
              <Card>
                <CardContent className="pt-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-gray-500 uppercase">
                      Positive Ratings (4–5★)
                    </p>
                    <p className="text-3xl font-bold text-green-700 mt-1">
                      {`${data.positiveSatisfactionPercent}%`}
                    </p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-green-50 flex items-center justify-center text-green-600">
                    <ThumbsUp className="h-5 w-5" />
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="pt-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-gray-500 uppercase">
                      Organisation Score
                    </p>
                    <p className="text-3xl font-bold text-brand-blue mt-1">
                      {data.organisationAverage !== null
                        ? `${data.organisationAverage}%`
                        : "—"}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Weighted average of completed responses
                    </p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-blue-50 flex items-center justify-center text-brand-blue">
                    <ThumbsUp className="h-5 w-5" />
                  </div>
                </CardContent>
              </Card>
            )}

            {data.yesRatePercent !== null ? (
              <Card>
                <CardContent className="pt-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-gray-500 uppercase">
                      Yes / Expectations Met
                    </p>
                    <p className="text-3xl font-bold text-brand-blue mt-1">
                      {`${data.yesRatePercent}%`}
                    </p>
                  </div>
                  <div className="h-10 w-10 rounded-full bg-blue-50 flex items-center justify-center text-brand-blue">
                    <Check className="h-5 w-5" />
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="pt-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-gray-500 uppercase">
                      Organisation Pass (&gt;={data.passThreshold}%)
                    </p>
                    <div className="mt-1.5">
                      {data.organisationPassed === true ? (
                        <Badge className="bg-green-100 text-green-800 hover:bg-green-100 text-base px-3 py-0.5">
                          PASS
                        </Badge>
                      ) : data.organisationPassed === false ? (
                        <Badge className="bg-red-100 text-red-800 hover:bg-red-100 text-base px-3 py-0.5">
                          NOT PASSED
                        </Badge>
                      ) : (
                        <span className="text-2xl font-bold text-gray-400">—</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Passes at {data.passThreshold}% or above
                    </p>
                  </div>
                  <div
                    className={`h-10 w-10 rounded-full flex items-center justify-center ${data.organisationPassed === true
                      ? "bg-green-50 text-green-600"
                      : data.organisationPassed === false
                        ? "bg-red-50 text-red-600"
                        : "bg-gray-100 text-gray-400"
                      }`}
                  >
                    <Check className="h-5 w-5" />
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Active Pillar Averages (Completed Responses Only) */}
          {data.hasRankedScoring && data.pillarAverages.length > 0 && (
            <Card className="border-brand-blue/20 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base text-brand-blue">
                    Pillar Awareness Averages (Completed Responses)
                  </CardTitle>
                  <Badge
                    variant="outline"
                    className="bg-blue-50 text-brand-blue border-brand-blue/20 font-normal"
                  >
                    Weighted total = 100%
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {data.pillarAverages.map((pillar, pIdx) => (
                  <div
                    key={pillar.key}
                    className="rounded-lg border bg-gray-50/70 p-3.5 space-y-1"
                  >
                    <p className="text-xs text-gray-500">
                      Pillar {pIdx + 1} · {pillar.questionCount} Qs ·{" "}
                      {pillar.weightPercent}% weight
                    </p>
                    <p className="text-sm font-semibold text-gray-900">
                      {pillar.title}
                    </p>
                    <p className="text-2xl font-bold text-brand-blue">
                      {pillar.avgScore !== null ? `${pillar.avgScore}%` : "—"}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Company Improvement Plan */}
          {data.improvementPlan && (
            <Card className="border-brand-blue/25 shadow-sm overflow-hidden">
              <CardHeader className="p-0 bg-blue-50/30">
                <button
                  type="button"
                  aria-expanded={improvementPlanExpanded}
                  onClick={() => setImprovementPlanExpanded((prev) => !prev)}
                  className="w-full px-6 py-4 flex items-center justify-between gap-2 text-left hover:bg-blue-50/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <ClipboardList className="h-5 w-5 text-brand-blue" />
                    <CardTitle className="text-lg text-brand-blue">
                      Company Improvement Plan
                    </CardTitle>
                  </div>
                  <ChevronDown
                    className={`h-5 w-5 text-brand-blue shrink-0 transition-transform duration-200 ${
                      improvementPlanExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </CardHeader>

              <div
                aria-hidden={!improvementPlanExpanded}
                className={`grid transition-all duration-200 ease-in-out ${
                  improvementPlanExpanded
                    ? "grid-rows-[1fr] opacity-100 border-t"
                    : "grid-rows-[0fr] opacity-0 pointer-events-none"
                }`}
              >
                <div className="overflow-hidden">
                  <CardContent className="pt-5 space-y-5">
                    {!data.improvementPlan.hasCompletedResponses ? (
                      <div className="rounded-lg border border-dashed bg-gray-50 p-5 text-sm text-gray-600">
                        <p className="font-medium text-gray-800 mb-1">
                          Improvement Plan Pending Completed Responses
                        </p>
                        <p>
                          {data.improvementPlan.emptyStateMessage ??
                            "No completed employee responses are available yet. The Company Improvement Plan will be generated automatically once completed responses are submitted."}
                        </p>
                      </div>
                    ) : (
                      <>
                        {data.improvementPlan.overallPriority &&
                          data.improvementPlan.overallPriorityLabel && (
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge
                                className={
                                  PRIORITY_STYLES[data.improvementPlan.overallPriority]
                                    .badge
                                }
                              >
                                <PriorityIcon
                                  priority={data.improvementPlan.overallPriority}
                                />
                                <span className="ml-1.5">
                                  {data.improvementPlan.overallPriorityLabel} Priority
                                </span>
                              </Badge>
                              {data.improvementPlan.overallBandInterpretation && (
                                <span className="text-xs text-gray-600">
                                  {data.improvementPlan.overallBandInterpretation}
                                </span>
                              )}
                            </div>
                          )}

                        {/* Overall Summary */}
                    <div
                      className={`rounded-lg border p-4 space-y-1.5 ${data.improvementPlan.overallPriority
                        ? `${PRIORITY_STYLES[data.improvementPlan.overallPriority].border} ${PRIORITY_STYLES[data.improvementPlan.overallPriority].bg}`
                        : "border-gray-200 bg-gray-50"
                        }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-gray-700">
                          Overall Summary ({data.improvementPlan.completedResponsesCount}{" "}
                          completed response
                          {data.improvementPlan.completedResponsesCount === 1
                            ? ""
                            : "s"}
                          )
                        </span>
                        {data.improvementPlan.organisationAverage !== null && (
                          <span className="text-xs font-semibold text-brand-blue">
                            Organisation Score:{" "}
                            {data.improvementPlan.organisationAverage}%
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-gray-800 leading-relaxed">
                        {data.improvementPlan.overallSummary}
                      </p>
                    </div>

                    {/* Pillar-wise Analysis */}
                    <div className="space-y-4">
                      {data.improvementPlan.pillars.map((pillar) => {
                        const style = PRIORITY_STYLES[pillar.priority];
                        return (
                          <div
                            key={pillar.key}
                            className={`rounded-lg border p-4 space-y-3 bg-white ${style.border}`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-xs text-gray-500">
                                  Pillar {pillar.pillarNumber} &middot;{" "}
                                  {pillar.questionCount} question
                                  {pillar.questionCount === 1 ? "" : "s"}
                                  {pillar.weightPercent > 0
                                    ? ` · ${pillar.weightPercent}% weight`
                                    : ""}
                                </p>
                                <h3 className="text-base font-semibold text-gray-900">
                                  {pillar.title}
                                </h3>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {pillar.avgScore !== null && (
                                  <Badge
                                    variant="outline"
                                    className="font-semibold text-brand-blue border-brand-blue/30"
                                  >
                                    {pillar.avgScore}%
                                  </Badge>
                                )}
                                <Badge className={style.badge}>
                                  {pillar.priorityLabel}
                                </Badge>
                              </div>
                            </div>

                            <p className="text-xs text-gray-500">
                              {pillar.bandInterpretation}
                            </p>
                            <p className="text-sm text-gray-700 leading-relaxed">
                              {pillar.summary}
                            </p>

                            {/* Identified Awareness Gaps */}
                            {pillar.gaps.length > 0 ? (
                              <div className="space-y-2 pt-1">
                                <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">
                                  Identified Awareness Gaps
                                </p>
                                <div className="space-y-2">
                                  {pillar.gaps.map((gap) => (
                                    <div
                                      key={gap.questionId}
                                      className="rounded-md border bg-gray-50/80 p-3 text-sm space-y-1"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-medium text-gray-900">
                                          Q{gap.questionNumber}. {gap.questionText}
                                        </span>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <Badge
                                            variant="outline"
                                            className="text-xs font-medium"
                                          >
                                            {gap.avgScore}%
                                          </Badge>
                                          <Badge
                                            className={`text-xs ${PRIORITY_STYLES[gap.priority].badge
                                              }`}
                                          >
                                            {gap.priorityLabel}
                                          </Badge>
                                        </div>
                                      </div>
                                      <p className="text-xs text-gray-600 leading-relaxed">
                                        {gap.gapSummary}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <div className="rounded-md border border-green-200 bg-green-50/50 px-3 py-2 text-xs text-green-800">
                                No question-level awareness gaps below 85% observed in
                                completed responses.
                              </div>
                            )}

                            {/* Recommended Improvement Actions */}
                            {pillar.recommendedActions.length > 0 && (
                              <div className="space-y-2 pt-1">
                                <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">
                                  Recommended Improvement Actions
                                </p>
                                <ul className="space-y-2">
                                  {pillar.recommendedActions.map((act, aIdx) => (
                                    <li
                                      key={`${pillar.key}-act-${aIdx}`}
                                      className="flex items-start gap-2.5 text-sm text-gray-800 rounded-md border border-gray-100 bg-gray-50/40 p-2.5"
                                    >
                                      <Badge
                                        className={`mt-0.5 shrink-0 text-[11px] ${PRIORITY_STYLES[act.priority].badge
                                          }`}
                                      >
                                        {act.priorityLabel}
                                      </Badge>
                                      <div className="leading-relaxed">
                                        {act.sourceQuestionNumber && (
                                          <span className="font-medium text-brand-blue mr-1.5">
                                            [Q{act.sourceQuestionNumber}]
                                          </span>
                                        )}
                                        <span>{act.action}</span>
                                      </div>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
                  </CardContent>
                </div>
              </div>
            </Card>
          )}

          {/* View Switcher */}
          <div className="flex items-center gap-2 border-b pb-3">
            <Button
              type="button"
              size="sm"
              variant={activeView === "summary" ? "default" : "outline"}
              className={
                activeView === "summary"
                  ? "bg-brand-blue hover:bg-brand-blue/90 text-white"
                  : ""
              }
              onClick={() => setActiveView("summary")}
            >
              <ChartBar className="h-4 w-4 mr-1.5" /> Question Summary &amp; Feedback
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeView === "responses" ? "default" : "outline"}
              className={
                activeView === "responses"
                  ? "bg-brand-blue hover:bg-brand-blue/90 text-white"
                  : ""
              }
              onClick={() => setActiveView("responses")}
            >
              <MessageSquare className="h-4 w-4 mr-1.5" /> Individual Responses (
              {data.submissions.length})
            </Button>
          </div>

          {activeView === "summary" ? (
            data.questionAnalytics.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-sm text-gray-500">
                  No survey questions found.
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {data.questionAnalytics.map((qa, idx) => (
                  <Card key={qa.questionId} className="shadow-sm">
                    <CardHeader className="pb-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <CardTitle className="text-base text-gray-900">
                          <span className="text-brand-blue mr-1.5">Q{idx + 1}.</span>
                          {qa.questionText}
                        </CardTitle>
                        <div className="flex flex-wrap items-center gap-2">
                          {qa.pillarTitle && (
                            <Badge variant="secondary" className="text-xs font-normal">
                              {qa.pillarTitle}
                            </Badge>
                          )}
                          <Badge variant="outline" className="text-xs font-normal">
                            {qa.totalAnswered} response
                            {qa.totalAnswered === 1 ? "" : "s"}
                          </Badge>
                          {qa.questionType === "rating" && qa.avgRating !== null && (
                            <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">
                              Avg: {qa.avgRating} / 5
                            </Badge>
                          )}
                          {qa.questionType === "multiple_choice" &&
                            qa.avgScore !== null && (
                              <Badge className="bg-blue-100 text-brand-blue hover:bg-blue-100">
                                Avg Score: {qa.avgScore}%
                              </Badge>
                            )}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {qa.questionType === "rating" && (
                        <div className="space-y-2.5">
                          {qa.distribution.map((row) => (
                            <div
                              key={row.rating}
                              className="flex items-center gap-3 text-sm"
                            >
                              <div className="w-32 shrink-0 flex items-center gap-1.5 text-gray-700">
                                <span className="font-medium">{row.rating}★</span>
                                <span className="text-xs text-gray-500">
                                  ({RATING_LABELS[row.rating]})
                                </span>
                              </div>
                              <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-brand-blue rounded-full transition-all"
                                  style={{ width: `${row.percentage}%` }}
                                />
                              </div>
                              <div className="w-20 text-right text-xs text-gray-600 shrink-0">
                                {row.count} ({row.percentage}%)
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {(qa.questionType === "multiple_choice" ||
                        qa.questionType === "yes_no") && (
                          <div className="space-y-2.5">
                            {qa.options.map((opt) => (
                              <div
                                key={opt.option}
                                className="flex items-center gap-3 text-sm"
                              >
                                <div className="w-56 shrink-0 font-medium text-gray-700 truncate flex items-center gap-1.5">
                                  <span className="truncate">{opt.option}</span>
                                  {opt.points !== null && (
                                    <span className="text-[11px] font-normal text-gray-500 shrink-0">
                                      ({opt.points} pts)
                                    </span>
                                  )}
                                </div>
                                <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-brand-blue rounded-full transition-all"
                                    style={{ width: `${opt.percentage}%` }}
                                  />
                                </div>
                                <div className="w-20 text-right text-xs text-gray-600 shrink-0">
                                  {opt.count} ({opt.percentage}%)
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                      {qa.questionType === "text" &&
                        (qa.writtenResponses.length === 0 ? (
                          <p className="text-sm text-gray-500 italic">
                            No written responses submitted yet.
                          </p>
                        ) : (
                          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                            {qa.writtenResponses.map((wr) => (
                              <div
                                key={wr.id}
                                className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-sm space-y-1"
                              >
                                <p className="text-gray-800 whitespace-pre-line">
                                  {wr.text}
                                </p>
                                <p className="text-xs text-gray-500">
                                  — {wr.employeeName} ({wr.firmName}) &middot;{" "}
                                  {new Date(wr.submittedAt).toLocaleDateString()}
                                </p>
                              </div>
                            ))}
                          </div>
                        ))}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )
          ) : (
            /* INDIVIDUAL RESPONSES TABLE */
            <Card>
              <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <CardTitle className="text-lg">
                  Individual Submissions ({filteredSubmissions.length})
                </CardTitle>
                <div className="relative w-full sm:w-72">
                  <Search className="h-4 w-4 text-gray-400 absolute left-3 top-2.5" />
                  <Input
                    placeholder="Search name, email, or company..."
                    className="pl-9"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {paginatedSubmissions.length === 0 ? (
                  <div className="py-10 text-center text-sm text-gray-500">
                    No matching survey responses found.
                  </div>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead>Company</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Overall Score</TableHead>
                          <TableHead>Pillar Scores</TableHead>
                          <TableHead>Submitted</TableHead>
                          <TableHead className="text-right">Details</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginatedSubmissions.map((sub) => (
                          <TableRow key={sub.id}>
                            <TableCell className="font-medium">
                              <div>{sub.employeeName}</div>
                              {sub.employeeEmail && (
                                <div className="text-xs text-gray-500 font-normal">
                                  {sub.employeeEmail}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <div>{sub.firmName}</div>
                              {sub.locationName && (
                                <div className="text-xs text-gray-500">
                                  {sub.locationName}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="secondary"
                                className={
                                  sub.isComplete
                                    ? "bg-green-100 text-green-800"
                                    : "bg-amber-100 text-amber-800"
                                }
                              >
                                {sub.isComplete ? "Completed" : "Incomplete"}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-semibold text-brand-blue">
                              {sub.overallScore !== null
                                ? `${sub.overallScore}%`
                                : "—"}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap gap-1.5">
                                {sub.pillarScores.map((p, pIdx) => (
                                  <Badge
                                    key={p.key}
                                    variant="outline"
                                    className="text-[11px] font-normal"
                                    title={p.title}
                                  >
                                    P{pIdx + 1}:{" "}
                                    {p.avgScore !== null ? `${p.avgScore}%` : "—"}
                                  </Badge>
                                ))}
                              </div>
                            </TableCell>
                            <TableCell className="text-sm text-gray-600">
                              {new Date(sub.submittedAt).toLocaleString()}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setSelectedSubmission(sub)}
                                >
                                  <Eye className="h-3.5 w-3.5 mr-1" /> View
                                </Button>
                                <a href={getEmployeeExcelUrl(sub.id)}>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    title="Download as Excel"
                                  >
                                    <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Download as Excel
                                  </Button>
                                </a>
                                <a href={getEmployeePdfUrl(sub.id)}>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    title="Download PDF"
                                  >
                                    <FileText className="h-3.5 w-3.5 mr-1" /> Download PDF
                                  </Button>
                                </a>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>

                    {totalPages > 1 && (
                      <div className="flex items-center justify-between px-4 py-3 border-t text-sm text-gray-600">
                        <span>
                          Page {page} of {totalPages}
                        </span>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={page <= 1}
                            onClick={() => setPage((p) => p - 1)}
                          >
                            Previous
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={page >= totalPages}
                            onClick={() => setPage((p) => p + 1)}
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </>
      ) : null}

      {/* Submission Detail Dialog */}
      <Dialog
        open={Boolean(selectedSubmission)}
        onOpenChange={(open) => !open && setSelectedSubmission(null)}
      >
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
              <div>
                <DialogTitle>
                  Feedback from {selectedSubmission?.employeeName}
                </DialogTitle>
                <p className="text-xs text-gray-500 mt-1">
                  {selectedSubmission?.firmName}
                  {selectedSubmission?.locationName
                    ? ` — ${selectedSubmission.locationName}`
                    : ""}{" "}
                  &middot;{" "}
                  {selectedSubmission
                    ? new Date(selectedSubmission.submittedAt).toLocaleString()
                    : ""}
                  {selectedSubmission?.employeeEmail
                    ? ` · ${selectedSubmission.employeeEmail}`
                    : ""}
                </p>
              </div>
              {selectedSubmission && (
                <div className="flex items-center gap-1.5">
                  <a href={getEmployeeExcelUrl(selectedSubmission.id)}>
                    <Button type="button" size="sm" variant="outline">
                      <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Download as Excel
                    </Button>
                  </a>
                  <a href={getEmployeePdfUrl(selectedSubmission.id)}>
                    <Button type="button" size="sm" variant="outline">
                      <FileText className="h-3.5 w-3.5 mr-1" /> Download PDF
                    </Button>
                  </a>
                </div>
              )}
            </div>
          </DialogHeader>

          <div className="space-y-3 pt-2">
            {selectedSubmission && selectedSubmission.overallScore !== null && (
              <div className="rounded-lg border border-brand-blue/20 bg-blue-50/50 px-3.5 py-2.5 flex items-center justify-between text-sm">
                <span className="font-medium text-gray-700">
                  Individual Weighted Overall Awareness Score
                </span>
                <span className="text-lg font-bold text-brand-blue">
                  {selectedSubmission.overallScore}%
                </span>
              </div>
            )}
            {selectedSubmission && selectedSubmission.pillarScores.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pb-1">
                {selectedSubmission.pillarScores.map((p) => (
                  <div
                    key={p.key}
                    className="rounded-lg border bg-blue-50/40 p-2.5 text-xs"
                  >
                    <p className="text-gray-600 truncate" title={p.title}>
                      {p.title}
                    </p>
                    <p className="text-base font-bold text-brand-blue mt-0.5">
                      {p.avgScore !== null ? `${p.avgScore}%` : "—"}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {(selectedSubmission?.answers ?? []).map((ans, idx) => {
              let displayVal = "—";
              if (ans.questionType === "rating" && ans.ratingValue !== null) {
                displayVal = `${ans.ratingValue} / 5 (${RATING_LABELS[ans.ratingValue] ?? ""
                  })`;
              } else if (ans.selectedOption) {
                displayVal = ans.selectedOption;
              } else if (ans.textAnswer) {
                displayVal = ans.textAnswer;
              }

              return (
                <div
                  key={idx}
                  className="p-3 rounded-lg border bg-gray-50/70 space-y-1 text-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-gray-900">
                      {idx + 1}. {ans.questionText}
                    </p>
                    {typeof ans.answerScore === "number" && (
                      <Badge variant="secondary" className="shrink-0 text-xs">
                        {ans.answerScore} pts
                      </Badge>
                    )}
                  </div>
                  <p className="text-gray-700 whitespace-pre-line">{displayVal}</p>
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
