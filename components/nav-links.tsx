"use client";
// Header links; the current page is a soft green pill (mockup S1).
import Link from "next/link";
import { usePathname } from "next/navigation";

export const navItemClass =
  "inline-flex min-h-11 items-center rounded-full px-3 font-medium text-fg-muted hover:bg-surface-muted hover:text-fg focus:outline-2 focus:outline-focus";

type NavLink = { href: string; label: string; /** Other sections that belong to this item. */ also?: readonly string[] };

const within = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export function NavLinks({ links }: { links: readonly NavLink[] }) {
  const pathname = usePathname();
  return links.map((l) => {
    const active = [l.href, ...(l.also ?? [])].some((base) => within(pathname, base));
    return (
      <Link
        key={l.href}
        href={l.href}
        aria-current={active ? "page" : undefined}
        className={`${navItemClass} aria-[current=page]:bg-surface-muted aria-[current=page]:font-semibold aria-[current=page]:text-accent`}
      >
        {l.label}
      </Link>
    );
  });
}
