"use client";

import { useActionState } from "react";
import { buttonClass, FormField } from "@/components/form-field";
import type { MarkAsSentState } from "./actions";

type Props = {
  today: string;
  action: (prev: MarkAsSentState, formData: FormData) => Promise<MarkAsSentState>;
};

/** US17-3: "Mark as sent" — the date sent is pre-filled with today and can be changed. */
export function MarkAsSentForm({ today, action }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form key={state.submitId ?? 0} action={formAction} className="flex flex-col gap-4" noValidate>
      <FormField
        id="dateSent"
        label="Date sent"
        type="date"
        max={today}
        hint="Change it only if you sent the application on another day."
        defaultValue={state.values?.dateSent ?? today}
        errors={state.fieldErrors?.dateSent}
      />
      {state.message && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
      <button type="submit" className={buttonClass} disabled={pending}>
        {pending ? "Saving…" : "Mark as sent"}
      </button>
    </form>
  );
}
