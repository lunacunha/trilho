// Header navigation by role. Reads the session, so it renders inside <Suspense>.
import { signOut } from "@/app/actions";
import { NavLinks, navItemClass } from "@/components/nav-links";
import { initials } from "@/lib/display";
import { getCurrentUser } from "@/lib/session";

const LINKS = {
  student: [
    { href: "/pipeline", label: "Pipeline", also: ["/applications", "/companies"] },
    { href: "/settings/privacy", label: "Privacy" },
  ],
  career_service: [{ href: "/admin/overview", label: "Dashboard" }],
} as const;

export async function Nav() {
  const user = await getCurrentUser();
  if (!user) return null;
  return (
    <nav aria-label="Main" className="flex flex-wrap items-center gap-2 text-sm">
      <NavLinks links={LINKS[user.role]} />
      <AccountIndicator name={user.name} careerService={user.role === "career_service"} />
      <form action={signOut}>
        <button type="submit" className={navItemClass}>
          Sign out
        </button>
      </form>
    </nav>
  );
}

/**
 * Initials circle plus the account name (never the email). On narrow screens only the circle shows;
 * the name stays available to screen readers. Colours: accent on surface-muted, fg / fg-muted on
 * surface-header (all checked in tests/unit/contrast.test.ts).
 */
function AccountIndicator({ name, careerService }: { name: string; careerService: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 px-1">
      <span
        aria-hidden="true"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold text-accent"
      >
        {initials(name)}
      </span>
      <span className="sr-only sm:not-sr-only sm:flex sm:flex-col sm:leading-tight">
        <span className="sr-only">Signed in as </span>
        <span className="max-w-48 truncate font-medium text-fg">{name}</span>
        {careerService && <span className="text-xs text-fg-muted">Career Service</span>}
      </span>
    </span>
  );
}
