"use client";

import { useState, type ReactNode } from "react";
import { secondaryButtonClass } from "@/components/form-field";
import { cardClass, cardTitleClass } from "@/components/ui";

type Props = {
  /** The label/value list, rendered on the server. */
  children: ReactNode;
  /** The edit form (US04-4, US17-5), shown below the details when "Edit" is pressed. */
  editForm: ReactNode;
};

/** S3 "Details" card with an "Edit" toggle (same open/close behaviour as the former <details>). */
export function DetailsCard({ children, editForm }: Props) {
  const [editing, setEditing] = useState(false);
  return (
    <section aria-labelledby="details" className={cardClass}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="details" className={cardTitleClass}>
          Details
        </h2>
        <button
          type="button"
          className={secondaryButtonClass}
          aria-expanded={editing}
          aria-controls="edit-application"
          onClick={() => setEditing((open) => !open)}
        >
          Edit
          <span className="sr-only"> application</span>
        </button>
      </div>
      {children}
      <div id="edit-application" hidden={!editing} className="mt-6 border-t border-border-subtle pt-6">
        {editForm}
      </div>
    </section>
  );
}
