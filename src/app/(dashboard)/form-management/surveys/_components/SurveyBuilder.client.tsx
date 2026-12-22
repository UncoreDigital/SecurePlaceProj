"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChartBar,
  Check,
  Copy,
  Eye,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Send,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  DEFAULT_SURVEY_DESCRIPTION,
  DEFAULT_SURVEY_TITLE,
  RATING_LABELS,
  SURVEY_QUESTION_TYPES,
  SURVEY_TITLE_MAX_LENGTH,
  SurveyQuestionInput,
  SurveyQuestionType,
  SurveyStatus,
  buildSuggestedSurveyQuestions,
} from "@/lib/survey-defaults";

export interface SafetyClassOption {
  id: string;
  title: string;
  mode?: string;
  type?: string;
}

export interface FirmOption {
  id: string;
  name: string;
}

export interface LocationOption {
  id: string;
  name: string;
  firm_id: string;
}

export interface ExistingSurveyData {
  id: string;
  title: string;
  description: string | null;
  safety_class_id: string | null;
  status: SurveyStatus;
  survey_questions: SurveyQuestionInput[];
}

interface SurveyBuilderProps {
  existingSurvey?: ExistingSurveyData | null;
  safetyClasses: SafetyClassOption[];
  firms: FirmOption[];
  locations: LocationOption[];
}

function emptyQuestion(type: SurveyQuestionType = "rating"): SurveyQuestionInput {
  return {
    question_text: "",
    question_type: type,
    is_required: type !== "text",
    options:
      type === "multiple_choice"
        ? ["Option 1", "Option 2"]
        : type === "yes_no"
          ? ["Yes", "No"]
          : [],
  };
}

export default function SurveyBuilder({
  existingSurvey,
  safetyClasses,
  firms,
  locations,
}: SurveyBuilderProps) {
  const router = useRouter();
  const isEditing = Boolean(existingSurvey?.id);

  const [surveyId, setSurveyId] = useState<string | null>(existingSurvey?.id ?? null);
  const [title, setTitle] = useState(
    existingSurvey?.title ?? DEFAULT_SURVEY_TITLE
  );
  const [description, setDescription] = useState(
    existingSurvey
      ? (existingSurvey.description ?? "")
      : DEFAULT_SURVEY_DESCRIPTION
  );
  const [safetyClassId, setSafetyClassId] = useState<string>(
    existingSurvey?.safety_class_id ?? ""
  );
  const [status, setStatus] = useState<SurveyStatus>(existingSurvey?.status ?? "draft");
  const [questions, setQuestions] = useState<SurveyQuestionInput[]>(() =>
    existingSurvey?.survey_questions && existingSurvey.survey_questions.length > 0
      ? existingSurvey.survey_questions.map((q) => ({
        id: q.id,
        question_text: q.question_text,
        question_type: q.question_type,
        is_required: Boolean(q.is_required),
        options: Array.isArray(q.options) ? q.options : [],
      }))
      : buildSuggestedSurveyQuestions()
  );

  const [previewMode, setPreviewMode] = useState(false);
  const [savingAction, setSavingAction] = useState<SurveyStatus | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Share link builder state
  const [shareFirmId, setShareFirmId] = useState<string>(firms[0]?.id ?? "");
  const [shareLocationId, setShareLocationId] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Interactive preview state (local only, never submits)
  const [previewAnswers, setPreviewAnswers] = useState<
    Record<number, { rating?: number; option?: string; text?: string }>
  >({});

  const firmLocations = useMemo(
    () => locations.filter((l) => l.firm_id === shareFirmId),
    [locations, shareFirmId]
  );

  const shareUrl = useMemo(() => {
    if (!surveyId || !shareFirmId) return "";
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const params = new URLSearchParams({ firmId: shareFirmId });
    if (shareLocationId) params.set("locationId", shareLocationId);
    return `${origin}/survey/${surveyId}?${params.toString()}`;
  }, [surveyId, shareFirmId, shareLocationId]);

  const updateQuestion = (index: number, patch: Partial<SurveyQuestionInput>) => {
    setQuestions((prev) =>
      prev.map((q, i) => (i === index ? { ...q, ...patch } : q))
    );
  };

  const changeQuestionType = (index: number, newType: SurveyQuestionType) => {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== index) return q;
        let nextOptions: string[] = [];
        if (newType === "multiple_choice") {
          nextOptions =
            q.question_type === "multiple_choice" && q.options.length >= 2
              ? q.options
              : ["Option 1", "Option 2"];
        } else if (newType === "yes_no") {
          nextOptions = ["Yes", "No"];
        }
        return { ...q, question_type: newType, options: nextOptions };
      })
    );
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const duplicateQuestion = (index: number) => {
    setQuestions((prev) => {
      const src = prev[index];
      const copy: SurveyQuestionInput = {
        question_text: src.question_text ? `${src.question_text} (Copy)` : "",
        question_type: src.question_type,
        is_required: src.is_required,
        options: [...src.options],
      };
      const next = [...prev];
      next.splice(index + 1, 0, copy);
      return next;
    });
  };

  const deleteQuestion = (index: number) => {
    if (questions.length <= 1) {
      toast.error("A survey must contain at least one question.");
      return;
    }
    setQuestions((prev) => prev.filter((_, i) => i !== index));
  };

  const addOption = (qIndex: number) => {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIndex
          ? { ...q, options: [...q.options, `Option ${q.options.length + 1}`] }
          : q
      )
    );
  };

  const updateOption = (qIndex: number, optIndex: number, val: string) => {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIndex
          ? { ...q, options: q.options.map((o, oi) => (oi === optIndex ? val : o)) }
          : q
      )
    );
  };

  const removeOption = (qIndex: number, optIndex: number) => {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== qIndex) return q;
        if (q.options.length <= 2) {
          toast.error("Multiple choice questions require at least 2 options.");
          return q;
        }
        return { ...q, options: q.options.filter((_, oi) => oi !== optIndex) };
      })
    );
  };

  const validateClient = (): string | null => {
    if (!title.trim()) return "Please enter a survey title.";
    if (title.trim().length > SURVEY_TITLE_MAX_LENGTH) {
      return `Survey title must be ${SURVEY_TITLE_MAX_LENGTH} characters or fewer.`;
    }
    if (questions.length === 0) return "Please add at least one question.";
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.question_text.trim()) {
        return `Question ${i + 1} cannot be empty.`;
      }
      if (q.question_type === "multiple_choice") {
        const cleanOpts = q.options.map((o) => o.trim()).filter(Boolean);
        if (cleanOpts.length < 2) {
          return `Question ${i + 1} needs at least 2 non-empty options.`;
        }
      }
    }
    return null;
  };

  const handleSave = async (targetStatus: SurveyStatus) => {
    const validationErr = validateClient();
    if (validationErr) {
      setErrorMsg(validationErr);
      toast.error(validationErr);
      return;
    }

    setErrorMsg(null);
    setSavingAction(targetStatus);

    try {
      const payload = {
        title: title.trim(),
        description: description.trim() || null,
        safetyClassId: safetyClassId || null,
        status: targetStatus,
        questions: questions.map((q, idx) => ({
          ...(q.id ? { id: q.id } : {}),
          question_text: q.question_text.trim(),
          question_type: q.question_type,
          is_required: q.is_required,
          options:
            q.question_type === "multiple_choice"
              ? q.options.map((o) => o.trim()).filter(Boolean)
              : q.question_type === "yes_no"
                ? ["Yes", "No"]
                : [],
          order_index: idx,
        })),
      };

      const url = surveyId ? `/api/surveys/${surveyId}` : "/api/surveys";
      const method = surveyId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        const msg = data?.error || "Failed to save survey.";
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }

      if (Array.isArray(data?.questions) && data.questions.length > 0) {
        setQuestions(
          (data.questions as SurveyQuestionInput[]).map((q) => ({
            id: q.id,
            question_text: q.question_text,
            question_type: q.question_type,
            is_required: Boolean(q.is_required),
            options: Array.isArray(q.options) ? q.options : [],
          }))
        );
      }

      const savedId = data.id || surveyId;
      setStatus(targetStatus);
      toast.success(
        targetStatus === "published"
          ? "Survey saved and published! You can now share the employee link below."
          : "Survey saved as draft."
      );

      if (!surveyId && savedId) {
        setSurveyId(savedId);
        router.replace(`/form-management/surveys/${savedId}`);
      } else {
        router.refresh();
      }
    } catch {
      const msg = "Network error while saving survey.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSavingAction(null);
    }
  };

  const handleDelete = async () => {
    if (!surveyId) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/surveys/${surveyId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "Failed to delete survey.");
        return;
      }
      toast.success("Survey removed.");
      router.push("/form-management?tab=surveys");
      router.refresh();
    } catch {
      toast.error("Network error while deleting survey.");
    } finally {
      setDeleting(false);
      setDeleteDialogOpen(false);
    }
  };

  const copyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedKey("share");
      toast.success("Survey link copied to clipboard!");
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      toast.error("Could not copy link automatically. Please copy it from the box.");
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-16">
      {/* Top Breadcrumb & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <nav className="text-sm text-gray-500 mb-1 flex items-center gap-1.5">
            <Link href="/form-management?tab=surveys" className="hover:text-brand-blue">
              Forms &amp; Surveys
            </Link>
            <span>&gt;</span>
            <span>{isEditing || surveyId ? "Edit Survey" : "Create Survey"}</span>
          </nav>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold text-brand-blue">
              {isEditing || surveyId ? "Edit Feedback Survey" : "Create Feedback Survey"}
            </h1>
            <Badge
              variant="secondary"
              className={
                status === "published"
                  ? "bg-green-100 text-green-800 border-green-200"
                  : "bg-amber-100 text-amber-800 border-amber-200"
              }
            >
              {status === "published" ? "Published" : "Draft"}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/form-management?tab=surveys">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1.5" /> Back
            </Button>
          </Link>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPreviewMode((p) => !p)}
          >
            {previewMode ? (
              <>
                <Pencil className="h-4 w-4 mr-1.5" /> Back to Editor
              </>
            ) : (
              <>
                <Eye className="h-4 w-4 mr-1.5" /> Preview
              </>
            )}
          </Button>
          {surveyId && (
            <>
              <Link href={`/form-management/surveys/${surveyId}/analytics`}>
                <Button variant="outline" size="sm">
                  <ChartBar className="h-4 w-4 mr-1.5" /> Responses
                </Button>
              </Link>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-red-600 hover:text-red-700 hover:bg-red-50"
                onClick={() => setDeleteDialogOpen(true)}
              >
                <Trash2 className="h-4 w-4 mr-1.5" /> Delete
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={savingAction !== null}
            onClick={() => handleSave("draft")}
          >
            <Save className="h-4 w-4 mr-1.5" />
            {savingAction === "draft"
              ? "Saving..."
              : status === "published"
                ? "Unpublish to Draft"
                : "Save Draft"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={savingAction !== null}
            onClick={() => handleSave("published")}
            className="bg-brand-blue hover:bg-brand-blue/90 text-white"
          >
            <Send className="h-4 w-4 mr-1.5" />
            {savingAction === "published"
              ? "Publishing..."
              : status === "published"
                ? "Save Changes"
                : "Save & Publish"}
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          {errorMsg}
        </div>
      )}

      {previewMode ? (
        /* EMPLOYEE PREVIEW MODE */
        <div className="space-y-6">
          <div className="bg-blue-50 border border-blue-200 text-brand-blue px-4 py-3 rounded-lg text-sm flex items-center justify-between">
            <span>
              <strong>Preview Mode:</strong> This shows how employees will see and interact
              with the feedback survey.
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPreviewMode(false)}
            >
              Exit Preview
            </Button>
          </div>

          <Card className="border-t-4 border-t-brand-blue shadow-sm">
            <CardHeader>
              <CardTitle className="text-2xl text-brand-blue">
                {title.trim() || "Untitled Survey"}
              </CardTitle>
              {description.trim() && (
                <p className="text-sm text-gray-600 whitespace-pre-line mt-1">
                  {description}
                </p>
              )}
              {safetyClassId && (
                <div className="pt-2">
                  <Badge variant="outline" className="text-xs">
                    Session:{" "}
                    {safetyClasses.find((sc) => sc.id === safetyClassId)?.title ??
                      "Linked Class"}
                  </Badge>
                </div>
              )}
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t pt-4">
              <div>
                <Label className="text-xs text-gray-600">
                  Your Name <span className="text-red-500">*</span>
                </Label>
                <Input placeholder="Enter your name" disabled className="mt-1 bg-gray-50" />
              </div>
              <div>
                <Label className="text-xs text-gray-600">
                  Work Email <span className="text-red-500">*</span>
                </Label>
                <Input
                  placeholder="name@company.com"
                  disabled
                  className="mt-1 bg-gray-50"
                />
              </div>
            </CardContent>
          </Card>

          {questions.map((q, idx) => {
            const ans = previewAnswers[idx] ?? {};
            return (
              <Card key={idx} className="shadow-sm">
                <CardContent className="pt-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-medium text-gray-900">
                      <span className="text-brand-blue mr-1.5">{idx + 1}.</span>
                      {q.question_text.trim() || "Untitled question"}
                      {q.is_required && (
                        <span className="text-red-500 ml-1" title="Required">
                          *
                        </span>
                      )}
                    </p>
                  </div>

                  {q.question_type === "rating" && (
                    <div className="flex flex-wrap gap-2">
                      {[1, 2, 3, 4, 5].map((num) => {
                        const selected = ans.rating === num;
                        return (
                          <button
                            key={num}
                            type="button"
                            onClick={() =>
                              setPreviewAnswers((p) => ({
                                ...p,
                                [idx]: { rating: num },
                              }))
                            }
                            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm transition ${selected
                                ? "bg-brand-blue text-white border-brand-blue"
                                : "bg-white hover:bg-gray-50 border-gray-200 text-gray-700"
                              }`}
                          >
                            <Star
                              className={`h-4 w-4 ${selected ? "fill-white" : "text-amber-400"
                                }`}
                            />
                            <span className="font-semibold">{num}</span>
                            <span className="text-xs opacity-85">
                              {RATING_LABELS[num]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {q.question_type === "multiple_choice" && (
                    <div className="space-y-2">
                      {q.options.map((opt, oi) => (
                        <label
                          key={oi}
                          className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer text-sm ${ans.option === opt
                              ? "border-brand-blue bg-blue-50/50"
                              : "border-gray-200 hover:bg-gray-50"
                            }`}
                        >
                          <input
                            type="radio"
                            name={`preview-q-${idx}`}
                            checked={ans.option === opt}
                            onChange={() =>
                              setPreviewAnswers((p) => ({
                                ...p,
                                [idx]: { option: opt },
                              }))
                            }
                          />
                          <span>{opt || `Option ${oi + 1}`}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  {q.question_type === "yes_no" && (
                    <div className="flex gap-3">
                      {["Yes", "No"].map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setPreviewAnswers((p) => ({
                              ...p,
                              [idx]: { option: opt },
                            }))
                          }
                          className={`px-5 py-2 rounded-lg border text-sm font-medium transition ${ans.option === opt
                              ? "bg-brand-blue text-white border-brand-blue"
                              : "bg-white hover:bg-gray-50 border-gray-200 text-gray-700"
                            }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}

                  {q.question_type === "text" && (
                    <Textarea
                      rows={3}
                      placeholder="Write your feedback here..."
                      value={ans.text ?? ""}
                      onChange={(e) =>
                        setPreviewAnswers((p) => ({
                          ...p,
                          [idx]: { text: e.target.value },
                        }))
                      }
                    />
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        /* EDITOR MODE */
        <>
          {/* Shareable Employee Link Card */}
          {surveyId && (
            <Card className="border-brand-blue/30 bg-blue-50/30">
              <CardHeader className="pb-3">
                <CardTitle className="text-base text-brand-blue flex items-center justify-between">
                  <span>Shareable Employee Feedback Link</span>
                  {status === "draft" && (
                    <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">
                      Publish survey before sharing with employees
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {firms.length === 0 ? (
                  <p className="text-sm text-gray-500">
                    No active companies found. Add a firm first to generate a company
                    survey link.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs font-medium text-gray-700">
                          Company
                        </Label>
                        <select
                          className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
                          value={shareFirmId}
                          onChange={(e) => {
                            setShareFirmId(e.target.value);
                            setShareLocationId("");
                          }}
                        >
                          {firms.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <Label className="text-xs font-medium text-gray-700">
                          Location (Optional)
                        </Label>
                        <select
                          className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
                          value={shareLocationId}
                          onChange={(e) => setShareLocationId(e.target.value)}
                          disabled={firmLocations.length === 0}
                        >
                          <option value="">All locations / Company-wide link</option>
                          {firmLocations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Input readOnly value={shareUrl} className="bg-white font-mono text-xs" />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={copyShareUrl}
                        disabled={!shareUrl}
                      >
                        {copiedKey === "share" ? (
                          <>
                            <Check className="h-4 w-4 mr-1 text-green-600" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4 mr-1" /> Copy Link
                          </>
                        )}
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          )}

          {/* Survey Details */}
          <Card className="border-l-4 border-l-brand-blue">
            <CardHeader>
              <CardTitle className="text-lg text-brand-blue">Survey Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="survey-title">
                  Survey Title <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="survey-title"
                  className="mt-1"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Workplace Safety Awareness Session Feedback"
                />
              </div>

              <div>
                <Label htmlFor="survey-description">Description / Instructions</Label>
                <Textarea
                  id="survey-description"
                  className="mt-1"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Briefly describe the session or training programme and invite employee feedback..."
                />
              </div>

              <div>
                <Label htmlFor="survey-safety-class">
                  Linked Session / Safety Class (Optional)
                </Label>
                <select
                  id="survey-safety-class"
                  className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
                  value={safetyClassId}
                  onChange={(e) => setSafetyClassId(e.target.value)}
                >
                  <option value="">
                    None — General session, training programme, or awareness event
                  </option>
                  {safetyClasses.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.title}
                      {sc.type ? ` (${sc.type})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </CardContent>
          </Card>

          {/* Questions Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Survey Questions ({questions.length})
              </h2>
              <p className="text-xs text-gray-500">
                Edit, reorder, mark required/optional, or delete any question below.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setResetDialogOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Load Suggested Questions
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setQuestions((prev) => [...prev, emptyQuestion("rating")])}
                className="bg-brand-blue hover:bg-brand-blue/90 text-white"
              >
                <Plus className="h-4 w-4 mr-1" /> Add Question
              </Button>
            </div>
          </div>

          {/* Question Cards */}
          <div className="space-y-4">
            {questions.map((q, idx) => (
              <Card key={idx} className="border-l-4 border-l-brand-blue/70">
                <CardContent className="pt-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="font-mono">
                        Q{idx + 1}
                      </Badge>
                      <select
                        value={q.question_type}
                        onChange={(e) =>
                          changeQuestionType(idx, e.target.value as SurveyQuestionType)
                        }
                        className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm"
                        aria-label={`Question ${idx + 1} type`}
                      >
                        {SURVEY_QUESTION_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>

                      <label className="flex items-center gap-1.5 text-sm text-gray-700 cursor-pointer ml-2 select-none">
                        <input
                          type="checkbox"
                          checked={q.is_required}
                          onChange={(e) =>
                            updateQuestion(idx, { is_required: e.target.checked })
                          }
                          className="rounded border-gray-300"
                        />
                        <span>Required</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={idx === 0}
                        onClick={() => moveQuestion(idx, -1)}
                        title="Move Up"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={idx === questions.length - 1}
                        onClick={() => moveQuestion(idx, 1)}
                        title="Move Down"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => duplicateQuestion(idx)}
                        title="Duplicate Question"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => deleteQuestion(idx)}
                        className="text-red-500 hover:text-red-700"
                        title="Delete Question"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs text-gray-500">Question Text</Label>
                    <Input
                      className="mt-1"
                      value={q.question_text}
                      onChange={(e) =>
                        updateQuestion(idx, { question_text: e.target.value })
                      }
                      placeholder="Enter your survey question..."
                    />
                  </div>

                  {q.question_type === "rating" && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {[1, 2, 3, 4, 5].map((num) => (
                        <div
                          key={num}
                          className="px-2.5 py-1 rounded border bg-gray-50 text-xs text-gray-600 flex items-center gap-1"
                        >
                          <Star className="h-3 w-3 text-amber-400" />
                          <span>
                            {num} — {RATING_LABELS[num]}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {q.question_type === "yes_no" && (
                    <div className="flex gap-2 pt-1">
                      <Badge variant="outline">Yes</Badge>
                      <Badge variant="outline">No</Badge>
                    </div>
                  )}

                  {q.question_type === "text" && (
                    <p className="text-xs text-gray-500 italic">
                      Employees will see a multi-line written answer field.
                    </p>
                  )}

                  {q.question_type === "multiple_choice" && (
                    <div className="space-y-2 pt-1">
                      <Label className="text-xs text-gray-500">Answer Options</Label>
                      {q.options.map((opt, oi) => (
                        <div key={oi} className="flex items-center gap-2">
                          <span className="text-xs text-gray-400 w-5">{oi + 1}.</span>
                          <Input
                            value={opt}
                            onChange={(e) => updateOption(idx, oi, e.target.value)}
                            placeholder={`Option ${oi + 1}`}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeOption(idx, oi)}
                            className="text-gray-400 hover:text-red-600"
                            title="Remove option"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => addOption(idx)}
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" /> Add Option
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Quick Add Bar */}
          <Card className="bg-gray-50/70 border-dashed">
            <CardContent className="py-4 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-gray-700">
                Quick Add Question:
              </span>
              <div className="flex flex-wrap gap-2">
                {SURVEY_QUESTION_TYPES.map((t) => (
                  <Button
                    key={t.value}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setQuestions((prev) => [...prev, emptyQuestion(t.value)])
                    }
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" /> {t.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {/* Load Suggested Questions Confirmation Dialog */}
      <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Load Suggested Survey Questions?</DialogTitle>
            <DialogDescription>
              This replaces the current question list in the editor with the 16 default
              Workplace Safety Awareness Survey questions. You can edit, reorder, or
              delete any of them before saving.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-brand-blue hover:bg-brand-blue/90 text-white"
              onClick={() => {
                setQuestions(buildSuggestedSurveyQuestions());
                setResetDialogOpen(false);
                toast.success("Loaded suggested survey questions.");
              }}
            >
              Load Questions
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Survey?</DialogTitle>
            <DialogDescription>
              This will deactivate the survey and stop accepting employee responses.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={handleDelete}
            >
              {deleting ? "Deleting..." : "Delete Survey"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
