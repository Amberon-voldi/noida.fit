"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { CalendarDays, Compass, House, LoaderCircle, UserRound, Users, type LucideIcon } from "lucide-react";

const LINKS = [
  { href: "/home", label: "Home", icon: House, prefixes: ["/home"] },
  { href: "/discover", label: "Discover", icon: Compass, prefixes: ["/discover", "/search", "/activities", "/places", "/place"] },
  { href: "/events", label: "Events", icon: CalendarDays, prefixes: ["/events", "/event"] },
  { href: "/communities", label: "Groups", icon: Users, prefixes: ["/communities", "/community"] },
  { href: "/account", label: "Account", icon: UserRound, prefixes: ["/account", "/fitness-id", "/login", "/signup"] },
];

/**
 * WCAG 2.2 — 2.4.11 Focus Not Obscured. The dock floats above the page, and a browser will not
 * scroll a control that is already inside the viewport, so keyboard focus can land entirely
 * behind the dock. Lift anything that would be covered back above it.
 */
function useFocusClearOfDock(panel: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    function onFocusIn(event: FocusEvent) {
      const target = event.target;
      const dock = panel.current;
      if (!(target instanceof HTMLElement) || !dock || dock.contains(target)) return;
      // Only keyboard focus needs lifting. A tap focuses what was touched (or <main>, via
      // tabIndex=-1), and scrolling then would move the page under the finger mid-click.
      if (!target.matches(":focus-visible")) return;
      const bar = dock.getBoundingClientRect();
      // A hidden dock (tablet and above) measures zero and covers nothing.
      if (bar.height === 0) return;
      const box = target.getBoundingClientRect();
      // A region taller than the space above the dock (e.g. <main> after "Skip to content") cannot be cleared.
      if (box.bottom <= bar.top || box.height >= bar.top) return;
      window.scrollBy({ top: box.bottom - bar.top + 12, behavior: "instant" });
    }
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [panel]);
}

function DockItem({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  const { pending } = useLinkStatus();
  return <>
    <span className="mobile-dock-icon-frame" data-nav-pending={pending}>
      <Icon className={`mobile-dock-icon h-5 w-5 ${pending ? "opacity-0" : ""}`} aria-hidden="true" />
      {pending && <LoaderCircle className="absolute inset-0 h-5 w-5 animate-spin" aria-hidden="true" />}
    </span>
    <span>{label}</span>
    {pending && <span role="status" className="sr-only">Opening {label}…</span>}
  </>;
}

export function MobileBottomNav() {
  const pathname = usePathname();
  const panel = useRef<HTMLDivElement>(null);
  useFocusClearOfDock(panel);
  // The landing page, event pages (their Get ticket bar takes the bottom edge) and the tournament page have no dock.
  if (pathname === "/" || pathname === "/winter-rally" || pathname.startsWith("/event/")) return null;
  const activeIndex = LINKS.findIndex(({ prefixes }) => prefixes.some(prefix => pathname === prefix || (prefix !== "/" && pathname.startsWith(`${prefix}/`))));

  return (
    <nav aria-label="Quick navigation" className="mobile-dock lg:hidden">
      <div ref={panel} className="mobile-dock-inner" style={{ "--active-tab": Math.max(activeIndex, 0) } as CSSProperties}>
      <span className="mobile-dock-indicator" aria-hidden="true" style={{ opacity: activeIndex < 0 ? 0 : 1 }} />
      {LINKS.map(({ href, label, icon: Icon }, index) => {
        const active = index === activeIndex;
        return (
          <Link key={href} href={href} prefetch={false} aria-label={label} aria-current={active ? "page" : undefined} className={`mobile-dock-link ${active ? "text-velocity" : "text-text-secondary hover:text-white"}`}>
            <DockItem icon={Icon} label={label} />
          </Link>
        );
      })}
      </div>
    </nav>
  );
}
