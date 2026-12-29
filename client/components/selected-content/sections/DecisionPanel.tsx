import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, Star } from "lucide-react";
import { TmdbImage as Image } from "@/components/ui/TmdbImage";
import SectionHeader from "@/components/ui/SectionHeader";
import type { MovieDetailsData, TrailerData, TvDetailsData } from "@/components/selected-content/types";
import { tmdbImage } from "@/lib/tmdb";
import TrailerBackground from "./TrailerBackground";
import { AudienceMood } from "../AudienceMood";

type DecisionPanelProps = {
  data: MovieDetailsData | TvDetailsData;
  trailers?: TrailerData[];
  children?: ReactNode;
  topMoods?: Array<{ emoji: string; count: number }>;
  totalMoodVotes?: number;
  reviewStats?: { totalRatings: number; averageRating: number } | null;
};

export default function DecisionPanel({
  data,
  trailers = [],
  topMoods = [],
  totalMoodVotes,
  reviewStats,
  children,
}: DecisionPanelProps) {
  const info = data.info;
  const mediaPath = info.content_type === "tv" ? "tv" : "movies";
  const appRating = reviewStats?.totalRatings ? reviewStats.averageRating : null;
  const rating = appRating ?? info.vote_average;
  const ratingLabel = appRating !== null ? "Moodies" : "TMDb";
  const firstTrailer = [data.trailer, ...trailers].find(
    (video) => video?.key && (!video.site || video.site.toLowerCase() === "youtube"),
  );

  return (
    <section className="relative isolate overflow-hidden bg-surface-0" aria-labelledby="decision-heading">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute inset-0 opacity-35">
          {info.backdrop_path ? (
            <Image src={tmdbImage(info.backdrop_path, "original")} alt="" fill sizes="100vw" className="object-cover" />
          ) : null}
          {firstTrailer?.key ? <TrailerBackground videoKey={firstTrailer.key} /> : null}
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-surface-0 via-surface-0/70 to-surface-0 sm:via-surface-0/55" />
      </div>
      <div className="ui-shell relative py-6 sm:py-10">
        <div className="mb-5 sm:mb-8">
          <SectionHeader
            id="decision-heading"
            eyebrow="Audience verdict"
            title="Does this fit your mood?"
            description={`See how viewers felt about ${info.title}.`}
            action={<Link href={"/" + mediaPath + "/" + info.id + "/reviews"} className="ui-primary-action rounded-full shadow-none hover:transform-none max-sm:w-11 max-sm:px-0" aria-label="Read reviews">
              <span className="hidden sm:inline">Read reviews</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>}
          />
          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--ink-muted)]">
            {rating > 0 ? <>
              <Star className="h-4 w-4 text-[var(--brand-gold)]" aria-hidden="true" />
              <span><strong className="font-semibold tabular-nums text-[var(--ink)]">{rating.toFixed(1)}</strong>/10 {ratingLabel}</span>
            </> : <span>No score yet</span>}
            {reviewStats?.totalRatings ? <>
              <span aria-hidden="true">&middot;</span>
              <span>{reviewStats.totalRatings.toLocaleString()} {reviewStats.totalRatings === 1 ? "rating" : "ratings"}</span>
            </> : null}
          </p>
        </div>
        <AudienceMood moods={topMoods} totalVotes={totalMoodVotes} />
        {children ? <div className="mt-6 min-w-0 sm:mt-10">{children}</div> : null}
      </div>
    </section>
  );
}
