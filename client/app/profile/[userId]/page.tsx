"use client";

import { tmdbImage } from "@/lib/tmdb";
import React, { useEffect, useMemo, useState } from "react";
import PageSkeleton from "@/components/loading/PageSkeleton";
import Link from "next/link";
import { PosterActions } from "@/components/ui/PosterActions";
import { TmdbImage as Image } from "@/components/ui/TmdbImage";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Award,
  Bookmark,
  ArrowUpRight,
  Film,
  Heart,
  Medal,
  Star,
  Tv,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/app/context/AuthProvider";
import { BadgeMascot } from "@/components/ui/BadgeMascot";
import { resolveBadgeMascot } from "@/lib/badge-mascots";
import { fetchMediaSummary } from "@/lib/mediaApi";
import { ProfileMasthead, ProfileStats } from "../ProfileLayout";
import styles from "../profile-layout.module.css";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "https://dev.api.moodies.tech/api";
const PUBLIC_IMAGE_PATH_PATTERN =
  /^\/images\/.+\.(?:png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i;
const REVIEW_MOOD_LABELS: Record<string, string> = {
  amazing: "Amazing",
  "loved-it": "Loved it",
  "enjoyed-it": "Enjoyed",
  "its-okay": "It's okay",
  meh: "Meh",
  "skip-it": "Disliked",
};

type PublicUser = {
  id: string;
  username: string;
  name?: string | null;
  avatarUrl?: string | null;
  createdAt?: string | null;
};

type ProfileDisclosure = {
  profileInfo: boolean;
  watchlist: boolean;
  reviews: boolean;
  liked: boolean;
  badges: boolean;
  recentActivity: boolean;
};

type PublicReview = {
  id: string;
  tmdbId: number;
  mediaType: "MOVIE" | "TV";
  rating: number;
  content: string;
  moodEmojis: string[];
  status: string;
  createdAt: string;
  tmdbTitle?: string;
  tmdbPoster?: string | null;
  tmdbBackdrop?: string | null;
  tmdbYear?: string;
};

type PublicProfile = {
  user: PublicUser;
  disclosure: ProfileDisclosure;
  stats: {
    totalReviews: number;
    movieReviews: number;
    tvReviews: number;
    averageRating: number;
    topMoods: Array<{ emoji: string; count: number }>;
  };
  reviews: PublicReview[];
  watchlist: { movieId: string[]; seriesId: string[] };
  liked: { movieId: string[]; seriesId: string[] };
  badges: Array<{ id: string; badgeType: string; awardedAt: string }>;
  achievements: Array<{
    achievement: {
      key: string;
      title: string;
      description: string;
      category: string;
      reasoningTemplate: string;
      lockedHint: string;
    };
    badge: {
      badgeName: string;
      icon: string;
      rarity: string;
      mascotMood: string;
      mascotMotion: string;
    } | null;
    progress: {
      currentProgress: number;
      completionPercentage: number;
      unlocked: boolean;
      unlockedAt?: string | null;
    };
  }>;
  recentActivity: Array<{ type: string; label: string; createdAt: string }>;
};

type PublicListItem = {
  id: string;
  mediaType: "MOVIE" | "TV";
  title: string;
  poster?: string | null;
  backdrop?: string | null;
  year?: string;
  releaseDate?: string | null;
  status?: string | null;
};

function avatarSrc(avatarUrl?: string | null) {
  if (!avatarUrl) return null;
  if (avatarUrl.startsWith("data:")) return avatarUrl;
  if (avatarUrl.startsWith("http://") || avatarUrl.startsWith("https://")) {
    return avatarUrl;
  }
  if (avatarUrl.startsWith("/http")) return avatarUrl.slice(1);
  return tmdbImage(avatarUrl, "w185");
}

function posterSrc(path?: string | null) {
  return path ? tmdbImage(path, "w342") : null;
}

function isPublicImagePath(value: string) {
  return PUBLIC_IMAGE_PATH_PATTERN.test(value.trim());
}

function moodKeyFromValue(value: string) {
  const cleanValue = value.trim().split(/[?#]/)[0] ?? "";
  const fileName = cleanValue.split("/").pop() ?? cleanValue;
  return fileName.replace(/\.[^.]+$/, "").toLowerCase();
}

function titleCaseMoodKey(key: string) {
  return key
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function moodLabelFromValue(value?: string | null) {
  const trimmedValue = value?.trim();
  if (!trimmedValue) return "Mood";

  const key = moodKeyFromValue(trimmedValue);
  if (REVIEW_MOOD_LABELS[key]) return REVIEW_MOOD_LABELS[key];

  return isPublicImagePath(trimmedValue)
    ? titleCaseMoodKey(key)
    : trimmedValue;
}

function MoodBadge({
  value,
  count,
  compact = false,
}: {
  value: string;
  count?: number;
  compact?: boolean;
}) {
  const trimmedValue = value.trim();
  const hasImage = isPublicImagePath(trimmedValue);
  const label = moodLabelFromValue(trimmedValue);

  return (
    <span
      title={label}
      className={`inline-flex max-w-full items-center gap-2 border border-[var(--surface-border)] bg-[var(--surface-1)] ${
        compact ? "py-1 pl-1 pr-2" : "py-1.5 pl-1.5 pr-3"
      } text-white/80`}
    >
      {hasImage ? (
        <span
          className={`flex shrink-0 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/[0.08] ${
            compact ? "h-6 w-6" : "h-7 w-7"
          }`}
        >
          <Image
            src={trimmedValue}
            alt=""
            aria-hidden="true"
            width={compact ? 20 : 24}
            height={compact ? 20 : 24}
            className="h-5 w-5 object-contain"
          />
        </span>
      ) : (
        <span className={compact ? "text-sm leading-none" : "text-base"}>
          {trimmedValue}
        </span>
      )}
      {hasImage && (
        <span
          className={`truncate font-semibold text-[var(--ink)] ${
            compact ? "max-w-[7rem] text-xs" : "max-w-[9rem] text-xs"
          }`}
        >
          {label}
        </span>
      )}
      {typeof count === "number" && (
        <span className="text-xs text-[var(--ink-muted)]">{count}</span>
      )}
    </span>
  );
}

async function fetchTmdbListItem(
  mediaType: "MOVIE" | "TV",
  id: string,
): Promise<PublicListItem> {
  const type = mediaType === "TV" ? "tv" : "movie";
  const fallback = `${mediaType === "TV" ? "TV" : "Movie"} #${id}`;
  try {
    const detail = await fetchMediaSummary(type, id);
    if (!detail) return { id, mediaType, title: fallback };
    const title = detail.title || fallback;
    const date = detail.release_date || detail.first_air_date;
    return {
      id,
      mediaType,
      title,
      poster: detail.poster_path,
      backdrop: detail.backdrop_path,
      year: date ? date.slice(0, 4) : undefined,
      releaseDate: date,
      status: detail.status,
    };
  } catch {
    return { id, mediaType, title: fallback };
  }
}

export default function PublicProfilePage() {
  const params = useParams<{ userId: string }>();
  const profileId = params.userId;
  const { user: currentUser } = useAuth();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [watchlistItems, setWatchlistItems] = useState<PublicListItem[]>([]);
  const [likedItems, setLikedItems] = useState<PublicListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<"all" | "MOVIE" | "TV">(
    "all",
  );

  const [reviewLimit, setReviewLimit] = useState(6);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      setLoading(true);
      setError(null);
      setReviewLimit(6);

      try {
        const res = await fetch(
          `${API_BASE}/reviews/users/${encodeURIComponent(profileId)}/profile?limit=80`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          throw new Error(
            res.status === 404
              ? "This profile does not exist."
              : "Unable to load this profile.",
          );
        }

        const data: PublicProfile = await res.json();
        const enrichedReviews = await Promise.all(
          (data.disclosure?.reviews === false ? [] : data.reviews).map(async (review) => {
            const type = review.mediaType === "TV" ? "tv" : "movie";
            const detail = await fetchMediaSummary(type, review.tmdbId).catch(() => null);
            const title = detail?.title;
            const date = detail?.release_date || detail?.first_air_date;

            return {
              ...review,
              tmdbTitle:
                title ||
                `${review.mediaType === "TV" ? "TV" : "Movie"} #${review.tmdbId}`,
              tmdbPoster: detail?.poster_path ?? null,
              tmdbBackdrop: detail?.backdrop_path ?? null,
              tmdbYear: date ? date.slice(0, 4) : undefined,
            };
          }),
        );
        const watchlistIds = [
          ...(data.watchlist?.movieId ?? []).map((id) => ({
            id,
            mediaType: "MOVIE" as const,
          })),
          ...(data.watchlist?.seriesId ?? []).map((id) => ({
            id,
            mediaType: "TV" as const,
          })),
        ];
        const likedIds = [
          ...(data.liked?.movieId ?? []).map((id) => ({
            id,
            mediaType: "MOVIE" as const,
          })),
          ...(data.liked?.seriesId ?? []).map((id) => ({
            id,
            mediaType: "TV" as const,
          })),
        ];
        const [enrichedWatchlist, enrichedLiked] = await Promise.all([
          Promise.all(
            (data.disclosure?.watchlist ? watchlistIds : [])
              .slice(0, 12)
              .map((item) => fetchTmdbListItem(item.mediaType, item.id)),
          ),
          Promise.all(
            (data.disclosure?.liked ? likedIds : [])
              .slice(0, 12)
              .map((item) => fetchTmdbListItem(item.mediaType, item.id)),
          ),
        ]);

        if (!cancelled) {
          setProfile({ ...data, reviews: enrichedReviews });
          setWatchlistItems(enrichedWatchlist);
          setLikedItems(enrichedLiked);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to load this profile.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (profileId) loadProfile();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  const filteredReviews = useMemo(() => {
    if (!profile) return [];
    if (reviewFilter === "all") return profile.reviews;
    return profile.reviews.filter(
      (review) => review.mediaType === reviewFilter,
    );
  }, [profile, reviewFilter]);

  const ownProfile = Boolean(
    currentUser?.id && profile?.user.id === currentUser.id,
  );
  const disclosure = profile?.disclosure ?? {
    profileInfo: true,
    watchlist: false,
    reviews: true,
    liked: false,
    badges: true,
    recentActivity: true,
  };
  if (loading) return <PageSkeleton variant="profile" />;

  if (error || !profile) {
    return (
      <main className="min-h-screen bg-[var(--surface-0)] text-[var(--ink)]">
        <div className="ui-shell flex min-h-[72vh] items-center justify-center">
          <div className="w-full max-w-lg border border-[var(--surface-border)] bg-[var(--surface-1)] p-8 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center text-[var(--ink-muted)]">
              <UserRound size={24} />
            </div>
            <h1 className="text-3xl font-bold leading-none">Profile unavailable</h1>
            <p className="mt-3 text-sm leading-6 text-[var(--ink-muted)]">{error}</p>
            <Link
              href="/"
              className="ui-primary-action mt-6 inline-flex items-center gap-2"
            >
              <ArrowLeft size={16} />
              Back home
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const displayName = (disclosure.profileInfo && profile.user.name) || profile.user.username || "Moodies member";
  const avatar = disclosure.profileInfo ? avatarSrc(profile.user.avatarUrl) : null;
  const memberSince = disclosure.profileInfo && profile.user.createdAt
    ? new Date(profile.user.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : null;
  const artwork = [
    ...(disclosure.reviews ? profile.reviews.map((review) => ({ backdrop: review.tmdbBackdrop, poster: review.tmdbPoster })) : []),
    ...(disclosure.watchlist ? watchlistItems : []),
    ...(disclosure.liked ? likedItems : []),
  ];
  const hasMoods = disclosure.reviews && profile.stats.topMoods.length > 0;
  const hasActivity = disclosure.recentActivity && profile.recentActivity.length > 0;
  const hasSidebar = hasMoods || disclosure.badges || hasActivity;
  const hasCollection = disclosure.reviews || disclosure.watchlist || disclosure.liked;
  const watchlistCount = disclosure.watchlist ? profile.watchlist.movieId.length + profile.watchlist.seriesId.length : 0;
  const likedCount = disclosure.liked ? profile.liked.movieId.length + profile.liked.seriesId.length : 0;
  const sections = [
    disclosure.reviews && { id: "profile-reviews", label: "Reviews", icon: Star },
    disclosure.watchlist && { id: "profile-watchlist", label: "Watchlist", icon: Bookmark },
    disclosure.liked && { id: "profile-liked", label: "Likes", icon: Heart },
    hasActivity && { id: "profile-activity", label: "Activity", icon: null },
  ].filter((section) => section !== false);
  const stats = [
    ...(disclosure.reviews ? [
      { label: "Reviews", value: profile.stats.totalReviews },
      { label: "Avg rating", value: profile.stats.totalReviews ? `${(profile.stats.averageRating / 2).toFixed(1)}/5` : "—" },
    ] : []),
    ...(disclosure.watchlist ? [{ label: "Saved titles", value: watchlistCount }] : []),
    ...(disclosure.liked ? [{ label: "Liked titles", value: likedCount }] : []),
  ];

  return (
    <main className="min-h-screen bg-[var(--surface-0)] text-[var(--ink)]">
      <ProfileMasthead
        headingId="public-profile-heading"
        label="Moodies member"
        title={displayName}
        artwork={artwork}
        mascot="/images/moodies-mascot.png"
        avatar={
          <span className={styles.avatar} aria-hidden="true">
            {avatar ? (
              <Image src={avatar} alt="" fill unoptimized sizes="(max-width: 639px) 60px, 96px" className="object-cover" referrerPolicy="no-referrer" />
            ) : Array.from(displayName)[0]?.toUpperCase()}
          </span>
        }
        details={
          <div className="flex flex-wrap gap-x-3">
            <span className="wrap-anywhere">@{profile.user.username}</span>
            {memberSince && <span>Joined {memberSince}</span>}
          </div>
        }
        actions={ownProfile ? (
          <Link href="/profile" className="ui-secondary-action gap-2">
            View my profile <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        ) : undefined}
      />

      <div className={`ui-shell ${styles.page} space-y-5 sm:space-y-8`}>
        {(sections.length > 0 || stats.length > 0) && (
          <div className={styles.overviewBar}>
            {sections.length > 0 && (
              <nav className={styles.sectionNav} aria-label="Public profile sections">
                {sections.map(({ id, label, icon: Icon }) => (
                  <a key={id} href={`#${id}`}>
                    {Icon && <Icon size={15} aria-hidden="true" />}
                    {label}
                  </a>
                ))}
              </nav>
            )}
            <ProfileStats label="Public profile statistics" items={stats} />
          </div>
        )}

        <div className={hasSidebar && hasCollection ? styles.columns : "space-y-5"}>
          {hasCollection && (
            <div className="min-w-0 space-y-8 sm:space-y-10">
              {disclosure.reviews && (
                <section id="profile-reviews" className={styles.anchor} aria-labelledby="public-reviews-heading">
                  <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:gap-4">
                    <h2 id="public-reviews-heading" className="text-2xl font-bold leading-none sm:text-4xl">Public reviews</h2>
                    <div className="inline-flex rounded-lg border border-[var(--surface-border)] bg-[var(--surface-1)] p-0.5" role="group" aria-label="Filter public reviews">
                      {([["all", "All"], ["MOVIE", "Movies"], ["TV", "TV"]] as const).map(([filter, label]) => (
                        <button
                          key={filter}
                          type="button"
                          aria-pressed={reviewFilter === filter}
                          onClick={() => {
                            setReviewFilter(filter);
                            setReviewLimit(6);
                          }}
                          className="min-h-11 min-w-11 rounded-md px-2 text-sm font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] aria-pressed:bg-[var(--surface-2)] aria-pressed:text-[var(--ink)] sm:px-3"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {filteredReviews.length === 0 ? (
                    <p className={`text-sm text-[var(--ink-muted)] ${styles.panel}`}>
                      {reviewFilter === "all" ? "No public reviews yet." : "No reviews in this filter."}
                    </p>
                  ) : (
                    <div>
                      {filteredReviews.slice(0, reviewLimit).map((review) => (
                        <ReviewRow key={review.id} review={review} />
                      ))}
                      {filteredReviews.length > reviewLimit && (
                        <button type="button" className="ui-secondary-action" onClick={() => setReviewLimit((limit) => limit + 6)}>
                          Show more reviews
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}

              {disclosure.watchlist && (
                <PublicListSection id="profile-watchlist" title="Public watchlist" emptyText="No saved titles yet." items={watchlistItems} total={watchlistCount} />
              )}

              {disclosure.liked && (
                <PublicListSection id="profile-liked" title="Liked titles" emptyText="No liked titles yet." items={likedItems} total={likedCount} />
              )}
            </div>
          )}

          {hasSidebar && (
            <div className="min-w-0 space-y-4 sm:space-y-5">
              {hasMoods && (
                <section className={styles.panel} aria-labelledby="mood-pattern-heading">
                  <h2 id="mood-pattern-heading" className="text-2xl font-bold leading-none">Top moods</h2>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {profile.stats.topMoods.map((mood) => (
                      <MoodBadge key={mood.emoji} value={mood.emoji} count={mood.count} />
                    ))}
                  </div>
                </section>
              )}

              {disclosure.badges && (
                <section className={styles.panel} aria-labelledby="achievements-heading">
                  <h2 id="achievements-heading" className="flex items-center gap-2 text-2xl font-bold leading-none">
                    <Medal size={19} className="text-[var(--brand-gold)]" aria-hidden="true" /> Achievements
                  </h2>
                  {profile.achievements.length === 0 ? (
                    <p className="mt-3 text-sm text-[var(--ink-muted)]">No achievements yet.</p>
                  ) : (
                    <ul className="mt-4 grid grid-cols-2 gap-2">
                      {profile.achievements.map((row) => {
                        const mascot = resolveBadgeMascot(row.badge?.badgeName);
                        const label = row.badge?.badgeName ?? row.achievement.title;
                        return (
                          <li
                            key={row.achievement.key}
                            tabIndex={0}
                            className="group relative flex min-w-0 flex-col items-center gap-1.5 overflow-hidden rounded-xl p-2 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-coral-strong)]"
                          >
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[radial-gradient(ellipse_at_50%_35%,color-mix(in_srgb,var(--brand-gold)_28%,transparent),transparent_65%)]"
                            />
                            {mascot ? (
                              <BadgeMascot
                                name={mascot}
                                alt=""
                                className="relative h-20 w-20 shrink-0 [mask-image:linear-gradient(to_bottom,black_84%,transparent)] drop-shadow-[0_8px_10px_rgba(0,0,0,0.45)]"
                                sizes="80px"
                              />
                            ) : (
                              <span className="relative grid h-20 w-20 shrink-0 place-items-center [mask-image:linear-gradient(to_bottom,black_84%,transparent)]">
                                <Award className="h-9 w-9 text-[var(--brand-gold)]" aria-hidden="true" />
                              </span>
                            )}
                            <span className="relative line-clamp-2 text-xs font-semibold leading-tight text-[var(--ink)]">
                              {label}
                            </span>
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] p-2 text-xs font-medium leading-4 text-[var(--ink)] opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover:opacity-100 group-focus-within:opacity-100">
                              {row.achievement.description}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {profile.badges.length > 0 && (
                    <p className="mt-4 text-sm text-[var(--ink-muted)]">{profile.badges.length} account {profile.badges.length === 1 ? "badge" : "badges"}</p>
                  )}
                </section>
              )}

              {hasActivity && (
                <section id="profile-activity" className={`${styles.panel} ${styles.anchor}`} aria-labelledby="recent-activity-heading">
                  <h2 id="recent-activity-heading" className="text-2xl font-bold leading-none">Recent activity</h2>
                  <ul className="mt-3 divide-y divide-[var(--surface-border)]">
                    {profile.recentActivity.map((activity, index) => (
                      <li key={`${activity.type}-${index}`} className="py-2.5">
                        <p className="text-sm font-semibold">{activity.label}</p>
                        <time className="mt-0.5 block text-xs text-[var(--ink-muted)]" dateTime={activity.createdAt}>
                          {new Date(activity.createdAt).toLocaleDateString()}
                        </time>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {!hasCollection && !hasSidebar && (
            <p className={`text-sm text-[var(--ink-muted)] ${styles.panel}`}>This member hasn&apos;t shared any profile activity.</p>
          )}
        </div>
      </div>
    </main>
  );
}

function PublicListSection({ id, title, emptyText, items, total }: {
  id: string;
  title: string;
  emptyText: string;
  items: PublicListItem[];
  total: number;
}) {
  return (
    <section id={id} className={styles.anchor} aria-labelledby={`${id}-heading`}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 id={`${id}-heading`} className="text-2xl font-bold leading-none sm:text-4xl">{title}</h2>
        {total > 0 && (
          <span className="text-sm text-[var(--ink-muted)]">
            {items.length < total ? `${items.length} of ${total} titles` : `${total} ${total === 1 ? "title" : "titles"}`}
          </span>
        )}
      </div>
      {items.length === 0 ? (
        <p className={`text-sm text-[var(--ink-muted)] ${styles.panel}`}>{emptyText}</p>
      ) : (
        <ul role="list" tabIndex={items.length > 2 ? 0 : undefined} aria-label={title} className={styles.shelf}>
          {items.map((item) => (
            <li className="min-w-0" key={`${item.mediaType}-${item.id}`}>
              <PublicListCard item={item} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PublicListCard({ item }: { item: PublicListItem }) {
  const href =
    item.mediaType === "TV" ? `/tv/${item.id}` : `/movies/${item.id}`;
  const poster = posterSrc(item.poster);

  return (
    <article className="group min-w-0">
      <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-[var(--surface-2)]">
        <Link href={href} className="absolute inset-0" aria-label={`View ${item.title}`}>
        {poster ? (
          <Image
            src={poster}
            alt=""
            fill
            sizes="(max-width: 639px) 40vw, 180px"
            className="object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[var(--ink-muted)]">
            {item.mediaType === "TV" ? <Tv size={24} /> : <Film size={24} />}
          </div>
        )}
        </Link>
      </div>
      <div className="ui-poster-caption">
      <p className="ui-poster-title" title={item.title}>
        <Link href={href}>{item.title}</Link>
      </p>
      <p className="ui-poster-meta">
        {item.mediaType === "TV" ? "Series" : "Movie"}{item.year && ` · ${item.year}`}
      </p>
      </div>
      <PosterActions id={item.id} type={item.mediaType === "TV" ? "tv" : "movie"} title={item.title} releaseDate={item.releaseDate} status={item.status} posterUrl={poster} />
    </article>
  );
}

function ReviewRow({ review }: { review: PublicReview }) {
  const type = review.mediaType === "TV" ? "tv" : "movies";
  const poster = posterSrc(review.tmdbPoster);

  return (
    <article className={styles.review}>
      <div className="flex gap-3 sm:gap-4">
        <Link
          href={`/${type}/${review.tmdbId}`}
          aria-label={`View ${review.tmdbTitle}`}
          className="relative aspect-[2/3] w-14 flex-none self-start overflow-hidden rounded-md bg-[var(--surface-2)] sm:w-20"
        >
          {poster ? (
            <Image
              src={poster}
              alt=""
              fill
              sizes="(max-width: 639px) 56px, 80px"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--ink-muted)]">
              {review.mediaType === "TV" ? (
                <Tv size={24} />
              ) : (
                <Film size={24} />
              )}
            </div>
          )}
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link
                href={`/${type}/${review.tmdbId}`}
                className="line-clamp-2 wrap-anywhere text-base font-semibold leading-tight text-[var(--ink)] transition hover:text-[var(--brand-coral-strong)] sm:text-lg"
              >
                {review.tmdbTitle}
              </Link>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                {review.mediaType === "TV" ? "Series" : "Movie"}
                {review.tmdbYear ? ` · ${review.tmdbYear}` : ""}
                {" · "}
                {new Date(review.createdAt).toLocaleDateString()}
              </p>
            </div>

            <div className="inline-flex flex-none items-center gap-1 rounded-md border border-[var(--surface-border)] px-1.5 py-1 text-[var(--brand-gold)] sm:px-2">
              <Star size={12} className="fill-current" aria-hidden="true" />
              <span className="text-xs font-bold">
                {(review.rating / 2).toFixed(1)}<span className="sr-only"> out of 5</span>
              </span>
            </div>
          </div>

          {review.moodEmojis.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {review.moodEmojis.slice(0, 4).map((mood, moodIndex) => (
                <MoodBadge
                  key={`${mood}-${moodIndex}`}
                  value={mood}
                  compact
                />
              ))}
            </div>
          )}

          <p className="mt-2 line-clamp-3 wrap-anywhere text-sm leading-5 text-[var(--ink-muted)]">
            {review.content}
          </p>
        </div>
      </div>
    </article>
  );
}
