import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { ChannelChart } from "@/components/channel-chart";
import { ClockIcon, InfoIcon, UsersIcon } from "@/components/icons";
import { cardClass, cardTitleClass } from "@/components/ui";
import { lisbonToday } from "@/lib/rules/dates";
import { getDashboard } from "@/lib/services/dashboard";
import { AccessDeniedError } from "@/lib/services/errors";
import type { Dashboard, DashboardRow } from "@/lib/services/types";
import { requireArea } from "@/lib/session";

export const metadata: Metadata = { title: "Dashboard · Trilho" };

// S5 · US07. Aggregated, anonymous data only: no names, emails or per-student rows (US07-4).
export default function AdminOverviewPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8">
      <h1 className="mb-3 text-3xl font-semibold">Career Service dashboard</h1>
      <p className="mb-8 flex items-start gap-2 rounded-xl bg-surface-muted px-4 py-3 text-sm text-fg">
        <InfoIcon className="mt-0.5 size-4 text-accent" />
        <span>
          Only students who consented are counted. Companies and channels with fewer than 5 applications are hidden.
        </span>
      </p>
      <Suspense fallback={<p>Loading…</p>}>
        <DashboardContent />
      </Suspense>
    </main>
  );
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const days = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(1)} days`;

async function DashboardContent() {
  const user = await requireArea("career_service");
  await connection(); // calculated on every request; consent changes apply immediately

  let dashboard: Dashboard;
  try {
    dashboard = await getDashboard(user, lisbonToday(new Date()));
  } catch (error) {
    if (error instanceof AccessDeniedError) redirect("/access-denied");
    throw error;
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="indicators">
        <h2 id="indicators" className="sr-only">
          Indicators
        </h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Indicator
            icon={<UsersIcon className="size-5" />}
            label="Active students"
            value={String(dashboard.activeStudents)}
            hint="Last 30 days"
          />
          <Indicator
            icon={<ClockIcon className="size-5" />}
            label="Median time to first reply"
            value={dashboard.medianDaysToFirstReply === null ? "Not enough data yet" : days(dashboard.medianDaysToFirstReply)}
          />
        </dl>
      </section>

      {/* Full width: the chart. Decorative for screen readers; the Channels table below has the same data */}
      <section aria-labelledby="channels" className={cardClass}>
        <h2 id="channels" className={`${cardTitleClass} mb-3`}>
          Channel comparison
        </h2>
        {dashboard.channels.length > 0 ? (
          <ChannelChart rows={dashboard.channels} />
        ) : (
          <p className="text-fg-muted">No channel has 5 or more applications yet.</p>
        )}
      </section>

      {/* Side by side on desktop; stacked on mobile (Companies first, then Channels) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section aria-labelledby="companies" className={cardClass}>
          <h2 id="companies" className={`${cardTitleClass} mb-3`}>
            Companies
          </h2>
          <RateTable
            caption="Applications and reply rate per company, by number of applications"
            firstColumn="Company"
            rows={dashboard.companies}
            empty="No company has 5 or more applications yet."
          />
        </section>

        <section aria-labelledby="channel-table" className={cardClass}>
          <h2 id="channel-table" className={`${cardTitleClass} mb-3`}>
            Channels
          </h2>
          <RateTable
            caption="Applications and reply rate per channel"
            firstColumn="Channel"
            rows={dashboard.channels}
            empty="No channel has 5 or more applications yet."
          />
        </section>
      </div>
    </div>
  );
}

function Indicator({ icon, label, value, hint }: { icon: ReactNode; label: string; value: string; hint?: string }) {
  return (
    // Only dt/dd inside a dl group: the decorative icon sits inside the dt
    <div className={cardClass}>
      <dt className="flex items-center gap-3 text-sm text-fg-muted">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-accent">
          {icon}
        </span>
        {label}
      </dt>
      <dd className="mt-3 text-3xl font-semibold text-accent">{value}</dd>
      {hint && <dd className="text-sm text-fg-muted">{hint}</dd>}
    </div>
  );
}

function RateTable({
  caption,
  firstColumn,
  rows,
  empty,
}: {
  caption: string;
  firstColumn: string;
  rows: DashboardRow[];
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-fg-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pr-4">
              {firstColumn}
            </th>
            <th scope="col" className="py-2 pr-4 text-right">
              Applications
            </th>
            <th scope="col" className="py-2 text-right">
              Reply rate
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name} className="border-b border-border-subtle">
              <th scope="row" className="py-2 pr-4 font-normal">
                {row.name}
              </th>
              <td className="py-2 pr-4 text-right">{row.applications}</td>
              <td className="py-2 text-right">
                <span className="inline-flex items-center justify-end gap-2">
                  {/* Decorative: the percentage next to it is the value */}
                  <span aria-hidden="true" className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-muted">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${Math.min(100, Math.max(0, row.replyRate * 100))}%` }}
                    />
                  </span>
                  <span className="w-10 tabular-nums">{percent(row.replyRate)}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
