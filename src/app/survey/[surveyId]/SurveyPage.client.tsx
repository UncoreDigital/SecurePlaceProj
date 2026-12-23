"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Send,
  Star,
} from "lucide-react";
import {
  RATING_LABELS,
  SurveyPillarGroup,
  SurveyQuestionType,
  groupSurveyQuestionsByPillar,
} from "@/lib/survey-defaults";

interface PublicQuestion {
  id: string;
  question_text: string;
  question_type: SurveyQuestionType;
  is_required: boolean;
  options: string[];
}

interface AnswerState {
  rating?: number;
  option?: string;
  text?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FocusTarget =
  | { type: "name" }
  | { type: "email" }
  | { type: "question"; questionId: string };

function isQuestionAnswered(
  q: PublicQuestion,
  ans: AnswerState | undefined
): boolean {
  if (q.question_type === "rating") {
    return Boolean(ans?.rating && ans.rating >= 1 && ans.rating <= 5);
  }
  if (q.question_type === "multiple_choice" || q.question_type === "yes_no") {
    return Boolean(ans?.option?.trim());
  }
  if (q.question_type === "text") {
    return Boolean(ans?.text?.trim());
  }
  return false;
}

function BrandLogo() {
  return (
    <Image
      src="/images/LOGO1.png"
      alt="SecurePlace Logo"
      width={500}
      height={200}
      priority
      className="w-20 sm:w-24 h-auto object-contain shrink-0"
    />
  );
}

export default function SurveyPageClient({
  survey,
  firm,
  location,
  questions,
}: {
  survey: {
    id: string;
    title: string;
    description: string | null;
    safetyClassTitle: string | null;
  };
  firm: { id: string; name: string };
  location: { id: string; name: string } | null;
  questions: PublicQuestion[];
}) {
  const [employeeName, setEmployeeName] = useState("");
  const [employeeEmail, setEmployeeEmail] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({});
  const [currentStep, setCurrentStep] = useState(0);
  const [missingIds, setMissingIds] = useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const questionCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pendingFocusRef = useRef<FocusTarget | null>(null);

  const hasQuestions = questions.length > 0;

  const pillarGroups = useMemo<SurveyPillarGroup<PublicQuestion>[]>(
    () => groupSurveyQuestionsByPillar(questions),
    [questions]
  );

  const safeStep = Math.min(currentStep, Math.max(0, pillarGroups.length - 1));
  const currentPillar = pillarGroups[safeStep] ?? null;
  const isFirstStep = safeStep === 0;
  const isLastStep = pillarGroups.length > 0 && safeStep === pillarGroups.length - 1;

  const totalAnsweredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length,
    [questions, answers]
  );

  const findMissingInQuestions = (list: PublicQuestion[]): Set<string> => {
    const missing = new Set<string>();
    for (const q of list) {
      if (!q.is_required) continue;
      if (!isQuestionAnswered(q, answers[q.id])) {
        missing.add(q.id);
      }
    }
    return missing;
  };

  const validateIdentityFields = () => {
    const trimmedName = employeeName.trim();
    const trimmedEmail = employeeEmail.trim();

    let nextNameError: string | null = null;
    if (!trimmedName) {
      nextNameError = "Please enter your name.";
    }

    let nextEmailError: string | null = null;
    if (!trimmedEmail) {
      nextEmailError = "Please enter your work email address.";
    } else if (!EMAIL_RE.test(trimmedEmail)) {
      nextEmailError = "Please enter a valid email address.";
    }

    setNameError(nextNameError);
    setEmailError(nextEmailError);

    return {
      valid: !nextNameError && !nextEmailError,
      trimmedName,
      trimmedEmail,
      nextNameError,
      nextEmailError,
    };
  };

  const scrollAndFocusTarget = (target: FocusTarget | null) => {
    if (!target || typeof window === "undefined") return;

    if (target.type === "name") {
      const el = nameInputRef.current;
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.focus({ preventScroll: true });
      }
      return;
    }

    if (target.type === "email") {
      const el = emailInputRef.current;
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.focus({ preventScroll: true });
      }
      return;
    }

    if (target.type === "question") {
      const card = questionCardRefs.current[target.questionId];
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        const focusable = card.querySelector<HTMLElement>(
          "input, button, textarea, select"
        );
        focusable?.focus({ preventScroll: true });
      }
    }
  };

  const scheduleFocusTarget = (target: FocusTarget | null) => {
    if (!target) return;
    pendingFocusRef.current = target;
    setFocusTick((t) => t + 1);
  };

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    const frameId = requestAnimationFrame(() => scrollAndFocusTarget(target));
    return () => cancelAnimationFrame(frameId);
  }, [safeStep, focusTick]);

  const buildValidationSummary = (
    identity: ReturnType<typeof validateIdentityFields>,
    missingCount: number,
    verb: "proceeding" | "submitting"
  ) => {
    if (!identity.valid && missingCount > 0) {
      return `Please enter your name and valid work email, and answer all required questions before ${verb}.`;
    }
    if (!identity.valid) {
      if (identity.nextNameError && identity.nextEmailError) {
        return `Please enter your name and work email address before ${verb}.`;
      }
      return (
        identity.nextNameError ??
        identity.nextEmailError ??
        `Please complete your contact details before ${verb}.`
      );
    }
    return `Please answer all required questions before ${verb}.`;
  };

  const handleBack = () => {
    if (isFirstStep || submitting) return;
    setErrorMsg(null);
    setMissingIds(new Set());
    setCurrentStep((s) => Math.max(0, s - 1));
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleNext = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.preventDefault();
    if (!currentPillar || isLastStep || submitting) return;
    setErrorMsg(null);

    const identity = validateIdentityFields();
    const currentQuestions = currentPillar.questions.map((item) => item.question);
    const missing = findMissingInQuestions(currentQuestions);
    const firstMissingQuestion = currentQuestions.find((q) => missing.has(q.id));

    if (!identity.valid || missing.size > 0) {
      setMissingIds(missing);

      const focusTarget: FocusTarget | null = identity.nextNameError
        ? { type: "name" }
        : identity.nextEmailError
          ? { type: "email" }
          : firstMissingQuestion
            ? { type: "question", questionId: firstMissingQuestion.id }
            : null;

      setErrorMsg(buildValidationSummary(identity, missing.size, "proceeding"));
      scheduleFocusTarget(focusTarget);
      return;
    }

    setMissingIds(new Set());
    setCurrentStep((s) => Math.min(pillarGroups.length - 1, s + 1));
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasQuestions || submitting) return;

    // Prevent Enter key inside inputs on earlier steps from bypassing Next validation
    if (!isLastStep) {
      handleNext();
      return;
    }

    setErrorMsg(null);

    const identity = validateIdentityFields();
    const allMissing = findMissingInQuestions(questions);
    const firstMissingQuestion = questions.find((q) => allMissing.has(q.id)) ?? null;
    const firstMissingStep = firstMissingQuestion
      ? pillarGroups.findIndex((group) =>
        group.questions.some((item) => item.question.id === firstMissingQuestion.id)
      )
      : -1;

    if (!identity.valid || allMissing.size > 0) {
      setMissingIds(allMissing);

      // Navigate automatically to the first pillar with a missing required question
      // when Name and Email are valid so the card is mounted for scroll & highlight.
      if (identity.valid && firstMissingStep >= 0 && firstMissingStep !== safeStep) {
        setCurrentStep(firstMissingStep);
      }

      const focusTarget: FocusTarget | null = identity.nextNameError
        ? { type: "name" }
        : identity.nextEmailError
          ? { type: "email" }
          : firstMissingQuestion
            ? { type: "question", questionId: firstMissingQuestion.id }
            : null;

      setErrorMsg(buildValidationSummary(identity, allMissing.size, "submitting"));
      scheduleFocusTarget(focusTarget);
      return;
    }
    setMissingIds(new Set());

    setSubmitting(true);
    try {
      const res = await fetch(`/api/surveys/${survey.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firmId: firm.id,
          locationId: location?.id ?? null,
          employeeName: identity.trimmedName,
          employeeEmail: identity.trimmedEmail,
          answers,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        const serverError = data?.error || "";

        // Detect duplicate email response
        const isDuplicateEmail =
          /already.*(used|submitted|exist|registered)|duplicate.*email|email.*(already|duplicate)/i.test(
            serverError
          );

        if (isDuplicateEmail) {
          setEmailError(
            "This email address has already been used to submit this survey. Please use a different email address."
          );

          setErrorMsg(
            "This email address has already been used. Please enter a different email address."
          );

          scheduleFocusTarget({ type: "email" });
          return;
        }

        setErrorMsg(
          serverError || "Could not submit your feedback. Please try again."
        );
        return;
      }

      setSubmitted(true);
    } catch {
      setErrorMsg("Network error while submitting your feedback. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <Card className="max-w-lg w-full border-t-4 border-t-green-600 shadow-sm">
          <CardContent className="pt-5 pb-8 text-center space-y-4">
            <div className="flex justify-end">
              <BrandLogo />
            </div>
            <div className="mx-auto w-14 h-14 rounded-full bg-green-100 flex items-center justify-center text-green-600">
              <Check className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900">
              Thank You for Your Feedback!
            </h1>
            <p className="text-sm text-gray-600 leading-relaxed">
              Your response to <strong>{survey.title}</strong> has been recorded for{" "}
              <strong>{firm.name}</strong>
              {location ? ` (${location.name})` : ""}. Your input helps improve future
              sessions and programmes.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <form onSubmit={handleSubmit} noValidate className="max-w-2xl mx-auto space-y-5">
        {/* Survey Header Card */}
        <Card className="border-t-4 border-t-brand-blue shadow-sm">
          <CardHeader className="space-y-2">
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                <Badge variant="secondary" className="gap-1 font-normal">
                  <Building2 className="h-3.5 w-3.5 text-brand-blue" />
                  {firm.name}
                </Badge>
                {location && (
                  <Badge variant="outline" className="gap-1 font-normal">
                    <MapPin className="h-3.5 w-3.5 text-brand-blue" />
                    {location.name}
                  </Badge>
                )}
                {survey.safetyClassTitle && (
                  <Badge variant="outline" className="font-normal">
                    Session: {survey.safetyClassTitle}
                  </Badge>
                )}
              </div>

              <BrandLogo />
            </div>

            <CardTitle className="text-2xl text-brand-blue">{survey.title}</CardTitle>
            {survey.description && (
              <p className="text-sm text-gray-600 whitespace-pre-line leading-relaxed">
                {survey.description}
              </p>
            )}
          </CardHeader>
        </Card>

        {/* Step-by-Step Pillar Progress Indicator & Current Pillar Heading */}
        {hasQuestions && currentPillar && (
          <Card className="shadow-sm border-brand-blue/20">
            <CardContent className="pt-5 pb-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                <span className="font-semibold text-brand-blue">
                  Step {safeStep + 1} of {pillarGroups.length}
                </span>
                <span>
                  {totalAnsweredCount} of {questions.length} answered
                </span>
              </div>

              {/* Overall Progress Bar */}
              <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-brand-blue rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.round(((safeStep + 1) / pillarGroups.length) * 100)}%`,
                  }}
                />
              </div>

              {/* Step Pills */}
              <div
                className={`grid gap-2 ${(
                  {
                    1: "grid-cols-1",
                    2: "grid-cols-2",
                    3: "grid-cols-3",
                    4: "grid-cols-4",
                  } as Record<number, string>
                )[pillarGroups.length] ?? "grid-cols-4"
                  }`}
              >
                {pillarGroups.map((group, idx) => {
                  const isActive = idx === safeStep;
                  const isCompleted = idx < safeStep;
                  const canJumpBack = idx < safeStep && !submitting;

                  return (
                    <button
                      key={group.key}
                      type="button"
                      disabled={!canJumpBack}
                      onClick={() => {
                        if (!canJumpBack) return;
                        setErrorMsg(null);
                        setMissingIds(new Set());
                        setCurrentStep(idx);
                      }}
                      title={group.title}
                      className={`flex flex-col items-center text-center p-2 rounded-lg border text-xs transition ${isActive
                        ? "border-brand-blue bg-blue-50/70 text-brand-blue font-semibold"
                        : isCompleted
                          ? "border-green-200 bg-green-50/70 text-green-800 hover:bg-green-100/70 cursor-pointer"
                          : "border-gray-200 bg-gray-50 text-gray-400 cursor-default"
                        }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold mb-1 ${isActive
                          ? "bg-brand-blue text-white"
                          : isCompleted
                            ? "bg-green-600 text-white"
                            : "bg-gray-200 text-gray-500"
                          }`}
                      >
                        {isCompleted ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                      </span>
                      <span className="hidden sm:block leading-tight line-clamp-2">
                        {group.title}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Current Pillar Heading */}
              <div className="border-t pt-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Pillar {safeStep + 1} of {pillarGroups.length}
                  </p>
                  <h2 className="text-lg sm:text-xl font-bold text-brand-blue">
                    {currentPillar.title}
                  </h2>
                </div>
                <Badge variant="outline" className="text-xs font-normal">
                  {currentPillar.questions.length} question
                  {currentPillar.questions.length === 1 ? "" : "s"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Employee Details Card */}
        <Card className="shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold text-gray-900">
              Employee Details
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="employee-name" className="text-xs font-medium text-gray-700">
                Full Name <span className="text-red-500" aria-label="required">*</span>
              </Label>
              <Input
                ref={nameInputRef}
                id="employee-name"
                className={`mt-1 ${nameError ? "border-red-400 focus-visible:ring-red-200" : ""
                  }`}
                placeholder="Enter your full name"
                value={employeeName}
                onChange={(e) => {
                  const val = e.target.value;
                  setEmployeeName(val);
                  if (nameError && val.trim()) {
                    setNameError(null);
                  }
                }}
                maxLength={255}
              />
              {nameError && (
                <p className="text-xs text-red-600 mt-1">{nameError}</p>
              )}
            </div>
            <div>
              <Label htmlFor="employee-email" className="text-xs font-medium text-gray-700">
                Work Email <span className="text-red-500" aria-label="required">*</span>
              </Label>
              <Input
                ref={emailInputRef}
                id="employee-email"
                type="email"
                className={`mt-1 ${emailError ? "border-red-400 focus-visible:ring-red-200" : ""
                  }`}
                placeholder="you@company.com"
                value={employeeEmail}
                onChange={(e) => {
                  const val = e.target.value;
                  setEmployeeEmail(val);
                  if (emailError && EMAIL_RE.test(val.trim())) {
                    setEmailError(null);
                  }
                }}
                maxLength={255}
              />
              {emailError && (
                <p className="text-xs text-red-600 mt-1">{emailError}</p>
              )}
            </div>
          </CardContent>
        </Card>

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
            {errorMsg}
          </div>
        )}

        {/* Current Pillar Questions */}
        {!hasQuestions || !currentPillar ? (
          <Card className="shadow-sm">
            <CardContent className="py-10 text-center text-sm text-gray-600">
              This survey does not have any questions configured yet and cannot be
              submitted.
            </CardContent>
          </Card>
        ) : (
          currentPillar.questions.map(({ question: q, globalNumber }) => {
            const ans = answers[q.id] ?? {};
            const isMissing = missingIds.has(q.id);

            return (
              <div
                key={q.id}
                ref={(el) => {
                  questionCardRefs.current[q.id] = el;
                }}
              >
                <Card
                  className={`shadow-sm transition ${isMissing ? "border-red-400 ring-2 ring-red-200" : ""
                    }`}
                >
                  <CardContent className="pt-5 space-y-3">
                    <p className="font-medium text-gray-900 leading-snug">
                      <span className="text-brand-blue mr-1.5">{globalNumber}.</span>
                      {q.question_text}
                      {q.is_required && (
                        <span className="text-red-500 ml-1" aria-label="required">
                          *
                        </span>
                      )}
                    </p>

                    {q.question_type === "rating" && (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        {[1, 2, 3, 4, 5].map((num) => {
                          const selected = ans.rating === num;
                          return (
                            <button
                              key={num}
                              type="button"
                              onClick={() => {
                                setAnswers((prev) => ({
                                  ...prev,
                                  [q.id]: { rating: num },
                                }));
                                if (isMissing) {
                                  setMissingIds((prev) => {
                                    const next = new Set(prev);
                                    next.delete(q.id);
                                    return next;
                                  });
                                }
                              }}
                              className={`flex flex-col items-center justify-center py-2.5 px-2 rounded-lg border text-xs transition ${selected
                                ? "bg-brand-blue text-white border-brand-blue shadow-sm"
                                : "bg-white hover:bg-gray-50 border-gray-200 text-gray-700"
                                }`}
                            >
                              <div className="flex items-center gap-1 mb-0.5">
                                <Star
                                  className={`h-4 w-4 ${selected ? "fill-white text-white" : "text-amber-400"
                                    }`}
                                />
                                <span className="font-bold text-sm">{num}</span>
                              </div>
                              <span className="text-[11px] opacity-90">
                                {RATING_LABELS[num]}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {q.question_type === "multiple_choice" && (
                      <div className="space-y-2">
                        {q.options.map((opt, oi) => {
                          const selected = ans.option === opt;
                          return (
                            <label
                              key={oi}
                              className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer text-sm transition ${selected
                                ? "border-brand-blue bg-blue-50/60 text-brand-blue font-medium"
                                : "border-gray-200 hover:bg-gray-50 text-gray-700"
                                }`}
                            >
                              <input
                                type="radio"
                                name={`question-${q.id}`}
                                checked={selected}
                                onChange={() => {
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: { option: opt },
                                  }));
                                  if (isMissing) {
                                    setMissingIds((prev) => {
                                      const next = new Set(prev);
                                      next.delete(q.id);
                                      return next;
                                    });
                                  }
                                }}
                              />
                              <span>{opt}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {q.question_type === "yes_no" && (
                      <div className="flex gap-3">
                        {["Yes", "No"].map((opt) => {
                          const selected = ans.option === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => {
                                setAnswers((prev) => ({
                                  ...prev,
                                  [q.id]: { option: opt },
                                }));
                                if (isMissing) {
                                  setMissingIds((prev) => {
                                    const next = new Set(prev);
                                    next.delete(q.id);
                                    return next;
                                  });
                                }
                              }}
                              className={`flex-1 sm:flex-none sm:min-w-[110px] py-2.5 px-5 rounded-lg border text-sm font-medium transition ${selected
                                ? "bg-brand-blue text-white border-brand-blue shadow-sm"
                                : "bg-white hover:bg-gray-50 border-gray-200 text-gray-700"
                                }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {q.question_type === "text" && (
                      <Textarea
                        rows={3}
                        placeholder="Share your thoughts here..."
                        value={ans.text ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAnswers((prev) => ({
                            ...prev,
                            [q.id]: { text: val },
                          }));
                          if (isMissing && val.trim()) {
                            setMissingIds((prev) => {
                              const next = new Set(prev);
                              next.delete(q.id);
                              return next;
                            });
                          }
                        }}
                      />
                    )}

                    {isMissing && (
                      <p className="text-xs text-red-600">This question is required.</p>
                    )}
                  </CardContent>
                </Card>
              </div>
            );
          })
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <p className="text-xs text-gray-500">
            Fields marked with <span className="text-red-500">*</span> are required.
          </p>
          <div className="flex items-center justify-between sm:justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={!hasQuestions || isFirstStep || submitting}
              onClick={handleBack}
              className="px-5"
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              Back
            </Button>

            {isLastStep ? (
              <Button
                key="submit-survey-btn"
                type="submit"
                disabled={submitting || !hasQuestions}
                className="bg-brand-blue hover:bg-brand-blue/90 text-white px-6"
              >
                <Send className="h-4 w-4 mr-2" />
                {submitting ? "Submitting..." : "Submit Survey"}
              </Button>
            ) : (
              <Button
                key="next-step-btn"
                type="button"
                disabled={!hasQuestions || submitting}
                onClick={handleNext}
                className="bg-brand-blue hover:bg-brand-blue/90 text-white px-6"
              >
                Next
                <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
