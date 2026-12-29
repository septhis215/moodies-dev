"use client";

import { tmdbImage } from "@/lib/tmdb";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { TmdbImage as Image } from "@/components/ui/TmdbImage";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  RefreshCw,
  Shuffle,
} from "lucide-react";
import { getMoodRecommendations, getAllMoods } from "@/app/tv/action";
import { useAuth } from "@/app/context/AuthProvider";
import { recordAchievementActivity } from "@/lib/achievements";
import { useRouter } from "next/navigation";
import { useWatchlist } from "@/hooks/useWatchlist";
import { PosterActions } from "@/components/ui/PosterActions";
import styles from "./MoodRecommendationSection.module.css";

interface Mood {
  id: string;
  name: string;
  color: string;
  icon: string;
  description: string;
}

interface Recommendation {
  id: string;
  tmdbId: number;
  mediaType: "MOVIE" | "TV";
  title: string;
  overview: string | null;
  genreNames?: string[];
  voteAverage: number;
  releaseDate: string | null;
  status?: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  score: number | string;
  reason: string;
  voteCount?: number | null;
  popularity?: number | null;
  metadata?: {
    scoreBreakdown?: Partial<
      Record<
        | "genreScore"
        | "valenceScore"
        | "arousalScore"
        | "popularityScore"
        | "recencyScore"
        | "keywordScore",
        number
      >
    >;
    source?: string;
  } | null;
}

interface MoodRecommendationsSectionProps {
  mediaType?: "movie" | "tv" | "both" | string;
  initialMoods?: unknown[];
}

const RECOMMENDATION_LIMIT = 18;
const DEFAULT_MOOD_COUNT = 8;
const FEATURED_MOOD_NAMES = [
  "Happy",
  "Funny",
  "Cozy",
  "Thrilling",
  "Epic",
  "Dark",
  "Mind-Bending",
  "Romantic",
  "Inspirational",
  "Sci-Fi",
  "Documentary",
  "Chill",
];
const NEUTRAL_MOOD_COLOR = "#8b8b95";

const moodImageMap: Record<string, string> = {
  happy: "happy",
  funny: "funny",
  cozy: "cozy",
  whimsy: "whimsy",
  romantic: "romantic",
  serenity: "serenity",
  chill: "chill",
  inspirational: "inspirational",
  nostalgic: "nostalgic",
  bittersweet: "bittersweet",
  sad: "sad",
  thrilling: "thrilling",
  epic: "epic",
  chaos: "chaos",
  horror: "horror",
  dark: "dark",
  gritty: "gritty",
  "mind-bending": "mind-bending",
  "sci-fi": "sci-fi",
  western: "western",
  documentary: "documentary",
};

const iconFallbackMap: Record<string, string> = {
  smile: "happy",
  laugh: "funny",
  "mug-hot": "cozy",
  magic: "whimsy",
  heart: "romantic",
  wind: "serenity",
  cloud: "chill",
  star: "inspirational",
  clock: "nostalgic",
  zap: "thrilling",
  crown: "epic",
  fire: "chaos",
  skull: "horror",
  moon: "dark",
  shield: "gritty",
  brain: "mind-bending",
  rocket: "sci-fi",
  cowboy: "western",
  book: "documentary",
};

function slugify(value: string) {
  return value.toLowerCase().replace(/\s+/g, "-");
}

function normalizeMoods(value: unknown[]): Mood[] {
  return value.filter((item): item is Mood => {
    if (!item || typeof item !== "object") return false;
    const mood = item as Partial<Mood>;
    return Boolean(mood.id && mood.name && mood.color);
  });
}

function getMoodImageSrc(mood: Mood) {
  const imageName =
    moodImageMap[slugify(mood.name)] || iconFallbackMap[mood.icon];
  return imageName ? `/images/moods/${imageName}.png` : "/images/moodies1.png";
}

function getPosterUrl(path?: string | null) {
  return path ? tmdbImage(path, "w500") : "/placeholder-poster.svg";
}

function getMoodColor(mood?: Mood | null) {
  const color = mood?.color?.trim();
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : NEUTRAL_MOOD_COLOR;
}

function getMediaHref(rec: Recommendation) {
  return rec.mediaType === "TV" ? `/tv/${rec.tmdbId}` : `/movies/${rec.tmdbId}`;
}

function getYear(date?: string | null) {
  if (!date) return "New";
  const year = new Date(date).getFullYear();
  return Number.isFinite(year) ? String(year) : "New";
}

function getMatchScore(rec: Recommendation) {
  const score = Number(rec.score);
  return Number.isFinite(score) ? Math.max(1, Math.min(99, Math.round(score * 100))) : null;
}

function orderMoods(moods: Mood[]) {
  const byName = new Map(moods.map((mood) => [mood.name.toLowerCase(), mood]));
  const preferred = FEATURED_MOOD_NAMES.map((name) =>
    byName.get(name.toLowerCase()),
  ).filter((mood): mood is Mood => Boolean(mood));
  const remaining = moods
    .filter(
      (mood) =>
        !FEATURED_MOOD_NAMES.some(
          (name) => name.toLowerCase() === mood.name.toLowerCase(),
        ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  return [...preferred, ...remaining];
}

function rotateArray<T>(items: T[], offset: number) {
  if (items.length === 0) return items;
  const safeOffset = offset % items.length;
  return [...items.slice(safeOffset), ...items.slice(0, safeOffset)];
}

export default function MoodRecommendationsSection({
  mediaType = "both",
  initialMoods,
}: MoodRecommendationsSectionProps) {
  const router = useRouter();
  const { user, isAuthenticated } = useAuth();
  const { add, remove, isInWatchlist, ready } = useWatchlist();
  const initialMoodList = useMemo(
    () => normalizeMoods(initialMoods ?? []),
    [initialMoods],
  );

  const [moods, setMoods] = useState<Mood[]>(initialMoodList);
  const [moodsLoading, setMoodsLoading] = useState(
    initialMoodList.length === 0,
  );
  const [moodsError, setMoodsError] = useState<string | null>(null);
  const [moodsRetry, setMoodsRetry] = useState(0);
  const [selectedMood, setSelectedMood] = useState<Mood | null>(null);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [shuffleOffset, setShuffleOffset] = useState(0);
  const [watchlistStates, setWatchlistStates] = useState<
    Record<string, boolean>
  >({});
  const [loadingStates, setLoadingStates] = useState<Record<string, boolean>>(
    {},
  );
  const requestIdRef = useRef(0);
  const orderedMoods = useMemo(() => orderMoods(moods), [moods]);
  const rotatedMoods = rotateArray(orderedMoods, shuffleOffset);
  const displayedMoods = showAll ? rotatedMoods : rotatedMoods.slice(0, DEFAULT_MOOD_COUNT);
  if (selectedMood && !displayedMoods.some((mood) => mood.id === selectedMood.id)) {
    displayedMoods[displayedMoods.length - 1] = selectedMood;
  }
  const toHookType = (type: "MOVIE" | "TV") =>
    (type === "TV" ? "series" : "movie") as "movie" | "series";
  useEffect(() => {
    if (initialMoodList.length > 0) {
      setMoods(initialMoodList);
      setMoodsLoading(false);
      return;
    }

    let cancelled = false;

    async function fetchMoods() {
      try {
        setMoodsLoading(true);
        setMoodsError(null);
        const moodsList = await getAllMoods();
        const safeMoods = normalizeMoods(
          Array.isArray(moodsList) ? moodsList : [],
        );

        if (safeMoods.length === 0) {
          throw new Error("No moods available");
        }

        if (!cancelled) setMoods(safeMoods);
      } catch (err) {
        if (!cancelled) {
          setMoodsError(
            err instanceof Error ? err.message : "Failed to load moods",
          );
        }
      } finally {
        if (!cancelled) setMoodsLoading(false);
      }
    }

    fetchMoods();
    return () => {
      cancelled = true;
    };
  }, [initialMoodList, moodsRetry]);

  const fetchRecommendations = async (mood: Mood) => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    setLoading(true);
    setError(null);
    setRecommendations([]);

    try {
      const data = await getMoodRecommendations(
        mood.id,
        RECOMMENDATION_LIMIT,
        mediaType,
        true,
        true,
        {
          userId: isAuthenticated ? user?.id : undefined,
          minRating: 5.8,
          excludeViewed: true,
        },
      );

      const recs = Array.isArray(data?.recommendations)
        ? data.recommendations
        : Array.isArray(data)
          ? data
          : [];

      if (requestIdRef.current === requestId) {
        setRecommendations(recs);
      }
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      const message =
        err instanceof Error ? err.message : "Failed to load recommendations";
      setError(message);
      setRecommendations([]);
    } finally {
      if (requestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  const handleMoodClick = (mood: Mood) => {
    if (mood.id === selectedMood?.id) return;
    setSelectedMood(mood);
    if (isAuthenticated) void recordAchievementActivity({ kind: "mood", moodId: mood.id }).catch(() => {});
    void fetchRecommendations(mood);
  };

  const handleRefresh = () => {
    if (selectedMood) {
      void fetchRecommendations(selectedMood);
    }
  };

  const toggleWatchlist = async (rec: Recommendation) => {
    if (!ready) {
      router.push("/auth/login");
      return;
    }

    const id = String(rec.tmdbId);
    const kind = toHookType(rec.mediaType);
    setLoadingStates((prev) => ({ ...prev, [id]: true }));

    try {
      const inListNow = isInWatchlist(id, kind) ?? watchlistStates[id];

      if (inListNow) {
        await remove(id, kind, {
          title: rec.title,
          posterUrl: getPosterUrl(rec.posterPath),
          duration: 3500,
        });
        setWatchlistStates((prev) => ({ ...prev, [id]: false }));
      } else {
        await add(id, kind, {
          title: rec.title,
          posterUrl: getPosterUrl(rec.posterPath),
          duration: 3500,
        });
        setWatchlistStates((prev) => ({ ...prev, [id]: true }));
      }
    } catch (err) {
      const inListNow = isInWatchlist(id, kind) ?? watchlistStates[id];
      setWatchlistStates((prev) => ({ ...prev, [id]: inListNow }));
      console.error("Watchlist toggle failed:", err);
    } finally {
      setLoadingStates((prev) => ({ ...prev, [id]: false }));
    }
  };

  useEffect(() => {
    if (recommendations.length > 0) {
      const states: Record<string, boolean> = {};
      recommendations.forEach((rec) => {
        const id = String(rec.tmdbId);
        const kind = toHookType(rec.mediaType);
        states[id] = isInWatchlist(id, kind);
      });
      setWatchlistStates(states);
    }
  }, [recommendations, isInWatchlist, ready]);

  const [featured, ...morePicks] = recommendations;
  const featuredScore = featured ? getMatchScore(featured) : null;
  const pickCount = `${recommendations.length} ${recommendations.length === 1 ? "match" : "matches"}`;
  const watchLabel = mediaType === "tv" ? "a series" : mediaType === "movie" ? "a film" : "something to watch";

  function renderActions(rec: Recommendation) {
    const id = String(rec.tmdbId);
    const saved = isInWatchlist(id, toHookType(rec.mediaType)) ?? watchlistStates[id];
    return (
      <PosterActions
        id={rec.tmdbId}
        type={rec.mediaType === "TV" ? "tv" : "movie"}
        title={rec.title}
        posterUrl={getPosterUrl(rec.posterPath)}
        rating={rec.voteAverage}
        releaseDate={rec.releaseDate}
        status={rec.status}
        saved={Boolean(saved)}
        saving={loadingStates[id]}
        onToggleSave={() => toggleWatchlist(rec)}
      />
    );
  }

  return (
    <section
      id="moods"
      className="relative mx-auto w-full max-w-7xl scroll-mt-24 pt-6 sm:pt-7"
      aria-labelledby="mood-matcher-heading"
      style={{ "--match-accent": selectedMood ? getMoodColor(selectedMood) : "var(--brand-coral)" } as CSSProperties}
    >
      <header className="mb-5 sm:mb-6">
        <h2 id="mood-matcher-heading" className="text-3xl font-bold leading-none text-[var(--ink)] sm:text-4xl">
          Mood matcher
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--ink-muted)]">
          Find {watchLabel} that fits your mood.
        </p>
      </header>

      <div className={styles.workspace} data-expanded={showAll}>
        <section className={styles.palette} aria-labelledby="mood-palette-heading">
          <div className={styles.paletteHeader}>
            <h3 id="mood-palette-heading" className="min-w-0 text-lg font-bold leading-tight text-[var(--ink)]">
              Choose a mood
            </h3>
            {!moodsLoading && moods.length > 1 && (
              <button
                type="button"
                onClick={() => setShuffleOffset((current) => current + Math.min(4, moods.length - 1))}
                className={styles.iconButton}
                aria-label="Shuffle moods"
                title="Shuffle moods"
              >
                <Shuffle className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {moodsError && !moodsLoading ? (
            <div className="space-y-3 rounded-lg border border-[var(--surface-border)] p-4">
              <p role="alert" className="text-sm text-[var(--ink-muted)]">Couldn’t load moods.</p>
              <button type="button" onClick={() => setMoodsRetry((current) => current + 1)} className="ui-secondary-action">
                Try again
              </button>
            </div>
          ) : (
            <div id="mood-matcher-choices" role="group" aria-label="Choose a mood" aria-busy={moodsLoading} className={styles.choices}>
              {moodsLoading
                ? Array.from({ length: DEFAULT_MOOD_COUNT }, (_, index) => (
                    <div key={index} className={`moodies-skeleton ${styles.choice}`} aria-hidden="true" />
                  ))
                : displayedMoods.map((mood) => (
                    <button
                      key={mood.id}
                      type="button"
                      aria-label={`Choose ${mood.name} mood`}
                      aria-pressed={selectedMood?.id === mood.id}
                      aria-controls="mood-matcher-results"
                      title={mood.description || mood.name}
                      onClick={() => handleMoodClick(mood)}
                      className={styles.choice}
                      style={{ "--choice-accent": getMoodColor(mood) } as CSSProperties}
                    >
                      <span className={styles.mascot}>
                        <Image src={getMoodImageSrc(mood)} alt="" fill sizes="44px" className="object-contain" />
                      </span>
                      <span className={styles.choiceLabel}>{mood.name}</span>
                      {selectedMood?.id === mood.id && <Check className={styles.check} aria-hidden="true" />}
                    </button>
                  ))}
            </div>
          )}

          {moods.length > DEFAULT_MOOD_COUNT && (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls="mood-matcher-choices"
              onClick={() => setShowAll((current) => !current)}
              className={styles.disclosure}
            >
              {showAll ? "Show fewer moods" : `See all ${moods.length} moods`}
              <ChevronDown className="size-4" aria-hidden="true" />
            </button>
          )}
        </section>

        <section id="mood-matcher-results" className={styles.results} aria-labelledby="mood-picks-heading">
          <div className={styles.resultsHeader}>
            <div className="min-w-0">
              <h3 id="mood-picks-heading" data-display className="wrap-anywhere text-2xl font-bold leading-tight text-[var(--ink)]">
                {selectedMood ? `${selectedMood.name} picks` : "Your picks"}
              </h3>
              <p role="status" className={selectedMood ? "mt-0.5 text-sm text-[var(--ink-muted)]" : "sr-only"}>
                {selectedMood && (loading ? "Finding matches…" : error ? "Couldn’t load your picks" : pickCount)}
              </p>
            </div>
            {selectedMood && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={loading}
                className="ui-secondary-action shrink-0 max-sm:w-11 max-sm:px-0"
                aria-label="Refresh picks"
                title="Refresh picks"
              >
                <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Refresh picks</span>
              </button>
            )}
          </div>

          {!selectedMood ? (
            <div className={styles.waiting}>
              <div className={styles.moodArtwork} aria-hidden="true">
                {["happy", "cozy", "thrilling"].map((name) => (
                  <span key={name}>
                    <Image src={`/images/moods/${name}.png`} alt="" fill sizes="(min-width: 640px) 150px, 96px" className="object-contain" />
                  </span>
                ))}
              </div>
              <p className="text-sm leading-6 text-[var(--ink-muted)]">Select a mood to see your matches here.</p>
            </div>
          ) : loading ? (
            <div className={styles.feature} aria-hidden="true">
              <div className={`moodies-skeleton ${styles.featureArt}`} />
              <div className={styles.featureCopy}>
                <div className="moodies-skeleton mb-3 h-5 w-24 rounded" />
                <div className="moodies-skeleton mb-4 h-8 w-4/5 rounded" />
                <div className="moodies-skeleton h-5 w-2/3 rounded" />
              </div>
            </div>
          ) : featured ? (
            <article className={styles.feature}>
              <div className={styles.featureArt}>
                {featured.backdropPath && (
                  <Image src={tmdbImage(featured.backdropPath, "w780")} alt="" fill sizes="(min-width: 1024px) 360px, (min-width: 640px) 32vw, 100vw" className={styles.backdrop} />
                )}
                <span className={styles.featurePoster}>
                  <Image src={getPosterUrl(featured.posterPath)} alt="" fill sizes="(min-width: 640px) 144px, 112px" className="object-cover" />
                </span>
              </div>
              <div className={styles.featureCopy}>
                <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="ui-kicker">Featured match</p>
                  {featuredScore !== null && <span className={styles.matchBadge}>{featuredScore}% match</span>}
                </div>
                <h4 data-display className="wrap-anywhere text-3xl font-bold leading-none text-[var(--ink)]">
                  {featured.title}
                </h4>
                <p className="mt-2 flex flex-wrap gap-x-2 text-xs text-[var(--ink-muted)]">
                  <span>{featured.mediaType === "TV" ? "TV series" : "Movie"}</span>
                  {featured.releaseDate && <span>· {getYear(featured.releaseDate)}</span>}
                  {featured.genreNames?.filter(Boolean).slice(0, 2).map((genre) => <span key={genre}>· {genre}</span>)}
                </p>
                {featured.reason && <p className={styles.reason}>{featured.reason}</p>}
                {featured.overview && <p className="mt-2 line-clamp-3 text-sm leading-6 text-[var(--ink-muted)]">{featured.overview}</p>}
                <Link href={getMediaHref(featured)} aria-label={`View details for ${featured.title}`} className="ui-primary-action mt-4 w-fit shadow-none">
                  View details <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
                </Link>
                <div className={styles.featureActions}>{renderActions(featured)}</div>
              </div>
            </article>
          ) : (
            <div className={styles.waiting}>
              <div className="relative size-24">
                <Image src={getMoodImageSrc(selectedMood)} alt="" fill sizes="96px" className="object-contain" />
              </div>
              <p className="max-w-xs text-sm leading-6 text-[var(--ink-muted)]">
                {error ? "Try again or choose another mood." : "No matches for this mood. Refresh your picks or try a different mood."}
              </p>
              <button type="button" onClick={handleRefresh} className="ui-secondary-action">
                {error ? "Try again" : "Refresh picks"}
              </button>
            </div>
          )}
        </section>
      </div>

      {morePicks.length > 0 && (
        <section className={styles.morePicks} aria-labelledby="more-mood-picks">
          <h3 id="more-mood-picks" data-display className="mb-4 text-2xl font-bold leading-tight text-[var(--ink)]">
            More matches
          </h3>
          <div className={styles.pickGrid}>
            {morePicks.map((rec) => {
              const score = getMatchScore(rec);
              return (
                <article key={`${rec.mediaType}-${rec.tmdbId}`} className={styles.pick}>
                  <Link href={getMediaHref(rec)} className={styles.pickLink}>
                    <div className={styles.pickPoster}>
                      <Image src={getPosterUrl(rec.posterPath)} alt="" fill sizes="(min-width: 1024px) 195px, (min-width: 640px) 28vw, 45vw" className="object-cover" />
                      {score !== null && <span className={styles.posterBadge}>{score}% match</span>}
                    </div>
                    <div className="min-w-0 px-3 pt-3">
                      <h4 className="ui-poster-title" title={rec.title}>{rec.title}</h4>
                      {rec.releaseDate && <p className="ui-poster-meta">{getYear(rec.releaseDate)}</p>}
                    </div>
                  </Link>
                  <div className="mt-auto px-3 pt-1">{renderActions(rec)}</div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </section>
  );
}
