"use client";

import { useActionState } from "react";
import { buttonClass, SelectField } from "@/components/form-field";
import { REVIEW_DOCUMENT_LABELS } from "@/lib/fixed-lists";
import type { ReviewActionState } from "./review-messages";

type Props = {
  action: (prev: ReviewActionState, formData: FormData) => Promise<ReviewActionState>;
};

const DOCUMENT_OPTIONS = Object.entries(REVIEW_DOCUMENT_LABELS).map(([value, label]) => ({ value, label }));

/** US20-1/2: choose a document and ask Greenlight to review it. The notice says what is shared (US19-4). */
export function RequestReviewForm({ action }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <SelectField id="documentType" label="Document" options={DOCUMENT_OPTIONS} placeholder="Choose a document" />
      <p id="review-shared-notice" className="text-sm text-fg-muted">
        Greenlight will receive the company, role, job type, deadline (if set) and your account name. Never your
        email or student number.
      </p>
      {/* Always in the page, so screen readers announce the message when it appears */}
      <p role="alert" className="text-sm text-danger empty:hidden">
        {state.error}
      </p>
      <p role="status" className="text-sm text-success empty:hidden">
        {state.status}
      </p>
      <div>
        <button type="submit" className={buttonClass} disabled={pending} aria-describedby="review-shared-notice">
          {pending ? "Requesting…" : "Request review"}
        </button>
      </div>
    </form>
  );
}
