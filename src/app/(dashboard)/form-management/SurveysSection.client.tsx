"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  ChartBar,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  ExternalLink,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

export interface SurveyListItem {
  id: string;
  title: string;
  description: string | null;
  safetyClassTitle: string | null;
  status: "draft" | "published";
  createdAt: string;
  responseCount: number;
}

export interface SimpleFirm {
  id: string;
  name: string;
}

export default function SurveysSectionClient({
  surveys,
  firms,
  defaultExpanded = true,
}: {
  surveys: SurveyListItem[];
  firms: SimpleFirm[];
  defaultExpanded?: boolean;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [selectedFirmBySurvey, setSelectedFirmBySurvey] = useState<
    Record<string, string>
  >({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SurveyListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const getShareUrl = (surveyId: string) => {
    const firmId = selectedFirmBySurvey[surveyId] || firms[0]?.id || "";
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return firmId
      ? `${origin}/survey/${surveyId}?firmId=${encodeURIComponent(firmId)}`
      : `${origin}/survey/${surveyId}`;
  };

  const handleCopyLink = async (surveyId: string) => {
    const firmId = selectedFirmBySurvey[surveyId] || firms[0]?.id || "";
    if (!firmId) {
      toast.error("Please add an active company first to copy a company survey link.");
      return;
    }
    try {
      await navigator.clipboard.writeText(getShareUrl(surveyId));
      setCopiedId(surveyId);
      toast.success("Employee survey link copied!");
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error("Failed to copy link.");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/surveys/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "Failed to delete survey.");
        return;
      }
      toast.success("Survey deleted.");
      setDeleteTarget(null);
      router.refresh();
    } catch {
      toast.error("Network error while deleting survey.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Card className="mb-6 border-brand-blue/20 shadow-sm">
      <CardHeader className="py-4 px-5 flex flex-row items-center justify-between gap-4 border-b bg-blue-50/30">
        <div className="flex items-center gap-2.5">
          <ClipboardList className="h-5 w-5 text-brand-blue" />
          <div>
            <CardTitle className="text-lg text-brand-blue flex items-center gap-2">
              Employee Feedback Surveys
              <Badge variant="secondary" className="font-normal">
                {surveys.length}
              </Badge>
            </CardTitle>
            <p className="text-xs text-gray-500 mt-0.5">
              Feedback surveys for company-organised sessions, training programmes, and
              awareness events.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setExpanded((v) => !v)}
          className="text-gray-600"
        >
          {expanded ? (
            <>
              Hide <ChevronUp className="h-4 w-4 ml-1" />
            </>
          ) : (
            <>
              Show ({surveys.length}) <ChevronDown className="h-4 w-4 ml-1" />
            </>
          )}
        </Button>
      </CardHeader>

      {expanded && (
        <CardContent className="p-0">
          {surveys.length === 0 ? (
            <div className="py-8 px-6 text-center text-sm text-gray-500 space-y-3">
              <p>No feedback surveys created yet.</p>
              <Button
                type="button"
                size="sm"
                onClick={() => router.push("/form-management/surveys/new")}
                className="bg-brand-blue hover:bg-brand-blue/90 text-white"
              >
                <Plus className="h-4 w-4 mr-1.5" />
                Create Survey
              </Button>
            </div>
          ) : (
            <div className="divide-y">
              {surveys.map((survey) => {
                const selectedFirm =
                  selectedFirmBySurvey[survey.id] || firms[0]?.id || "";
                return (
                  <div
                    key={survey.id}
                    className="p-4 px-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-gray-50/70 transition"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/form-management/surveys/${survey.id}`}
                          className="font-semibold text-gray-900 hover:text-brand-blue truncate"
                        >
                          {survey.title}
                        </Link>
                        <Badge
                          variant="secondary"
                          className={
                            survey.status === "published"
                              ? "bg-green-100 text-green-800"
                              : "bg-amber-100 text-amber-800"
                          }
                        >
                          {survey.status === "published" ? "Published" : "Draft"}
                        </Badge>
                        {survey.safetyClassTitle && (
                          <Badge variant="outline" className="text-xs font-normal">
                            {survey.safetyClassTitle}
                          </Badge>
                        )}
                      </div>
                      {survey.description && (
                        <p className="text-xs text-gray-500 line-clamp-1">
                          {survey.description}
                        </p>
                      )}
                      <p className="text-xs text-gray-500">
                        Responses:{" "}
                        <span className="font-medium text-gray-700">
                          {survey.responseCount}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {survey.status === "published" && firms.length > 0 && (
                        <div className="flex items-center gap-1.5 mr-1">
                          <select
                            aria-label="Company for share link"
                            value={selectedFirm}
                            onChange={(e) =>
                              setSelectedFirmBySurvey((prev) => ({
                                ...prev,
                                [survey.id]: e.target.value,
                              }))
                            }
                            className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs max-w-[160px]"
                          >
                            {firms.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleCopyLink(survey.id)}
                            title="Copy shareable employee link"
                          >
                            {copiedId === survey.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 mr-1 text-green-600" />{" "}
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 mr-1" /> Share Link
                              </>
                            )}
                          </Button>
                          {selectedFirm && (
                            <Link
                              href={`/survey/${survey.id}?firmId=${encodeURIComponent(
                                selectedFirm
                              )}`}
                              target="_blank"
                            >
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title="Open employee survey in new tab"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Button>
                            </Link>
                          )}
                        </div>
                      )}

                      <Link href={`/form-management/surveys/${survey.id}`}>
                        <Button variant="outline" size="sm">
                          <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                        </Button>
                      </Link>
                      <Link href={`/form-management/surveys/${survey.id}/analytics`}>
                        <Button variant="outline" size="sm">
                          <ChartBar className="h-3.5 w-3.5 mr-1" /> Responses
                        </Button>
                      </Link>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-red-500 hover:text-red-700 hover:bg-red-50"
                        onClick={() => setDeleteTarget(survey)}
                        title="Delete survey"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      )}

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Survey?</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete &ldquo;{deleteTarget?.title}&rdquo;? It
              will no longer accept employee responses.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>
              {deleting ? "Deleting..." : "Delete Survey"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
