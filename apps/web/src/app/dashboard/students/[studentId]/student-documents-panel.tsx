"use client";

import { useRef, useState, useTransition } from "react";
import { FileText, Upload, Trash2, Loader2 } from "lucide-react";
import {
  uploadStudentDocument,
  deleteStudentDocument,
  type DocumentRecord,
} from "./documents-actions";

const DOCUMENT_TYPES = [
  { value: "marksheet", label: "Marksheet" },
  { value: "transfer_certificate", label: "Transfer Certificate" },
  { value: "birth_certificate", label: "Birth Certificate" },
  { value: "id_proof", label: "ID Proof" },
  { value: "medical_certificate", label: "Medical Certificate" },
  { value: "other", label: "Other" },
] as const;

interface StudentDocumentsPanelProps {
  studentId: string;
  documents: DocumentRecord[];
}

export function StudentDocumentsPanel({
  studentId,
  documents,
}: StudentDocumentsPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [docType, setDocType] = useState("marksheet");
  const [isPending, startTransition] = useTransition();

  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setSuccess(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      setError("File must be under 10 MB");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("studentId", studentId);
    formData.append("documentType", docType);

    startTransition(async () => {
      const result = await uploadStudentDocument(formData);
      if (result.error) {
        setError(result.error);
      } else {
        setSuccess("Document uploaded successfully.");
      }
      // Reset file input
      if (fileRef.current) fileRef.current.value = "";
    });
  }

  function handleDelete(docId: string) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await deleteStudentDocument(docId, studentId);
      if (result.error) {
        setError(result.error);
      } else {
        setSuccess("Document removed.");
      }
    });
  }

  function formatSize(bytes: number | null) {
    if (!bytes) return "—";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  function typeLabel(value: string) {
    return (
      DOCUMENT_TYPES.find((t) => t.value === value)?.label ??
      value.replace(/_/g, " ")
    );
  }

  return (
    <div className="space-y-4">
      {/* Upload form */}
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-inst mb-1">
            Document Type
          </label>
          <select
            value={docType}
            onChange={(e) => setDocType(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-charcoal"
          >
            {DOCUMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white hover:bg-slate-tech transition-colors disabled:opacity-50"
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-4 w-4" />
          )}
          Upload Document
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          onChange={handleUpload}
          className="hidden"
        />
      </div>

      <p className="text-xs text-gray-inst">PDF, JPG, or PNG · Max 10 MB</p>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
          {success}
        </div>
      )}

      {/* Document list */}
      {documents.length === 0 ? (
        <p className="text-sm text-gray-inst py-4">No documents uploaded yet.</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {documents.map((doc) => (
            <div
              key={doc.id}
              className="flex items-center justify-between py-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <FileText className="h-5 w-5 text-indigo-brand shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-charcoal truncate">
                    {doc.file_name}
                  </p>
                  <p className="text-xs text-gray-inst">
                    {typeLabel(doc.document_type)} · {formatSize(doc.file_size)} ·
                    Uploaded{" "}
                    {new Date(doc.uploaded_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}{" "}
                    by {doc.uploaded_by_name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(doc.id)}
                disabled={isPending}
                className="ml-2 rounded-lg p-2 text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50"
                title="Delete document"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
