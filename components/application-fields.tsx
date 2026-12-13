"use client";

// The application fields (US02, US04-4, US17), shared by the new and edit forms.
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { FormField, SelectField } from "@/components/form-field";
import { CHANNELS, JOB_TYPES, SECTORS, type SendState } from "@/lib/fixed-lists";

export type ApplicationField =
  | "company"
  | "roleTitle"
  | "sector"
  | "channel"
  | "jobType"
  | "sendState"
  | "dateSent"
  | "deadline";

type Props = {
  today: string;
  values?: Partial<Record<ApplicationField, string>>;
  errors?: Partial<Record<ApplicationField, string[]>>;
  /**
   * "choose": the new form, where the student picks Sent (default) or Draft (US17-1).
   * "sent" / "draft": the edit form keeps the application's state; a draft is sent only
   * through "Mark as sent" (US17-3).
   */
  sendState?: "choose" | SendState;
};

const SUGGESTION_DELAY_MS = 200;

const SEND_STATE_OPTIONS: { value: SendState; label: string }[] = [
  { value: "sent", label: "Sent" },
  { value: "draft", label: "Not sent yet (draft)" },
];

export function ApplicationFields({ today, values, errors = {}, sendState = "choose" }: Props) {
  const suggestions = useCompanySuggestions();
  const [chosen, setChosen] = useState<SendState>(
    sendState !== "choose" ? sendState : values?.sendState === "draft" ? "draft" : "sent",
  );
  return (
    <>
      <FormField
        id="company"
        label="Company"
        autoComplete="off"
        list="company-suggestions"
        defaultValue={values?.company}
        errors={errors.company}
        onChange={suggestions.onChange}
      />
      <datalist id="company-suggestions">
        {suggestions.names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <FormField
        id="roleTitle"
        label="Role"
        autoComplete="off"
        defaultValue={values?.roleTitle}
        errors={errors.roleTitle}
      />
      <SelectField
        id="sector"
        label="Sector"
        options={SECTORS}
        placeholder="Choose a sector"
        defaultValue={values?.sector}
        errors={errors.sector}
      />
      <SelectField
        id="channel"
        label="Channel"
        options={CHANNELS}
        placeholder="Choose a channel"
        defaultValue={values?.channel}
        errors={errors.channel}
      />
      <SelectField
        id="jobType"
        label="Job type"
        options={JOB_TYPES}
        placeholder="Choose a job type"
        defaultValue={values?.jobType}
        errors={errors.jobType}
      />
      {sendState === "choose" ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-semibold text-accent">Status</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {SEND_STATE_OPTIONS.map((option) => (
              <label key={option.value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="sendState"
                  value={option.value}
                  checked={chosen === option.value}
                  onChange={() => setChosen(option.value)}
                  className="h-4 w-4 accent-primary"
                />
                {option.label}
              </label>
            ))}
          </div>
          {errors.sendState?.length ? <p className="text-sm text-danger">{errors.sendState.join(" ")}</p> : null}
        </fieldset>
      ) : (
        <input type="hidden" name="sendState" value={sendState} />
      )}
      {chosen === "sent" ? (
        <FormField
          id="dateSent"
          label="Date sent"
          type="date"
          max={today}
          defaultValue={values?.dateSent || today}
          errors={errors.dateSent}
        />
      ) : (
        <FormField
          id="deadline"
          label="Deadline (optional)"
          type="date"
          optional
          hint="The last day to send the application, if the job ad has one."
          defaultValue={values?.deadline}
          errors={errors.deadline}
        />
      )}
    </>
  );
}

/** US02-4: fetches up to 5 matching company names while the student types. */
function useCompanySuggestions() {
  const [names, setNames] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      inFlight.current?.abort();
    },
    [],
  );

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const query = event.target.value.trim();
    if (timer.current) clearTimeout(timer.current);
    inFlight.current?.abort();
    if (query === "") {
      setNames([]);
      return;
    }
    timer.current = setTimeout(async () => {
      const controller = new AbortController();
      inFlight.current = controller;
      try {
        const res = await fetch(`/api/companies/suggestions?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return; // suggestions are a convenience: the form still works without them
        const data = (await res.json()) as { id: string; name: string }[];
        setNames(data.map((c) => c.name));
      } catch {
        // aborted or offline: keep the current suggestions
      }
    }, SUGGESTION_DELAY_MS);
  }

  return { names, onChange };
}
