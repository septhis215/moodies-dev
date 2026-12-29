"use client";
import { sessionFetch } from "@/lib/auth/session";
import { handleAppError } from "@/lib/errors";

import { tmdbImage } from "@/lib/tmdb";
import AchievementCollection from "@/components/achievements/AchievementCollection";
import useAchievements from "@/hooks/useAchievements";
import React, {
  useEffect,
  useLayoutEffect,
  useState,
  useMemo,
  useRef,
  useCallback,
} from "react";
import PageSkeleton from "@/components/loading/PageSkeleton";
import Link from "next/link";
import { TmdbImage as Image } from "@/components/ui/TmdbImage";
import {
  Film,
  Tv,
  Bookmark,
  Pencil,
  LogOut,
  Star,
  ArrowUpRight,
  Search,
  Filter,
  Grid,
  List,
  X,
  Sparkles,
  Shield,
  Lock,
  Unlock,
  Camera,
  Mail,
  UserRound,
  Save,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "@/app/context/AuthProvider";
import CustomSelect from "@/components/ui/custom-select";
import { fetchMediaSummary, type MediaSummary } from "@/lib/mediaApi";
import { BadgeMascot } from "@/components/ui/BadgeMascot";
import { MediaCard, MediaCardSkeleton } from "@/components/ui/MediaCard";
import RatingBadge from "@/components/ui/rating-badge";
import { ProfileMasthead, ProfileStats } from "./ProfileLayout";
import styles from "./profile-layout.module.css";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "https://dev.api.moodies.tech/api";
const DEFAULT_DISCLOSURE: ProfileDisclosure = {
  profileInfo: true,
  watchlist: false,
  liked: false,
  reviews: true,
  badges: true,
  recentActivity: true,
};
const MASCOT_SRC = "/images/moodies-mascot.png";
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

function ReviewMoodIcon({ value }: { value: string }) {
  const trimmedValue = value.trim();
  const hasImage = isPublicImagePath(trimmedValue);
  const label = moodLabelFromValue(trimmedValue);

  if (!hasImage) {
    return <span className="text-lg leading-none">{trimmedValue}</span>;
  }

  return (
    <span
      title={label}
      className="inline-flex size-10 shrink-0 items-center justify-center sm:size-12"
    >
      <Image
        src={trimmedValue}
        alt={label}
        width={48}
        height={48}
        className="size-full object-contain"
      />
    </span>
  );
}

type ProfileDisclosure = {
  profileInfo: boolean;
  watchlist: boolean;
  reviews: boolean;
  liked: boolean;
  badges: boolean;
  recentActivity: boolean;
};

type Watchlist = { movieId: string[]; seriesId: string[] };
type ServerUser = {
  id?: string;
  name?: string | null;
  username?: string;
  email?: string;
  role?: string;
  avatarUrl?: string | null;
  disclosure?: ProfileDisclosure;
  reviewWarningScore?: number | null;
  reviewBannedUntil?: string | null;
};

type UserReview = {
  id: string;
  tmdbId: number;
  mediaType: "MOVIE" | "TV";
  rating: number;
  content: string;
  moodEmojis: string[];
  status: string;
  createdAt: string;
  // enriched from TMDB
  tmdbTitle?: string;
  tmdbPoster?: string | null;
  tmdbYear?: string;
};

export default function ProfilePage() {
  const {
    user: decodedUser,
    isAuthenticated,
    loading: authLoading,
    logout,
  } = useAuth();

  const [profile, setProfile] = useState<ServerUser | null>(null);
  const [watchlist, setWatchlist] = useState<Watchlist | null>(null);
  const [loadedWatchlist, setLoadedWatchlist] = useState<Watchlist | null>(null);
  const [tmdbItems, setTmdbItems] = useState<MediaSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"profile" | "watchlist" | "reviews">(
    "profile",
  );
  const [editOpen, setEditOpen] = useState(false);
  const editDialogRef = useRef<HTMLDialogElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<"all" | "movie" | "tv">("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [sortBy, setSortBy] = useState<"dateAdded" | "rating" | "title">(
    "dateAdded",
  );
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [reviews, setReviews] = useState<UserReview[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const achievementState = useAchievements();

  const [reviewsVisible, setReviewsVisible] = useState(3);
  const [cardReviewsVisible, setCardReviewsVisible] = useState<
    Record<string, number>
  >({});
  const [reviewTypeFilter, setReviewTypeFilter] = useState<
    "all" | "MOVIE" | "TV"
  >("all");
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarLightbox, setAvatarLightbox] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileUsername, setProfileUsername] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState(DEFAULT_DISCLOSURE);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setProfile(null);
    setWatchlist(null);
    setReviews([]);
    setEditOpen(false);
    setAvatarPreview(null);
  }, [decodedUser?.id]);

  const handleAvatarFile = useCallback((file: File) => {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const src = e.target?.result as string;
      const img = new window.Image();
      img.onload = () => {
        const MAX = 800;
        const scale = Math.min(MAX / img.width, MAX / img.height, 1);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas
          .getContext("2d")!
          .drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        setAvatarPreview(dataUrl);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  }, []);

  const saveProfile = useCallback(async () => {
    if (!isAuthenticated) return;
    const name = profileName.trim();
    const username = profileUsername.trim();

    if (name.length < 2 || name.length > 50) {
      setProfileError("Display name must be 2-50 characters.");
      return;
    }

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      setProfileError(
        "Username must be 3-20 characters and use only letters, numbers, or underscores.",
      );
      return;
    }

    setProfileSaving(true);
    setProfileError(null);
    try {
      const body: {
        name?: string;
        username?: string;
        disclosure: ProfileDisclosure;
      } = {
        disclosure,
      };
      body.name = name;
      body.username = username;

      const [profileRes, avatarRes] = await Promise.all([
        Object.keys(body).length > 0
          ? sessionFetch(`${API_BASE}/auth/me/profile`, {
              method: "PATCH",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify(body),
            })
          : Promise.resolve(null),
        avatarPreview
          ? sessionFetch(`${API_BASE}/auth/me/avatar`, {
              method: "PATCH",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ avatarUrl: avatarPreview }),
            })
          : Promise.resolve(null),
      ]);

      if (profileRes && !profileRes.ok) {
        const err = await profileRes.json().catch(() => ({}));
        setProfileError(err?.message ?? "Failed to update profile");
        return;
      }

      const updates: Partial<typeof profile> = {};
      if (profileRes?.ok) {
        const d = await profileRes.json();
        if (d.name !== undefined) updates.name = d.name;
        if (d.username !== undefined) updates.username = d.username;
        if (d.disclosure !== undefined) {
          updates.disclosure = d.disclosure;
          setDisclosure(d.disclosure);
        }
      }
      if (avatarRes?.ok) {
        const d = await avatarRes.json();
        updates.avatarUrl = d.avatarUrl;
      }

      if (Object.keys(updates).length > 0) {
        setProfile((prev) => (prev ? { ...prev, ...updates } : prev));
      }
      setAvatarPreview(null);
      setEditOpen(false);
    } finally {
      setProfileSaving(false);
    }
  }, [profileName, profileUsername, avatarPreview, disclosure, isAuthenticated]);

  const user = profile ?? (decodedUser as ServerUser | null);

  // Group reviews by media (tmdbId + mediaType)
  const mediaGroups = useMemo(() => {
    const map = new Map<string, { key: string; reviews: UserReview[] }>();
    for (const r of reviews) {
      const key = `${r.mediaType}-${r.tmdbId}`;
      if (!map.has(key)) map.set(key, { key, reviews: [] });
      map.get(key)!.reviews.push(r);
    }
    return Array.from(map.values());
  }, [reviews]);

  const filteredMediaGroups = useMemo(() => {
    if (reviewTypeFilter === "all") return mediaGroups;
    return mediaGroups.filter(
      (g) => g.reviews[0].mediaType === reviewTypeFilter,
    );
  }, [mediaGroups, reviewTypeFilter]);

  /* ---------------- Fetch reviews when tab active ---------------- */
  useEffect(() => {
    if (tab === "watchlist" || !isAuthenticated) return;
    let alive = true;
    setReviewsLoading(true);

    (async () => {
      try {
        const res = await sessionFetch(`${API_BASE}/reviews/me?limit=200`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!alive) return;
        if (!res.ok) return;
        const data = await res.json();
        const raw: UserReview[] = data.reviews ?? [];

        // Enrich each review with TMDB metadata
        const enriched = await Promise.all(
          raw.map(async (r) => {
            const kind = r.mediaType === "MOVIE" ? "movie" : "tv";
            try {
              const tmdb = await fetchMediaSummary(kind, r.tmdbId);
              return {
                ...r,
                tmdbTitle: tmdb?.title,
                tmdbPoster: tmdb?.poster_path ?? null,
                tmdbYear: (tmdb?.release_date ?? tmdb?.first_air_date)?.split("-")[0],
              };
            } catch {
              return r;
            }
          }),
        );
        if (alive) setReviews(enriched);
      } catch (error) {
        if (alive) handleAppError(error, { toastKey: "profile-reviews-error" });
      } finally {
        if (alive) setReviewsLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [tab, isAuthenticated, decodedUser?.id]);

  /* ---------------- Fetch profile + watchlist ---------------- */
  useEffect(() => {
    if (!isAuthenticated) return;
    let alive = true;

    (async () => {
      setLoading(true);
      try {
        const mePromise = sessionFetch(`${API_BASE}/auth/me`, {
          credentials: "include",
          cache: "no-store",
        });
        const watchlistPromise = sessionFetch(`${API_BASE}/watchlist`, {
          credentials: "include",
          cache: "no-store",
        });
        const [meRes, wlRes] = await Promise.all([mePromise, watchlistPromise]);

        if (!alive) return;
        if (meRes.ok) {
          const me = await meRes.json();
          setProfile(me);
          if (me.disclosure) {
            setDisclosure((prev) => ({ ...prev, ...me.disclosure }));
          }
        }

        if (!alive) return;
        if (wlRes.ok) setWatchlist(await wlRes.json());
      } catch (error) {
        if (alive) handleAppError(error, { toastKey: "profile-session-error" });
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [isAuthenticated, decodedUser?.id]);

  /* ---------------- Fetch TMDB details ---------------- */

  useEffect(() => {
    let alive = true;
    (async () => {
      const allIds = [
        ...(watchlist?.movieId ?? []).map((id) => ({ kind: "movie" as const, id })),
        ...(watchlist?.seriesId ?? []).map((id) => ({ kind: "tv" as const, id })),
      ];
      const promises = allIds.map(({ kind, id }) => fetchMediaSummary(kind, id));
      const results = await Promise.all(promises);
      if (!alive) return;
      setTmdbItems(results.filter((item): item is MediaSummary => item !== null));
      setLoadedWatchlist(watchlist);
    })();

    return () => {
      alive = false;
    };
  }, [watchlist]);

  const watchlistLoading = loading || loadedWatchlist !== watchlist;

  const movieCount = watchlist?.movieId.length ?? 0;
  const seriesCount = watchlist?.seriesId.length ?? 0;
  const totalCount = movieCount + seriesCount;

  // Filter and sort watchlist
  const filteredAndSortedItems = useMemo(() => {
    let items = [...tmdbItems];

    if (filterType !== "all") {
      items = items.filter((item) => item.kind === filterType);
    }

    if (searchQuery) {
      items = items.filter((item) => {
        const title = item.title;
        return title.toLowerCase().includes(searchQuery.toLowerCase());
      });
    }

    items.sort((a, b) => {
      if (sortBy === "title") {
        return a.title.localeCompare(b.title);
      }
      if (sortBy === "rating") {
        return (b.vote_average || 0) - (a.vote_average || 0);
      }
      return 0;
    });

    return items;
  }, [tmdbItems, filterType, searchQuery, sortBy]);

  const averageRating = useMemo(() => {
    if (tmdbItems.length === 0) return 0;
    const sum = tmdbItems.reduce(
      (acc, item) => acc + (item.vote_average || 0),
      0,
    );
    return sum / tmdbItems.length;
  }, [tmdbItems]);

  const reviewCount = reviews.length;
  const displayName = user?.name || user?.username || "Your profile";
  const savedDisclosure = user?.disclosure ?? DEFAULT_DISCLOSURE;
  const artwork = [
    ...tmdbItems.map((item) => ({ backdrop: item.backdrop_path, poster: item.poster_path })),
    ...reviews.map((review) => ({ poster: review.tmdbPoster })),
  ];

  function openProfileEditor() {
    setProfileName(user?.name ?? user?.username ?? "");
    setProfileUsername(user?.username ?? "");
    setDisclosure(savedDisclosure);
    setProfileError(null);
    setEditOpen(true);
  }

  const disclosureItems = [
    ["profileInfo", "Profile info"],
    ["watchlist", "Watchlist"],
    ["liked", "Liked titles"],
    ["reviews", "Reviews"],
    ["badges", "Badges"],
    ["recentActivity", "Recent activity"],
  ] as const;
  const isBanned =
    !!user?.reviewBannedUntil && new Date(user.reviewBannedUntil) > new Date();
  const bannedUntil = user?.reviewBannedUntil
    ? new Date(user.reviewBannedUntil)
    : null;

  function ReviewEmptyState({ filter }: { filter: "all" | "MOVIE" | "TV" }) {
    const isMovie = filter === "MOVIE";
    const isTv = filter === "TV";
    const heading = isMovie
      ? "No movie reviews yet"
      : isTv
        ? "No series reviews yet"
        : "Share your first review";
    const sub = isMovie
      ? "You haven’t reviewed any movies yet. Watched something great? Rate it and your thoughts will collect here."
      : isTv
        ? "You haven’t reviewed any TV series yet. Just finished a show? Share your take and it’ll show up here."
        : "You haven’t reviewed anything yet. Rate a movie or series and your reviews will collect here.";

    return (
      <div className="ui-panel flex flex-col items-center justify-center gap-2 px-5 py-6 text-center sm:flex-row sm:gap-8 sm:px-8 sm:text-left">
        <BadgeMascot name="conversation-starter" className="size-36 shrink-0 sm:size-48" sizes="(max-width: 639px) 144px, 192px" />
        <div className="max-w-md space-y-4">
          <div className="space-y-1.5">
            <h3 className="text-xl font-bold leading-tight text-[var(--ink)]">
              {heading}
            </h3>
            <p className="text-sm leading-6 text-[var(--ink-muted)]">
              {sub}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 sm:justify-start">
            {!isTv && (
              <Link
                href="/movies"
                className="ui-primary-action inline-flex items-center gap-2"
              >
                <Film className="w-4 h-4" /> Review a movie
              </Link>
            )}
            {!isMovie && (
              <Link
                href="/tv"
                className={isTv ? "ui-primary-action inline-flex items-center gap-2" : "ui-secondary-action inline-flex items-center gap-2"}
              >
                <Tv className="w-4 h-4" /> Review a series
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  useLayoutEffect(() => {
    const dialog = editDialogRef.current;
    if (!editOpen || !dialog) return;

    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [editOpen, authLoading, isAuthenticated]);

  if (authLoading) {
    return <PageSkeleton variant="profile" />;
  }

  if (!isAuthenticated) {
    return (
      <main className="min-h-screen bg-[var(--surface-0)] text-[var(--ink)]">
        <ProfileMasthead
          headingId="profile-sign-in-title"
          label="Your Moodies profile"
          title="Your profile"
          mascot={MASCOT_SRC}
          details={<p>Sign in to save titles, write reviews, and build your collection.</p>}
          actions={<Link href="/auth/login" className="ui-primary-action">Sign in to Moodies</Link>}
        />
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--surface-0)] text-[var(--ink)]">
      <ProfileMasthead
        headingId="profile-heading"
        label="Your Moodies profile"
        title={displayName}
        artwork={artwork}
        mascot={MASCOT_SRC}
        avatar={user?.avatarUrl ? (
          <button type="button" className={styles.avatar} aria-label="View profile avatar" onClick={() => setAvatarLightbox(true)}>
            <Image src={user.avatarUrl} alt="" fill sizes="(max-width: 639px) 60px, 96px" className="object-cover" referrerPolicy="no-referrer" />
          </button>
        ) : (
          <span aria-hidden="true" className={styles.avatar}>{Array.from(displayName)[0]?.toUpperCase()}</span>
        )}
        details={
          <>
            {user?.username && <p className="wrap-anywhere">@{user.username}</p>}
            {isBanned && <p className="text-[var(--brand-gold)]">Review access suspended until {bannedUntil?.toLocaleDateString()}</p>}
          </>
        }
        actions={
          <>
            <button type="button" className="ui-primary-action gap-2" onClick={openProfileEditor}>
              <Pencil size={16} aria-hidden="true" /> Edit profile
            </button>
            {user?.id && (
              <Link href={`/profile/${user.id}`} className="ui-secondary-action gap-1.5">
                View public profile <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            )}
          </>
        }
      />

      <div className={`ui-shell ${styles.page} space-y-5 sm:space-y-8`}>
        <nav className={styles.privateTabs} aria-label="Your profile sections">
          {([
            ["profile", "Overview", UserRound],
            ["watchlist", "Watchlist", Bookmark],
            ["reviews", "Reviews", Star],
          ] as const).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              aria-controls="profile-content"
              onClick={(event) => {
                if (tab === value) return;
                const content = document.getElementById("profile-content");
                if (content && content.getBoundingClientRect().top < event.currentTarget.getBoundingClientRect().bottom) {
                  content.scrollIntoView({ block: "start", behavior: "instant" });
                }
                setTab(value);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>

        <div id="profile-content" className={styles.tabContent}>
          {tab === "profile" && (
            <div className="space-y-5 sm:space-y-7">
              <ProfileStats label="Your collection and reviews" items={[
                { label: "Movies saved", value: movieCount },
                { label: "Series saved", value: seriesCount },
                { label: "Reviews", value: reviewCount },
                { label: "Avg watchlist score", value: tmdbItems.length ? averageRating.toFixed(1) : "—" },
              ]} />
              <div className={styles.columns}>
                <div className="min-w-0">
                  <AchievementCollection state={achievementState} compact />
                </div>
                <section className={styles.panel} aria-labelledby="public-profile-title">
                  <h2 id="public-profile-title" className="text-2xl font-bold leading-none">Public visibility</h2>
                  <p className="mt-2 text-sm leading-5 text-[var(--ink-muted)]">Manage what others see from Edit profile.</p>
                  <dl className="mt-3 divide-y divide-[var(--surface-border)] text-sm">
                    {disclosureItems.map(([key, label]) => (
                      <div key={key} className="flex items-center justify-between gap-3 py-2.5">
                        <dt>{label}</dt>
                        <dd className="flex items-center gap-1.5 text-[var(--ink-muted)]">
                          {savedDisclosure[key] ? <Unlock size={13} aria-hidden="true" /> : <Lock size={13} aria-hidden="true" />}
                          {savedDisclosure[key] ? "Public" : "Private"}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <button
                    type="button"
                    className="ui-secondary-action mt-3 gap-2"
                    onClick={async () => {
                      try {
                        await logout();
                        window.location.href = "/";
                      } catch { /* AuthProvider displays the recoverable logout error. */ }
                    }}
                  >
                    <LogOut size={16} aria-hidden="true" /> Log out
                  </button>
                </section>
              </div>
            </div>
          )}

          {tab === "watchlist" && (
            <div>
              <section className={`mb-5 sm:mb-6 ${styles.panel}`} aria-label="Watchlist controls">
                <div className="mb-4 flex items-center justify-between gap-4">
                  <h2 className="text-2xl font-bold leading-none text-[var(--ink)] sm:text-4xl">Your watchlist</h2>
                  <p className="hidden text-sm text-[var(--ink-muted)] sm:block">
                    {filteredAndSortedItems.length} of {totalCount} titles
                  </p>
                </div>
                <div className="flex flex-col items-stretch gap-3 lg:flex-row lg:items-center">
                  <div className="relative flex-1 w-full">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)] sm:left-4 sm:h-5 sm:w-5" />
                    <input
                      type="text"
                      placeholder="Search your watchlist..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="min-h-12 w-full rounded-xl border border-[var(--surface-border)] bg-[var(--surface-2)] py-2.5 pl-10 pr-4 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-coral)] focus:ring-2 focus:ring-[var(--brand-coral)]/20 sm:pl-12 sm:text-base"
                    />
                  </div>

                  {/* Desktop Filters inline */}
                  <div className="hidden items-center gap-2 sm:flex">
                    <CustomSelect
                      label="Filter by type"
                      widthClass="w-36"
                      value={filterType}
                      onChange={setFilterType}
                      options={[
                        { label: "All Types", value: "all" },
                        { label: "Movies", value: "movie" },
                        { label: "TV Series", value: "tv" },
                      ]}
                    />

                    <CustomSelect
                      label="Sort by"
                      widthClass="w-36"
                      value={sortBy}
                      onChange={setSortBy}
                      options={[
                        { label: "Date Added", value: "dateAdded" },
                        { label: "Rating", value: "rating" },
                        { label: "Title", value: "title" },
                      ]}
                    />

                    {/* View toggle */}
                    <div className="flex items-center gap-1" role="group" aria-label="Watchlist layout">
                      <button
                        onClick={() => setViewMode("grid")}
                        aria-label="Grid view"
                        aria-pressed={viewMode === "grid"}
                        className="ui-filter-chip size-11 p-0"
                      >
                        <Grid className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => setViewMode("list")}
                        aria-label="List view"
                        aria-pressed={viewMode === "list"}
                        className="ui-filter-chip size-11 p-0"
                      >
                        <List className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Mobile Filter Button */}
                  <div className="flex w-full gap-2 sm:hidden">
                    <button
                      onClick={() => setMobileFilterOpen(true)}
                      className="ui-secondary-action flex-1"
                    >
                      <Filter className="w-4 h-4" />
                      Filters & Sort
                    </button>
                    <div className="flex gap-1" role="group" aria-label="Watchlist layout">
                      <button
                        onClick={() => setViewMode("grid")}
                        aria-label="Grid view"
                        aria-pressed={viewMode === "grid"}
                        className="ui-filter-chip size-11 p-0"
                      >
                        <Grid className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setViewMode("list")}
                        aria-label="List view"
                        aria-pressed={viewMode === "list"}
                        className="ui-filter-chip size-11 p-0"
                      >
                        <List className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between px-1 text-xs text-[var(--ink-muted)] sm:hidden">
                  <p>
                    Showing {filteredAndSortedItems.length} of {totalCount}{" "}
                    items
                  </p>
                </div>
              </section>

              {/* Watchlist Grid/List */}
              <AnimatePresence mode="wait">
                {viewMode === "grid" ? (
                  <motion.div
                    key="grid"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.2, ease: "easeInOut" }}
                    className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                  >
                    {watchlistLoading
                      ? Array.from({ length: 12 }, (_, i) => <MediaCardSkeleton key={i} />)
                      : filteredAndSortedItems.map((item) => (
                          <MediaCard key={item.kind + ":" + item.id} item={item} type={item.kind} />
                        ))}
                  </motion.div>
                ) : (
                  <motion.div
                    key="list"
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    transition={{ duration: 0.2, ease: "easeInOut" }}
                    className="space-y-2 sm:space-y-3"
                  >
                    {watchlistLoading &&
                      Array.from({ length: 6 }).map((_, i) => (
                        <div
                          key={i}
                          className="h-20 bg-[var(--surface-2)] moodies-skeleton sm:h-24"
                        />
                      ))}

                    {!watchlistLoading &&
                      filteredAndSortedItems.map((item) => {
                        const title = item.title;
                        const href =
                          item.kind === "movie"
                            ? `/movies/${item.id}`
                            : `/tv/${item.id}`;
                        const poster = item.poster_path
                          ? tmdbImage(item.poster_path, "w200")
                          : "/placeholder-poster.svg";

                        return (
                          <motion.div
                            key={`${item.kind}-${item.id}`}
                            layout
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: 20 }}
                            transition={{ duration: 0.15, ease: "easeOut" }}
                            className="ui-panel group p-3 transition-colors hover:border-[var(--brand-coral)]/50 hover:bg-[var(--surface-2)] sm:p-4"
                          >
                            <Link
                              href={href}
                              className="ui-card-link flex items-center gap-3 sm:gap-4"
                            >
                              <div className="ui-media-artwork ui-poster w-12 shrink-0 sm:w-16">
                                <Image
                                  src={poster}
                                  alt=""
                                  fill
                                  sizes="(max-width: 639px) 48px, 64px"
                                  className="object-cover"
                                />
                              </div>
                              <div className="flex-1 min-w-0">
                                <h3 className="mb-1 truncate text-sm font-semibold transition group-hover:text-[var(--brand-coral-strong)] sm:text-lg">
                                  {title}
                                </h3>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)] sm:gap-3 sm:text-sm">
                                  <span>{item.kind === "movie" ? "Movie" : "Series"} · {(item.release_date || item.first_air_date)?.slice(0, 4) || "Date TBA"}</span>
                                  <RatingBadge rating={item.vote_average} variant="minimal" />
                                </div>
                              </div>
                            </Link>
                          </motion.div>
                        );
                      })}
                  </motion.div>
                )}
              </AnimatePresence>

              {!watchlistLoading && filteredAndSortedItems.length === 0 && (
                <div className="text-center py-12 sm:py-16">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/5 flex items-center justify-center mx-auto mb-4">
                    <Bookmark className="h-8 w-8 text-[var(--ink-muted)] sm:h-10 sm:w-10" />
                  </div>
                  <h3 className="text-lg sm:text-xl font-semibold mb-2">
                    No items found
                  </h3>
                  <p className="px-4 text-sm text-[var(--ink-muted)] sm:text-base">
                    {searchQuery
                      ? "Try adjusting your search or filters"
                      : "Start adding movies and TV shows to your watchlist"}
                  </p>
                </div>
              )}
            </div>
          )}

          {tab === "reviews" && (
            <div>
              {/* Header row */}
              <div className="mb-5 flex items-center justify-between gap-2 sm:gap-3">
                <div className="min-w-0">
                  <h2 className="text-2xl font-bold leading-none text-[var(--ink)] sm:text-4xl">
                    My Reviews
                  </h2>
                </div>
                {/* Movie / TV filter tabs */}
                <div role="group" aria-label="Filter your reviews" className="flex shrink-0 items-center gap-1 sm:gap-2">
                  {(["all", "MOVIE", "TV"] as const).map((f) => {
                    const label =
                      f === "all"
                        ? "All"
                        : f === "MOVIE"
                          ? "Movies"
                          : "TV Series";
                    const count =
                      f === "all"
                        ? reviews.length
                        : reviews.filter((r) => r.mediaType === f).length;
                    return (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={reviewTypeFilter === f}
                        onClick={() => {
                          setReviewTypeFilter(f);
                          setReviewsVisible(3);
                        }}
                        className="ui-filter-chip min-h-11 min-w-11 whitespace-nowrap max-sm:px-2"
                      >
                        {f === "TV" ? <><span className="sm:hidden" aria-hidden="true">TV</span><span className="sr-only sm:not-sr-only">{label}</span></> : label}
                        <span
                          className="sr-only tabular-nums text-[var(--ink-muted)] sm:not-sr-only"
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Gradient rule */}
              <div className="mb-5 h-px bg-[var(--surface-border)] sm:mb-8" />

              {/* Loading skeletons */}
              {reviewsLoading && (
                <div className="space-y-5">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-48 rounded-2xl bg-white/[0.03] moodies-skeleton border border-white/[0.05]"
                    />
                  ))}
                </div>
              )}

              {/* Empty state — covers both "no reviews at all" and "none in this tab" */}
              {!reviewsLoading && filteredMediaGroups.length === 0 && (
                <ReviewEmptyState filter={reviewTypeFilter} />
              )}

              {/* Review groups — score-stripe card design */}
              {!reviewsLoading && filteredMediaGroups.length > 0 && (
                <div className="space-y-1.5">
                  {filteredMediaGroups
                    .slice(0, reviewsVisible)
                    .map((group, gIdx) => {
                      const rep = group.reviews[0];
                      const isMovie = rep.mediaType === "MOVIE";
                      const href = isMovie
                        ? `/movies/${rep.tmdbId}`
                        : `/tv/${rep.tmdbId}`;
                      const poster = rep.tmdbPoster
                        ? tmdbImage(rep.tmdbPoster, "w92")
                        : null;
                      const visibleCount = cardReviewsVisible[group.key] ?? 1;
                      const visibleReviews = group.reviews.slice(
                        0,
                        visibleCount,
                      );
                      const hasMore = visibleCount < group.reviews.length;
                      const hasLess = visibleCount > 1;

                      return (
                        <motion.div
                          key={group.key}
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22, delay: gIdx * 0.05 }}
                        >
                          {visibleReviews.map((review, rIdx) => {
                            const stars = Math.max(
                              0,
                              Math.min(10, review.rating),
                            );
                            const accentHex =
                              stars >= 8
                                ? "#22c55e"
                                : stars >= 6
                                  ? "#e94f37"
                                  : stars >= 4
                                    ? "#f59e0b"
                                    : "#ef4444";
                            return (
                              <div
                                key={review.id}
                                className="ui-panel mb-2 grid overflow-hidden sm:mb-1.5 sm:flex"
                              >
                                {/* Score stripe */}
                                <div
                                  className="flex min-h-14 items-center justify-between gap-2 px-3 py-2 sm:w-24 sm:shrink-0 sm:flex-col sm:justify-center sm:gap-2 sm:px-2 sm:py-4"
                                  style={{ background: `${accentHex}12` }}
                                >
                                  <div className="flex items-baseline gap-1 sm:block sm:text-center">
                                    <span
                                      className="text-2xl font-bold leading-none"
                                      style={{ color: accentHex }}
                                    >
                                      {stars}
                                    </span>
                                    <span className="text-xs font-semibold uppercase tracking-widest text-[var(--ink-muted)] sm:block">
                                      / 10
                                    </span>
                                  </div>
                                  {review.moodEmojis?.length > 0 && (
                                    <div className="flex shrink-0 items-center justify-center gap-1 sm:flex-wrap">
                                      {review.moodEmojis
                                        .slice(0, 2)
                                        .map((e, i) => (
                                          <ReviewMoodIcon key={i} value={e} />
                                        ))}
                                    </div>
                                  )}
                                </div>

                                {/* Poster column */}
                                <Link
                                  href={href}
                                  aria-label={rep.tmdbTitle || "View title #" + rep.tmdbId}
                                  className="relative hidden w-[72px] flex-shrink-0 overflow-hidden border-l border-white/[0.05] sm:block"
                                >
                                  {poster ? (
                                    <Image
                                      src={poster}
                                      alt=""
                                      fill
                                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
                                      className="object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-white/[0.02]">
                                      {isMovie ? (
                                        <Film className="w-3 h-3 text-white/15" />
                                      ) : (
                                        <Tv className="w-3 h-3 text-white/15" />
                                      )}
                                    </div>
                                  )}
                                </Link>

                                {/* Content */}
                                <div className="flex min-w-0 flex-1 flex-col justify-between border-t border-white/[0.05] px-3 py-4 sm:border-l sm:border-t-0 sm:px-5 sm:py-5">
                                  {/* Review text */}
                                  <div className="mb-3 relative">
                                    {/* Opening quote mark */}
                                    <span
                                      className="pointer-events-none absolute -left-1 -top-1 select-none text-2xl font-bold leading-none"
                                      style={{
                                        color: accentHex,
                                        opacity: 0.35,
                                      }}
                                    >
                                      &quot;
                                    </span>
                                    <p className="line-clamp-4 pl-4 text-sm font-medium leading-relaxed text-white/80 sm:line-clamp-5 sm:text-base">
                                      {review.content}
                                    </p>
                                  </div>

                                  {/* Attribution row — stacks on mobile */}
                                  <div className="flex flex-col gap-1 border-t border-white/[0.04] pt-2 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                                    <Link
                                      href={href}
                                      className="flex items-center gap-1.5 group/attr min-w-0"
                                    >
                                      <span
                                        className="flex-shrink-0 text-xs font-bold uppercase tracking-[0.12em]"
                                        style={{ color: `${accentHex}70` }}
                                      >
                                        {isMovie ? "Movie" : "TV"}
                                      </span>
                                      <span className="text-xs text-[var(--ink-muted)]">
                                        ·
                                      </span>
                                      <span className="truncate text-sm font-semibold text-white/75 transition-colors group-hover/attr:text-white sm:text-base">
                                        {rep.tmdbTitle || `#${rep.tmdbId}`}
                                      </span>
                                      {rep.tmdbYear && (
                                        <span className="flex-shrink-0 text-xs text-[var(--ink-muted)]">
                                          {rep.tmdbYear}
                                        </span>
                                      )}
                                    </Link>

                                    <div className="flex flex-wrap items-center gap-2 sm:flex-shrink-0">
                                      {review.status === "FLAGGED" && (
                                        <span className="rounded border border-yellow-500/15 bg-yellow-500/10 px-1.5 py-0.5 text-xs font-bold uppercase tracking-widest text-yellow-300">
                                          flagged
                                        </span>
                                      )}
                                      {group.reviews.length > 1 &&
                                        rIdx === 0 &&
                                        !hasLess && (
                                          <span className="text-xs font-medium text-[var(--ink-muted)]">
                                            +{group.reviews.length - 1}
                                          </span>
                                        )}
                                      <span className="text-xs font-medium tabular-nums text-[var(--ink-muted)] sm:text-sm">
                                        {new Date(
                                          review.createdAt,
                                        ).toLocaleDateString("en-US", {
                                          month: "short",
                                          day: "numeric",
                                          year: "numeric",
                                        })}
                                        <span className="text-white/30 mx-0.5">
                                          ·
                                        </span>
                                        {new Date(
                                          review.createdAt,
                                        ).toLocaleTimeString("en-US", {
                                          hour: "numeric",
                                          minute: "2-digit",
                                        })}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}

                          {/* Per-title expand / collapse */}
                          {(hasMore || hasLess) && (
                            <div className="flex items-center gap-3 px-2 mb-1">
                              {hasMore && (
                                <>
                                  <button
                                    onClick={() =>
                                      setCardReviewsVisible((prev) => ({
                                        ...prev,
                                        [group.key]: Math.min(
                                          visibleCount + 5,
                                          group.reviews.length,
                                        ),
                                      }))
                                    }
                                    className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
                                  >
                                    <svg
                                      width="10"
                                      height="10"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2.5"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    >
                                      <path d="M6 9l6 6 6-6" />
                                    </svg>
                                    {group.reviews.length - visibleCount <= 5
                                      ? `${group.reviews.length - visibleCount} more`
                                      : "5 more"}
                                  </button>
                                  {group.reviews.length - visibleCount > 5 && (
                                    <button
                                      onClick={() =>
                                        setCardReviewsVisible((prev) => ({
                                          ...prev,
                                          [group.key]: group.reviews.length,
                                        }))
                                      }
                                      className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
                                    >
                                      Show all {group.reviews.length}
                                    </button>
                                  )}
                                </>
                              )}
                              {hasLess && (
                                <button
                                  onClick={() =>
                                    setCardReviewsVisible((prev) => ({
                                      ...prev,
                                      [group.key]: 1,
                                    }))
                                  }
                                  className="ml-auto flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
                                >
                                  <svg
                                    width="10"
                                    height="10"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <path d="M18 15l-6-6-6 6" />
                                  </svg>
                                  Collapse
                                </button>
                              )}
                            </div>
                          )}
                        </motion.div>
                      );
                    })}

                  {/* Global show more / collapse */}
                  {filteredMediaGroups.length > 3 && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 sm:gap-3">
                      {reviewsVisible < filteredMediaGroups.length && (
                        <button
                          onClick={() => setReviewsVisible((v) => v + 3)}
                          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-white/50 text-sm font-medium hover:bg-white/[0.07] hover:text-white/80 hover:border-white/[0.15] transition-all"
                        >
                          <span>Load more</span>
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M6 9l6 6 6-6" />
                          </svg>
                        </button>
                      )}
                      {reviewsVisible > 3 && (
                        <button
                          onClick={() => setReviewsVisible(3)}
                          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06] text-white/30 text-sm font-medium hover:bg-white/[0.05] hover:text-white/60 transition-all"
                        >
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M18 15l-6-6-6 6" />
                          </svg>
                          <span>Collapse</span>
                        </button>
                      )}
                      <span className="ml-auto text-xs font-medium text-[var(--ink-muted)]">
                        {Math.min(reviewsVisible, filteredMediaGroups.length)}{" "}
                        of {filteredMediaGroups.length} titles
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Mobile Filter Modal */}
        <AnimatePresence>
          {mobileFilterOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center sm:p-4"
              onClick={() => setMobileFilterOpen(false)}
            >
              <motion.div
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                className="max-h-[86svh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[var(--surface-border)] bg-[var(--surface-1)] p-5 mobile-native-scroll sm:rounded-2xl sm:p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-lg font-bold">Filters & Sort</h3>
                  <button
                    onClick={() => setMobileFilterOpen(false)}
                    className="p-2 hover:bg-white/5 rounded-lg transition"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  <div>
                    <CustomSelect
                      label="Filter by Type"
                      showLabel
                      value={filterType}
                      onChange={setFilterType}
                      options={[{ value: "all", label: "All Types" }, { value: "movie", label: "Movies" }, { value: "tv", label: "TV Series" }]}
                      widthClass="w-full"
                    />
                  </div>

                  <div>
                    <CustomSelect
                      label="Sort by"
                      showLabel
                      value={sortBy}
                      onChange={setSortBy}
                      options={[{ value: "dateAdded", label: "Date Added" }, { value: "rating", label: "Rating" }, { value: "title", label: "Title" }]}
                      widthClass="w-full"
                    />
                  </div>
                </div>

                <button
                  className="ui-primary-action mt-6 w-full justify-center"
                  onClick={() => setMobileFilterOpen(false)}
                >
                  Apply Filters
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {editOpen && (
            <dialog
              ref={editDialogRef}
              aria-labelledby="profile-edit-heading"
              className="fixed inset-0 m-0 flex h-dvh max-h-none w-full max-w-none items-end justify-center overflow-hidden bg-black/85 p-3 text-[var(--ink)] [&:not([open])]:hidden sm:items-center sm:p-6"
              onCancel={(event) => {
                event.preventDefault();
                if (!profileSaving) {
                  setAvatarPreview(null);
                  setEditOpen(false);
                }
              }}
              onClick={() => {
                if (!profileSaving) {
                  setAvatarPreview(null);
                  setEditOpen(false);
                }
              }}
            >
              <div
                className="ui-overlay-enter relative max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-t-2xl border border-[var(--surface-border)] bg-[var(--surface-1)] p-6 shadow-2xl shadow-black/60 sm:max-h-[calc(100dvh-3rem)] sm:rounded-2xl sm:p-8"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mb-6 flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="relative h-12 w-12 flex-shrink-0">
                      <Image
                        src={MASCOT_SRC}
                        alt="Moodies mascot"
                        fill
                        sizes="48px"
                        className="object-contain"
                      />
                    </div>
                    <div>
                      <p className="ui-kicker">
                        Profile tune-up
                      </p>
                      <h2 id="profile-edit-heading" className="text-xl font-bold sm:text-2xl">
                        Edit profile
                      </h2>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!profileSaving) {
                        setAvatarPreview(null);
                        setEditOpen(false);
                      }
                    }}
                    className="ui-secondary-action size-11 p-0 disabled:opacity-40"
                    disabled={profileSaving}
                    aria-label="Close edit profile"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-4 sm:space-y-5">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <label className="block text-sm font-semibold mb-3 text-white/80">
                      Profile picture
                    </label>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-md bg-[var(--surface-2)] ring-2 ring-[var(--brand-coral)]/50 transition hover:ring-[var(--brand-coral-strong)]"
                      >
                        {avatarPreview ? (
                          <img
                            src={avatarPreview}
                            alt="preview"
                            className="w-full h-full object-cover"
                          />
                        ) : user?.avatarUrl ? (
                          <img
                            src={user.avatarUrl}
                            alt="avatar"
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-2xl font-bold text-white/60">
                            {(user?.name || "U")[0]}
                          </div>
                        )}
                        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/65 py-2 text-xs font-bold text-white opacity-0 transition group-hover:opacity-100">
                          <Camera className="h-3.5 w-3.5" />
                          Change
                        </span>
                      </button>
                      <div className="flex flex-col gap-2">
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleAvatarFile(f);
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => avatarInputRef.current?.click()}
                          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.055] px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/[0.09] hover:text-white"
                        >
                          <Camera className="h-4 w-4" />
                          {avatarPreview ? "Choose another" : "Upload avatar"}
                        </button>
                        {avatarPreview && (
                          <button
                            type="button"
                            onClick={() => setAvatarPreview(null)}
                            className="px-4 py-2 text-left text-sm font-semibold text-red-300 transition hover:text-red-200"
                          >
                            Remove preview
                          </button>
                        )}
                        <p className="max-w-xs text-xs leading-5 text-white/35">
                          Square images work best. Large uploads are resized
                          before saving.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label htmlFor="profile-display-name" className="flex items-center gap-2 text-sm font-semibold text-white/80">
                        <UserRound className="h-4 w-4 text-[var(--brand-coral-strong)]" />
                        Display name
                      </label>
                      <span
                        className={`text-xs tabular-nums ${profileName.length > 48 ? "text-red-400" : "text-white/35"}`}
                      >
                        {profileName.length}/50
                      </span>
                    </div>
                    <input
                      id="profile-display-name"
                      type="text"
                      value={profileName}
                      onChange={(e) =>
                        setProfileName(e.target.value.slice(0, 50))
                      }
                      maxLength={50}
                      className="w-full border-b border-[var(--surface-border)] bg-transparent px-1 py-3 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-coral)] focus:ring-0 sm:text-base"
                      placeholder="Enter your name"
                    />
                    <p className="text-xs text-white/35 mt-1">
                      2-50 characters
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label htmlFor="profile-username" className="flex items-center gap-2 text-sm font-semibold text-white/80">
                        <Sparkles className="h-4 w-4 text-[var(--brand-coral-strong)]" />
                        Username
                      </label>
                      <span
                        className={`text-xs tabular-nums ${profileUsername.length > 18 ? "text-red-400" : "text-white/35"}`}
                      >
                        {profileUsername.length}/20
                      </span>
                    </div>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-white/35">
                        @
                      </span>
                      <input
                        id="profile-username"
                        type="text"
                        value={profileUsername}
                        onChange={(e) =>
                          setProfileUsername(
                            e.target.value
                              .replace(/^@/, "")
                              .replace(/[^a-zA-Z0-9_]/g, "")
                              .slice(0, 20),
                          )
                        }
                        maxLength={20}
                        className="w-full border-b border-[var(--surface-border)] bg-transparent py-3 pl-8 pr-1 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-coral)] focus:ring-0 sm:text-base"
                        placeholder="username"
                      />
                    </div>
                    <p className="text-xs text-white/35 mt-1">
                      3-20 characters, letters, numbers, underscores only
                    </p>
                  </div>

                  <div>
                    <label htmlFor="profile-email" className="mb-2 flex items-center gap-2 text-sm font-semibold text-white/80">
                      <Mail className="h-4 w-4 text-[var(--brand-coral-strong)]" />
                      Email
                    </label>
                    <input
                      id="profile-email"
                      type="email"
                      value={user?.email ?? ""}
                      readOnly
                      className="w-full cursor-not-allowed rounded-xl border border-white/5 bg-white/[0.025] px-4 py-3 text-sm text-white/35 outline-none sm:text-base"
                    />
                    <p className="text-xs text-white/30 mt-1">
                      Email cannot be changed
                    </p>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Shield className="h-4 w-4 text-[var(--brand-coral-strong)]" />
                        <h3 className="text-sm font-bold text-white">
                          Public visibility
                        </h3>
                      </div>
                      <span className="text-xs font-medium text-white/35">
                        Your profile
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(
                        [
                          ["profileInfo", "Profile info"],
                          ["watchlist", "Watchlist"],
                          ["liked", "Liked titles"],
                          ["reviews", "Reviews"],
                          ["badges", "Badges"],
                          ["recentActivity", "Recent activity"],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5"
                        >
                          <span className="flex items-center gap-2 text-sm font-semibold text-white/75">
                            {disclosure[key] ? (
                              <Unlock className="h-4 w-4 text-emerald-300" />
                            ) : (
                              <Lock className="h-4 w-4 text-white/35" />
                            )}
                            {label}
                          </span>
                          <input
                            type="checkbox"
                            checked={disclosure[key]}
                            onChange={() =>
                              setDisclosure((prev) => ({
                                ...prev,
                                [key]: !prev[key],
                              }))
                            }
                            className="h-4 w-4 accent-[var(--brand-coral)]"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {profileError && (
                    <p role="alert" className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-200">
                      {profileError}
                    </p>
                  )}
                </div>

                <div className="mt-7 flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    className="ui-secondary-action order-2 w-full disabled:opacity-50 sm:order-1 sm:w-auto"
                    onClick={() => {
                      setAvatarPreview(null);
                      setEditOpen(false);
                    }}
                    disabled={profileSaving}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="ui-primary-action order-1 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50 sm:order-2 sm:w-auto"
                    onClick={saveProfile}
                    disabled={profileSaving}
                  >
                    <Save className="h-4 w-4" />
                    {profileSaving ? "Saving..." : "Save changes"}
                  </button>
                </div>
              </div>
            </dialog>
        )}
      </div>
      {/* Avatar Lightbox — full-screen */}
      <AnimatePresence>
        {avatarLightbox && user?.avatarUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8"
            onClick={() => setAvatarLightbox(false)}
          >
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/90" />

            {/* Close button */}
            <button
              onClick={() => setAvatarLightbox(false)}
              className="absolute top-4 right-4 z-10 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 transition flex items-center justify-center text-white"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Image — fills as much screen as possible */}
            <motion.img
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ duration: 0.2 }}
              src={user.avatarUrl}
              alt="Profile picture"
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="relative z-10 max-h-[90vh] max-w-[90vw] w-auto h-auto rounded-2xl object-contain shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
