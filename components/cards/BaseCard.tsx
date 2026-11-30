import type { ReactNode } from "react";
import "./listing-card.css";

interface BaseCardProps {
  children: ReactNode;
  className?: string;
  /** Tints the card's accents (chips, icons, crest) by activity. */
  category?: string;
}

export function BaseCard({ children, className = "", category }: BaseCardProps) {
  return (
    <article data-reveal-item data-category={category} className={`listing-card motion-card group relative flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-[var(--shadow-card)] ${className}`}>
      {children}
    </article>
  );
}
