import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type SectionHeaderProps = {
  id?: string;
  as?: "h1" | "h2";
  eyebrow?: string;
  title: string;
  titleHref?: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  action?: ReactNode;
  className?: string;
};

export function SectionHeader({
  id,
  as: Heading = "h2",
  eyebrow,
  title,
  titleHref,
  description,
  href,
  linkLabel = "View all",
  action,
  className,
}: SectionHeaderProps) {
  return (
    <header
      className={cn(
        "grid min-w-0 items-center gap-x-3 sm:gap-x-6",
        Boolean(action || href) && "grid-cols-[minmax(0,1fr)_auto]",
        className,
      )}
    >
      {eyebrow ? <p className="ui-kicker col-span-full mb-2 [overflow-wrap:anywhere]">{eyebrow}</p> : null}
      <Heading
        id={id}
        className={cn(
          "min-w-0 text-balance font-bold leading-none text-[var(--ink)] [overflow-wrap:anywhere]",
          Heading === "h1" ? "text-4xl sm:text-5xl" : "text-3xl sm:text-4xl",
        )}
      >
        {titleHref ? (
          <Link href={titleHref} className="rounded-sm hover:text-[var(--brand-coral-strong)] focus-visible:text-[var(--brand-coral-strong)] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--brand-coral-strong)]">
            <span className="ui-nav-label inline-block max-w-full">{title}</span>
          </Link>
        ) : title}
      </Heading>
      {action ?? (href ? (
        <Link
          href={href}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-sm text-sm font-semibold text-[var(--ink-muted)] hover:text-[var(--brand-coral-strong)] focus-visible:text-[var(--brand-coral-strong)] motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--brand-coral-strong)]"
        >
          <span className="ui-nav-label">{linkLabel}</span>
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </Link>
      ) : null)}
      {description ? (
        <p className="col-span-full mt-2 max-w-2xl text-sm leading-6 text-[var(--ink-muted)]">
          {description}
        </p>
      ) : null}
    </header>
  );
}

export default SectionHeader;
