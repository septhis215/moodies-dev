import type { ReactNode } from "react";
import { TmdbImage } from "@/components/ui/TmdbImage";
import { tmdbImage } from "@/lib/tmdb";
import styles from "./profile-layout.module.css";

export function ProfileMasthead({
  headingId,
  title,
  label,
  avatar,
  details,
  actions,
  artwork,
  mascot,
}: {
  headingId: string;
  title: string;
  label: string;
  avatar?: ReactNode;
  details?: ReactNode;
  actions?: ReactNode;
  artwork?: { backdrop?: string | null; poster?: string | null }[];
  mascot?: string;
}) {
  const backdrop = tmdbImage(artwork?.find((item) => item.backdrop)?.backdrop, "backdropHero");
  const poster = backdrop ? null : tmdbImage(artwork?.find((item) => item.poster)?.poster, "posterLarge");
  const cover = backdrop ?? poster;
  return (
    <header className={styles.masthead} aria-labelledby={headingId}>
      {cover ? (
        <div className={poster ? styles.posterCover : styles.cover} aria-hidden="true">
          <TmdbImage src={cover} alt="" fill loading="eager" sizes={poster ? "(min-width: 640px) 420px, 70vw" : "100vw"} className="object-cover" />
        </div>
      ) : mascot ? (
        <div className={styles.mastheadMascot} aria-hidden="true">
          <TmdbImage src={mascot} alt="" fill sizes="(min-width: 768px) 224px, 144px" className="object-contain" />
        </div>
      ) : null}
      <div className={`ui-shell ${styles.mastheadBody}`}>
        <div className={styles.identity}>
          {avatar}
          <div className="min-w-0">
            <p className="ui-kicker mb-2">{label}</p>
            <h1 id={headingId} className="wrap-anywhere text-4xl font-bold leading-none text-[var(--ink)] sm:text-6xl">
              {title}
            </h1>
            {details && <div className="mt-2 text-sm leading-6 text-[var(--ink-muted)]">{details}</div>}
          </div>
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </header>
  );
}

export function ProfileStats({ label, items }: {
  label: string;
  items: { label: string; value: string | number }[];
}) {
  if (items.length === 0) return null;
  return (
    <dl aria-label={label} className={styles.stats}>
      {items.map((item) => (
        <div key={item.label} className={styles.stat}>
          <dt>{item.label}</dt>
          <dd data-display>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
