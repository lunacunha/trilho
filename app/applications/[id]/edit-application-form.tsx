"use client";

import { useActionState } from "react";
import { ApplicationFields } from "@/components/application-fields";
import { buttonClass } from "@/components/form-field";
import type { SendState } from "@/lib/fixed-lists";
import type { ApplicationFormValues } from "../application-form";
import type { EditApplicationState } from "./actions";

type Props = {
  today: string;
  initialValues: ApplicationFormValues;
  /** A draft is edited as a draft (deadline, no date sent); a sent application keeps its date sent. */
  sendState: SendState;
  action: (prev: EditApplicationState, formData: FormData) => Promise<EditApplicationState>;
};

/** US04-4, US17-5: the same fields and validation as /applications/new. */
export function EditApplicationForm({ today, initialValues, sendState, action }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form key={state.submitId ?? 0} action={formAction} className="flex flex-col gap-4" noValidate>
      <ApplicationFields
        today={today}
        values={state.values ?? initialValues}
        errors={state.fieldErrors}
        sendState={sendState}
      />
      {state.message && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
      {state.saved && (
        <p role="status" className="text-sm text-success">
          Changes saved.
        </p>
      )}
      <button type="submit" className={buttonClass} disabled={pending}>
        {pending ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}
