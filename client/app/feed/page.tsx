"use client";
import PageSkeleton from "@/components/loading/PageSkeleton";
import { cn } from "@/lib/utils";
import { tmdbImage } from "@/lib/tmdb";
import { useState, useRef, useEffect, useCallback } from "react";
import RatingBadge from "@/components/ui/rating-badge";
import type { ReactNode } from "react";
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from "framer-motion";
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  ExternalLink,
  Maximize2,
  Play,
  RefreshCw,
  Sparkles,
  Search,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ActionButtons from "@/components/ui/actionButtons";
import { TmdbImage as Image } from "@/components/ui/TmdbImage";
import { useWatchlist } from "@/hooks/useWatchlist";
import { useLiked } from "@/hooks/useLiked";
import { useAuth } from "@/app/context/AuthProvider";
import { createTrailerReveal } from "@/lib/trailer-reveal";
import {
  YT_PLAYER_STATE,
  createYouTubePlayer,
  loadYouTubeApi,
  type YouTubePlayer,
} from "@/lib/youtube-player";

interface VideoItem {
  id: number;
  title?: string;
  name?: string;
  overview: string;
  poster_path: string;
  backdrop_path: string;
  release_date?: string;
  first_air_date?: string;
  original_language?: string;
  genres?: string[];
  vote_average: number;
  media_type: "movie" | "tv";
  primary_video: {
    key: string;
    name: string;
    type: string;
    site: string;
    video_type?: string;
    video_type_label?: string;
    aspect_ratio?: number;
    orientation?: "portrait" | "landscape";
  };
  video_key?: string;
  video_name?: string;
  video_type?: string;
  video_type_label?: string;
  aspect_ratio?: number;
  orientation?: "portrait" | "landscape";
  videos: unknown[];
}

type FeedContentLike = Partial<VideoItem> & {
  type?: string;
  number_of_seasons?: number;
};

type Category = "all" | "upcoming";
type LoadingMode = "idle" | "initial" | "more" | "refresh";
/** Playback signals the mounted player reports back to the page. */
type FeedPlayerStatus = "playing" | "paused" | "blocked" | "error" | "muted";
const FEED_STARTUP_COVER_MS = 3000;
const FEED_FULLSCREEN_COVER_MS = 2000;
const FEED_FULLSCREEN_START_TIMEOUT_MS = 6000;

const feedStepClass =
  "grid size-11 cursor-pointer place-items-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-default disabled:opacity-35";

const feedTabs: Array<{
  value: Category;
  label: string;
  shortLabel: string;
  icon: ReactNode;
}> = [
  {
    value: "all",
    label: "All Videos",
    shortLabel: "All",
    icon: <Clapperboard className="h-4 w-4" />,
  },
  {
    value: "upcoming",
    label: "Upcoming",
    shortLabel: "Soon",
    icon: <Calendar className="h-4 w-4" />,
  },
];

function getFeedRatingBadge(item: FeedContentLike, today = new Date().toISOString().slice(0, 10)) {
  const releaseDate = (item.release_date || item.first_air_date || "").slice(0, 10);
  const isUpcoming = /^\d{4}-\d{2}-\d{2}$/.test(releaseDate) && releaseDate > today;
  const rating = Number(item.vote_average);
  const hasRating = !isUpcoming && Number.isFinite(rating) && rating > 0 && rating <= 10;
  return { isUpcoming, hasRating, label: isUpcoming ? "Upcoming" : hasRating ? rating.toFixed(1) : "Not rated" };
}

function FeedRating({ item }: { item: FeedContentLike }) {
  const { isUpcoming, hasRating } = getFeedRatingBadge(item);
  if (hasRating) return <RatingBadge rating={Number(item.vote_average)} />;
  return <span className="ui-label">{isUpcoming ? "Upcoming" : "Not rated"}</span>;
}

export default function VideoFeedPage() {
  const router = useRouter();
  const { user } = useAuth();

  // Configuration constants
  const PREFETCH_THRESHOLD = 5;
  const WINDOW_SIZE = 20;
  const CLEANUP_THRESHOLD = 10;
  const INITIAL_FETCH_SIZE = 15;
  const PREFETCH_SIZE = 10;

  const [expanded, setExpanded] = useState(false);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loadingMode, setLoadingMode] = useState<LoadingMode>("idle");
  const [hasMore, setHasMore] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<Category>("all");
  const isFetchingRef = useRef(false);
  const nextPageRef = useRef(1);
  const sessionSaltRef = useRef(Math.floor(Math.random() * 4294967296));
  const seenVideoIdsRef = useRef<Set<string>>(new Set());
  const indexOffsetRef = useRef(0);
  const retryCountRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const fetchGenerationRef = useRef(0);
  const viewerIdRef = useRef<string>("");
  const reportedViewsRef = useRef<Set<string>>(new Set());

  // Each new iframe starts muted. Safari's audio permission for the previous
  // player does not carry over to a newly mounted player after a swipe.
  // Sound is enabled directly by a deliberate tap on the active clip.
  const [muted, setMuted] = useState(true);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  const [panelOpen, setPanelOpen] = useState(false);
  const {
    isLiked,
    like: addToLiked,
    unlike: removeFromLiked,
    ready: likedReady,
  } = useLiked();
  const [isPlaying, setIsPlaying] = useState(false);
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [playerError, setPlayerError] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playerReloadKey, setPlayerReloadKey] = useState(0);
  const [modalBackdropError, setModalBackdropError] = useState(false);
  const [isMobileFullscreen, setIsMobileFullscreen] = useState(false);
  const [fullscreenSession, setFullscreenSession] = useState(0);
  const [isTogglingWatchlist, setIsTogglingWatchlist] = useState(false);
  const {
    isInWatchlist,
    add: addToWatchlist,
    remove: removeFromWatchlist,
  } = useWatchlist();

  const reduceMotion = useReducedMotion();
  const slideOffset = useMotionValue(0);
  const touchGesture = useRef<{ x: number; y: number; time: number; offset: number } | null>(null);
  const wheelGesture = useRef({ time: 0, direction: 0, distance: 0, stepped: false });
  const containerRef = useRef<HTMLDivElement>(null);
  /** Live player instance, published by the mounted slide's own player. */
  const playerRef = useRef<YouTubePlayer | null>(null);
  const isPlayingRef = useRef(false);
  const manuallyPausedRef = useRef(false);
  const autoplayBlockedRef = useRef(false);
  const gatesClearRef = useRef(true);
  const recoveryTimerRef = useRef<number | null>(null);
  const recoveryAttemptsRef = useRef(0);
  const wasPlayingBeforeFullscreenRef = useRef(true);
  const [videoReady, setVideoReady] = useState(false);
  const [feedVisible, setFeedVisible] = useState(true);

  const currentVideo = videos[currentIndex];

  useEffect(() => {
    if (user?.id) {
      viewerIdRef.current = `user:${user.id}`;
      return;
    }

    try {
      const storageKey = "moodiesFeedViewerId";
      const existing = localStorage.getItem(storageKey);
      if (existing) {
        viewerIdRef.current = existing;
        return;
      }
      const created = `anon:${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      localStorage.setItem(storageKey, created);
      viewerIdRef.current = created;
    } catch {
      if (!viewerIdRef.current) {
        viewerIdRef.current = `session:${Math.random().toString(36).slice(2)}`;
      }
    }
  }, [user?.id]);

  const getContentType = useCallback(
    (item: FeedContentLike): "movie" | "tv" => {
      if (item.media_type) return item.media_type;
      if (item.type === "movies" || item.type === "movie") return "movie";
      if (item.type === "tv") return "tv";
      if (item.number_of_seasons || item.first_air_date || item.name)
        return "tv";
      return "movie";
    },
    [],
  );

  const currentContentType = currentVideo ? getContentType(currentVideo) : "movie";
  const watchType = currentContentType === "tv" ? "series" : "movie";
  const inWatchlist = currentVideo
    ? isInWatchlist(String(currentVideo.id), watchType)
    : false;
  const likeType = currentContentType === "tv" ? "series" : "movie";
  const liked = currentVideo
    ? isLiked(String(currentVideo.id), likeType)
    : false;

  const handleLikeToggle = useCallback(async () => {
    if (!currentVideo) return;
    if (!likedReady) {
      router.push("/auth/login");
      return;
    }
    const meta = {
      title: currentVideo.title || currentVideo.name,
      posterUrl: currentVideo.poster_path
        ? tmdbImage(currentVideo.poster_path, "w200")
        : null,
      duration: 3000,
    };
    if (liked) await removeFromLiked(String(currentVideo.id), likeType, meta);
    else await addToLiked(String(currentVideo.id), likeType, meta);
  }, [
    currentVideo,
    liked,
    likeType,
    likedReady,
    addToLiked,
    removeFromLiked,
    router,
  ]);

  const handleWatchlistToggle = useCallback(async () => {
    if (!currentVideo || isTogglingWatchlist) return;
    if (!user) {
      router.push("/auth/login");
      return;
    }
    setIsTogglingWatchlist(true);
    try {
      if (inWatchlist) {
        await removeFromWatchlist(String(currentVideo.id), watchType, {
          title: currentVideo.title || currentVideo.name,
          posterUrl: currentVideo.poster_path
            ? tmdbImage(currentVideo.poster_path, "w200")
            : null,
          variant: "info",
          duration: 3500,
        });
      } else {
        await addToWatchlist(String(currentVideo.id), watchType, {
          title: currentVideo.title || currentVideo.name,
          posterUrl: currentVideo.poster_path
            ? tmdbImage(currentVideo.poster_path, "w200")
            : null,
          variant: "success",
          duration: 3500,
        });
      }
    } catch (error) {
      console.error("Failed to toggle watchlist:", error);
    } finally {
      setIsTogglingWatchlist(false);
    }
  }, [
    currentVideo,
    inWatchlist,
    watchType,
    isTogglingWatchlist,
    addToWatchlist,
    removeFromWatchlist,
    user,
    router,
  ]);

  const href = currentVideo
    ? `/${getContentType(currentVideo) === "tv" ? "tv" : "movies"}/${currentVideo.id}`
    : undefined;

  const getVideoIdentity = useCallback(
    (video: VideoItem) => {
      const videoKey = video.video_key || video.primary_video?.key || "primary";
      return `${video.media_type || getContentType(video)}:${video.id}:${videoKey}`;
    },
    [getContentType],
  );
  const currentVideoIdentity = currentVideo
    ? getVideoIdentity(currentVideo)
    : "";
  const loading = loadingMode !== "idle";

  const fetchMoreVideos = useCallback(
    async (
      isInitial = false,
      mode: LoadingMode = isInitial ? "initial" : "more",
    ) => {
      if (isFetchingRef.current) return;
      if (!isInitial && !hasMore) return;
      isFetchingRef.current = true;
      setLoadingMode(mode);
      setFeedError(null);

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      const requestGeneration = fetchGenerationRef.current;

      try {
        const base = process.env.NEXT_PUBLIC_API_URL || "https://dev.api.moodies.tech/api";
        const limit = isInitial ? INITIAL_FETCH_SIZE : PREFETCH_SIZE;
        const currentPage = nextPageRef.current;
        const viewerParam = viewerIdRef.current
          ? `&viewerId=${encodeURIComponent(viewerIdRef.current)}`
          : "";
        const endpoint =
          activeCategory === "upcoming"
            ? `${base}/all/upcoming-trailers-feed?page=${currentPage}&limit=${limit}&salt=${sessionSaltRef.current}${viewerParam}`
            : `${base}/all/video-feed?page=${currentPage}&limit=${limit}&salt=${sessionSaltRef.current}${viewerParam}`;

        const res = await fetch(endpoint, { signal: controller.signal });
        if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);
        const data = await res.json();
        if (requestGeneration !== fetchGenerationRef.current) return;
        const results = Array.isArray(data) ? data : data.results || [];

        if (results.length > 0) {
          const uniqueVideos: VideoItem[] = [];
          for (const video of results as VideoItem[]) {
            if (!video.primary_video?.key) continue;
            const identity = getVideoIdentity(video);
            if (seenVideoIdsRef.current.has(identity)) continue;
            seenVideoIdsRef.current.add(identity);
            uniqueVideos.push(video);
          }

          if (uniqueVideos.length > 0) {
            retryCountRef.current = 0;
            setVideos((prev) => {
              const prevIds = new Set(
                prev.map((video) => getVideoIdentity(video)),
              );
              return [
                ...prev,
                ...uniqueVideos.filter(
                  (video) => !prevIds.has(getVideoIdentity(video)),
                ),
              ];
            });
            nextPageRef.current = Number(data.nextPage) || currentPage + 1;
            const backendHasMore =
              data.hasMore !== undefined
                ? data.hasMore
                : uniqueVideos.length >= Math.floor(limit * 0.7);
            setHasMore(Boolean(backendHasMore));
          } else {
            const backendHasMore =
              data.hasMore !== undefined ? data.hasMore : currentPage < 100;
            if (retryCountRef.current < 2 && backendHasMore) {
              retryCountRef.current += 1;
              nextPageRef.current = Number(data.nextPage) || currentPage + 1;
              isFetchingRef.current = false;
              setLoadingMode("idle");
              retryTimerRef.current = window.setTimeout(
                () => fetchMoreVideos(false),
                180,
              );
              return;
            }
            setHasMore(false);
          }
        } else if (data.hasMore && data.nextPage > currentPage) {
          nextPageRef.current = data.nextPage;
          isFetchingRef.current = false;
          setLoadingMode("idle");
          retryTimerRef.current = window.setTimeout(() => fetchMoreVideos(false), 180);
        } else {
          setHasMore(false);
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
        console.error("Error fetching videos:", error);
        setFeedError("Could not load this feed. Please try again.");
        setHasMore(videos.length > 0);
      } finally {
        if (requestGeneration === fetchGenerationRef.current) {
          setLoadingMode("idle");
        }
        isFetchingRef.current = false;
        if (fetchAbortRef.current === controller) fetchAbortRef.current = null;
      }
    },
    [
      activeCategory,
      hasMore,
      INITIAL_FETCH_SIZE,
      PREFETCH_SIZE,
      videos.length,
      getVideoIdentity,
    ],
  );
  const destroyActivePlayer = useCallback(() => {
    const player = playerRef.current;
    playerRef.current = null;
    if (!player) return;
    try {
      player.destroy();
    } catch {
      /* the API has already torn this player down */
    }
  }, []);

  const cleanupOldVideos = useCallback(() => {
    const videosAhead = videos.length - currentIndex;
    if (currentIndex > CLEANUP_THRESHOLD && videosAhead > WINDOW_SIZE / 2) {
      const keepFrom = Math.max(0, currentIndex - 2);
      if (keepFrom > 0) {
        // Dropped slides unmount, and each slide owns its player, so their
        // players are destroyed by their own effect cleanup.
        setVideos((prev) => prev.slice(keepFrom));
        indexOffsetRef.current += keepFrom;
        setCurrentIndex((prev) => prev - keepFrom);
      }
    }
  }, [currentIndex, videos.length, CLEANUP_THRESHOLD, WINDOW_SIZE]);

  const resetFeed = useCallback(
    (mode: LoadingMode = "initial") => {
      fetchGenerationRef.current += 1;
      fetchAbortRef.current?.abort();
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      destroyActivePlayer();
      touchGesture.current = null;
      slideOffset.jump(0);
      setVideoReady(false);
      setAutoplayBlocked(false);
      setVideos([]);
      setCurrentIndex(0);
      indexOffsetRef.current = 0;
      seenVideoIdsRef.current = new Set();
      nextPageRef.current = 1;
      sessionSaltRef.current = Math.floor(Math.random() * 4294967296);
      retryCountRef.current = 0;
      reportedViewsRef.current = new Set();
      setFeedError(null);
      setHasMore(true);
      setPanelOpen(false);
      setExpanded(false);
      isFetchingRef.current = false;
      const timer = window.setTimeout(() => fetchMoreVideos(true, mode), 80);
      return () => window.clearTimeout(timer);
    },
    [fetchMoreVideos, destroyActivePlayer, slideOffset],
  );

  useEffect(() => {
    const distanceFromEnd = videos.length - currentIndex - 1;
    if (
      distanceFromEnd <= PREFETCH_THRESHOLD &&
      hasMore &&
      !isFetchingRef.current
    )
      fetchMoreVideos(false);
  }, [
    currentIndex,
    videos.length,
    hasMore,
    PREFETCH_THRESHOLD,
    fetchMoreVideos,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => cleanupOldVideos(), 500);
    return () => clearTimeout(timer);
  }, [currentIndex, cleanupOldVideos]);

  useEffect(() => {
    const cleanup = resetFeed("initial");
    return () => {
      cleanup?.();
      fetchAbortRef.current?.abort();
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    };
    // This reset should only run when the selected feed changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory]);

  // Close panel when video changes
  useEffect(() => {
    setPanelOpen(false);
    setExpanded(false);
    setVideoReady(false);
    setPlayerError(false);
    setAutoplayBlocked(false);
    setModalBackdropError(false);
    setIsMobileFullscreen(false);
    manuallyPausedRef.current = false;
    setManuallyPaused(false);
    setIsPlaying(false);
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    recoveryAttemptsRef.current = 0;
  }, [currentIndex]);

  // Safety net for a player that never reaches PLAYING. `videoReady` is now
  // derived from real player state, so this can finally fire on a video that is
  // genuinely stuck instead of being disarmed the moment markup appeared.
  useEffect(() => {
    if (!currentVideo || videoReady || autoplayBlocked || !feedVisible || panelOpen || manuallyPaused) return;
    const timer = window.setTimeout(() => setPlayerError(true), 12000);
    return () => window.clearTimeout(timer);
  }, [
    currentVideo,
    currentVideoIdentity,
    playerReloadKey,
    videoReady,
    autoplayBlocked,
    feedVisible,
    panelOpen,
    manuallyPaused,
  ]);

  useEffect(() => {
    if (!currentVideo?.id || !currentVideo.primary_video?.key) return;
    if (!viewerIdRef.current) return;

    const identity = getVideoIdentity(currentVideo);
    if (reportedViewsRef.current.has(identity)) return;

    const timer = window.setTimeout(() => {
      reportedViewsRef.current.add(identity);
      const base = process.env.NEXT_PUBLIC_API_URL || "https://dev.api.moodies.tech/api";
      void fetch(`${base}/all/video-feed/viewed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          viewerId: viewerIdRef.current,
          mediaType: getContentType(currentVideo),
          id: currentVideo.id,
          videoKey: currentVideo.primary_video.key,
        }),
        keepalive: true,
      }).catch(() => {
        reportedViewsRef.current.delete(identity);
      });
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [
    currentVideo,
    currentVideo?.id,
    currentVideo?.primary_video?.key,
    getContentType,
    getVideoIdentity,
  ]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    manuallyPausedRef.current = manuallyPaused;
  }, [manuallyPaused]);

  useEffect(() => {
    autoplayBlockedRef.current = autoplayBlocked;
  }, [autoplayBlocked]);

  useEffect(() => {
    gatesClearRef.current = feedVisible && !panelOpen && !isMobileFullscreen && !manuallyPaused;
  }, [feedVisible, panelOpen, isMobileFullscreen, manuallyPaused]);

  // ── PLAYER CONTROL LAYER ──────────────────────────────────────
  // Every playback signal comes from the YouTube IFrame API. The feed no longer
  // posts raw `postMessage` commands at an embed iframe: that protocol is
  // undocumented, no message channel was ever bound here, so the page was
  // driving a player it could not observe and calling a video "ready" as soon as
  // its markup parsed.
  const attachPlayer = useCallback((player: YouTubePlayer | null) => {
    playerRef.current = player;
  }, []);

  const handlePlayerStatus = useCallback((status: FeedPlayerStatus) => {
    if (status === "muted") {
      setMuted(true);
      setAudioUnlocked(false);
      return;
    }
    if (status === "playing") {
      setAutoplayBlocked(false);
      setVideoReady(true);
      setPlayerError(false);
      setIsPlaying(true);
      return;
    }
    if (status === "paused") {
      setIsPlaying(false);
      // A pause nobody in this page asked for. Chrome quietly suspends muted
      // autoplays it decides are background noise, so recover it a couple of
      // times; if the browser keeps refusing, the forced play comes back as
      // "blocked" and the viewer gets an explicit control instead of a freeze.
      // The recovery never touches isPlaying: the player's own PLAYING event is
      // what is allowed to claim the video came back.
      if (
        recoveryTimerRef.current !== null ||
        recoveryAttemptsRef.current >= 2 ||
        !gatesClearRef.current
      ) {
        return;
      }
      recoveryTimerRef.current = window.setTimeout(() => {
        recoveryTimerRef.current = null;
        recoveryAttemptsRef.current += 1;
        if (!gatesClearRef.current) return;
        try {
          playerRef.current?.playVideo();
        } catch {
          /* the player is mid-teardown */
        }
      }, 500);
      return;
    }
    if (status === "blocked") {
      // The browser refused to start the video. Show an explicit gesture
      // instead of a loading spinner that will never resolve.
      setAutoplayBlocked(true);
      setVideoReady(false);
      setIsPlaying(false);
      return;
    }
    setPlayerError(true);
    setVideoReady(false);
    setAutoplayBlocked(false);
    setIsPlaying(false);
  }, []);

  const pauseActiveVideo = useCallback(() => {
    try {
      playerRef.current?.pauseVideo();
    } catch {
      /* the player is mid-teardown */
    }
    setIsPlaying(false);
  }, []);

  const playActiveVideo = useCallback(
    (force = false) => {
      if (!currentVideo || !feedVisible || panelOpen || isMobileFullscreen) return;
      if (manuallyPausedRef.current && !force) return;
      // A video the browser blocked only restarts from a real gesture; retrying
      // from an effect just bounces off the same autoplay policy.
      if (autoplayBlockedRef.current && !force) return;
      const player = playerRef.current;
      if (!player) return;

      setAutoplayBlocked(false);
      player.playVideo();
    },
    [currentVideo, feedVisible, panelOpen, isMobileFullscreen],
  );

  /**
   * Recovers a video the browser refused to autoplay. Must be called directly
   * from a click handler: the user gesture is what unlocks playback, and
   * deferring the call (a timeout, an effect) loses it.
   */
  const startPlaybackFromGesture = useCallback(() => {
    manuallyPausedRef.current = false;
    setManuallyPaused(false);
    playActiveVideo(true);
  }, [playActiveVideo]);

  /** Turns sound on from a deliberate tap, then keeps the video running. */
  const enableAudio = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      player.setVolume(100);
      player.unMute();
      setAudioUnlocked(true);
      setMuted(false);
      // Unmuting can flip a tolerated muted stream into a blocked one, so
      // restart inside the same gesture rather than waiting to notice.
      if (!manuallyPausedRef.current && !panelOpen) {
        player.playVideo();
        setAutoplayBlocked(false);
      }
    } catch {
      /* the player is mid-teardown */
    }
  }, [panelOpen]);

  const toggleMute = useCallback(() => {
    if (muted) {
      enableAudio();
      return;
    }
    // Apply the audio change in this handler, while Safari still has the tap's
    // user activation. A later React effect cannot reliably unlock audio.
    try {
      playerRef.current?.mute();
      setMuted(true);
    } catch {
      /* the player is mid-teardown */
    }
  }, [muted, enableAudio]);

  const settleSlide = useCallback((from: number) => {
    slideOffset.jump(reduceMotion ? 0 : from);
    if (!reduceMotion && from) {
      void animate(slideOffset, 0, { type: "spring", stiffness: 320, damping: 32 });
    }
  }, [reduceMotion, slideOffset]);

  const stepFeed = useCallback((direction: number) => {
    touchGesture.current = null;
    const next = currentIndex + direction;
    if (next < 0 || next >= videos.length) {
      settleSlide(slideOffset.get());
      if (direction > 0 && hasMore) void fetchMoreVideos(false);
      return;
    }
    settleSlide(direction * (48 + Math.abs(slideOffset.get()) * 0.4));
    setCurrentIndex(next);
  }, [currentIndex, fetchMoreVideos, hasMore, settleSlide, slideOffset, videos.length]);

  useEffect(() => {
    const container = containerRef.current;
    const cancelTouch = () => {
      if (!touchGesture.current) return;
      touchGesture.current = null;
      settleSlide(slideOffset.get());
    };
    if (!container || panelOpen || isMobileFullscreen || !currentVideo) {
      cancelTouch();
      return;
    }

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
      const delta = event.deltaY * unit;
      const direction = Math.sign(delta);
      const now = performance.now();
      const gesture = wheelGesture.current;
      if (now - gesture.time > 140 || gesture.direction !== direction) {
        gesture.distance = 0;
        gesture.stepped = false;
      }
      gesture.time = now;
      gesture.direction = direction;
      if (gesture.stepped) return;
      gesture.distance += Math.abs(delta);
      if (gesture.distance >= 36) {
        gesture.stepped = true;
        stepFeed(direction);
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        cancelTouch();
        return;
      }
      const control = (event.target as Element).closest("a, button, input");
      if (control && !control.hasAttribute("data-feed-gesture")) return;
      const point = event.touches[0];
      slideOffset.stop();
      touchGesture.current = {
        x: point.clientX,
        y: point.clientY,
        time: performance.now(),
        offset: slideOffset.get(),
      };
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = touchGesture.current;
      if (!touch || reduceMotion || event.touches.length !== 1) return;
      const point = event.touches[0];
      const vertical = point.clientY - touch.y;
      if (Math.abs(vertical) <= Math.abs(point.clientX - touch.x)) {
        slideOffset.set(touch.offset);
        return;
      }
      const edge = vertical > 0 ? currentIndex === 0 : currentIndex === videos.length - 1;
      slideOffset.set(touch.offset + vertical / (1 + Math.abs(vertical) / (edge ? 32 : 112)));
    };
    const onTouchEnd = (event: TouchEvent) => {
      const touch = touchGesture.current;
      if (!touch) return;
      const point = event.changedTouches[0];
      const distance = touch.y - point.clientY;
      const horizontal = Math.abs(touch.x - point.clientX);
      const duration = Math.max(performance.now() - touch.time, 1);
      touchGesture.current = null;
      const verticalSwipe = Math.abs(distance) > horizontal && Math.abs(distance) >= 14;
      if (verticalSwipe && (Math.abs(distance) >= 48 || Math.abs(distance) / duration > 0.45)) {
        if (event.cancelable) event.preventDefault();
        stepFeed(Math.sign(distance));
      } else {
        settleSlide(slideOffset.get());
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      stepFeed(event.key === "ArrowDown" ? 1 : -1);
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchmove", onTouchMove, { passive: true });
    container.addEventListener("touchend", onTouchEnd, { passive: false });
    container.addEventListener("touchcancel", cancelTouch);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", cancelTouch);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [currentIndex, currentVideo, isMobileFullscreen, panelOpen, reduceMotion, settleSlide, slideOffset, stepFeed, videos.length]);

  // Playback gate: a trailer only runs while the tab is visible, the details
  // panel is closed, the user has not paused it and the browser has not blocked
  // autoplay. Opening the panel pauses; closing it resumes.
  useEffect(() => {
    if (!currentVideo) return;
    if (!feedVisible || panelOpen || isMobileFullscreen) {
      pauseActiveVideo();
      return;
    }
    if (manuallyPausedRef.current || autoplayBlocked) return;
    const timer = window.setTimeout(() => playActiveVideo(), 260);
    return () => window.clearTimeout(timer);
  }, [
    autoplayBlocked,
    currentVideo,
    feedVisible,
    panelOpen,
    isMobileFullscreen,
    pauseActiveVideo,
    playActiveVideo,
  ]);

  useEffect(() => {
    if (!panelOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previousOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.overscrollBehavior = previousOverscroll;
    };
  }, [panelOpen]);

  // Only tab visibility gates playback. The old `blur` handler marked the feed
  // hidden whenever the window lost focus, and a window that never fires
  // `focus` again (clicking into another monitor, a devtools focus steal) left
  // every later play attempt early-returning for the rest of the session.
  useEffect(() => {
    const handleVisibilityChange = () => {
      setFeedVisible(document.visibilityState === "visible");
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  const togglePlayPause = () => {
    if (!currentVideo) return;
    if (!playerRef.current) return;
    if (isPlaying) {
      manuallyPausedRef.current = true;
      setManuallyPaused(true);
      pauseActiveVideo();
    } else {
      startPlaybackFromGesture();
    }
  };

  const videoTitle = currentVideo?.title || currentVideo?.name || "";
  const currentPoster = currentVideo?.poster_path
    ? tmdbImage(currentVideo.poster_path, "w342")
    : null;
  const currentBackdrop = currentVideo?.backdrop_path
    ? tmdbImage(currentVideo.backdrop_path, "w1280")
    : currentPoster;
  const currentYear =
    currentVideo?.release_date || currentVideo?.first_air_date
      ? new Date(
          currentVideo.release_date ?? currentVideo.first_air_date!,
        ).getFullYear()
      : null;
  const currentReleaseDateLabel =
    currentVideo?.release_date || currentVideo?.first_air_date
      ? new Date(
          currentVideo.release_date ?? currentVideo.first_air_date!,
        ).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : null;
  const currentVideoTypeLabel =
    currentVideo?.video_type_label ||
    currentVideo?.primary_video?.video_type_label ||
    currentVideo?.video_type ||
    currentVideo?.primary_video?.video_type ||
    currentVideo?.primary_video?.type ||
    "Video";
  const currentAspectRatio =
    currentVideo?.aspect_ratio ?? currentVideo?.primary_video?.aspect_ratio;
  const currentOrientation =
    currentVideo?.orientation ?? currentVideo?.primary_video?.orientation;
  const isPortraitVideo =
    currentOrientation === "portrait" ||
    (typeof currentAspectRatio === "number" && currentAspectRatio < 1);
  const isLandscapeVideo = !isPortraitVideo;
  const openMobileFullscreen = () => {
    if (!currentVideo || !isLandscapeVideo) return;
    wasPlayingBeforeFullscreenRef.current =
      isPlayingRef.current && !manuallyPausedRef.current;
    gatesClearRef.current = false;
    pauseActiveVideo();
    setFullscreenSession((session) => session + 1);
    setIsMobileFullscreen(true);
  };

  const closeMobileFullscreen = useCallback(() => {
    setIsMobileFullscreen(false);
    if (
      wasPlayingBeforeFullscreenRef.current &&
      !manuallyPausedRef.current &&
      feedVisible
    ) {
      window.setTimeout(() => playActiveVideo(), 180);
    }
  }, [feedVisible, playActiveVideo]);

  useEffect(() => {
    if (!isMobileFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMobileFullscreen();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [closeMobileFullscreen, isMobileFullscreen]);

  const videoFrameSizeClassName = cn(
    isPortraitVideo
      ? "h-[100svh] w-screen max-w-none lg:h-[calc(100svh-1rem)] lg:w-[calc((100svh-1rem)*0.5625)]"
      : "h-[100svh] w-screen max-w-none lg:h-[100svh] lg:w-screen",
  );
  const videoFrameClassName = cn(
    "relative isolate overflow-hidden bg-black",
    isPortraitVideo &&
      "lg:rounded-[1.5rem] lg:ring-1 lg:ring-white/10 lg:shadow-[0_30px_110px_rgba(0,0,0,0.78)]",
    videoFrameSizeClassName,
  );

  const playbackAllowed = feedVisible && !panelOpen && !isMobileFullscreen && !manuallyPaused;

  return (
    <div
      ref={containerRef}
      className={cn(
        "fixed inset-0 h-[100svh] w-full overflow-hidden overscroll-none bg-black",
        panelOpen ? "touch-pan-y" : "touch-pinch-zoom",
      )}
    >
      <p role="status" className="sr-only">{videoTitle}</p>
      {loading && videos.length === 0 && <div className="pointer-events-none absolute inset-0"><PageSkeleton variant="feed" /></div>}
      {/* ── TOP NAVBAR ──────────────────────────────────────────── */}
      <motion.nav
        initial={{ y: -56, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="pointer-events-none fixed left-0 right-0 top-0 z-50 bg-gradient-to-b from-black/60 via-black/25 to-transparent px-2 pb-10 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5 sm:pb-14"
      >
        <div className="mx-auto grid w-full max-w-7xl grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-1 sm:gap-2">
          <Link
            href="/"
            className="pointer-events-auto flex size-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/25 shadow-xl shadow-black/25 backdrop-blur-xl transition hover:border-white/25 hover:bg-black/40"
          >
            <Image
              src="/images/moodies-transparent.png"
              alt="Moodies"
              width={30}
              height={30}
              className="h-7 w-7 object-contain sm:h-8 sm:w-8"
            />
          </Link>

          <div className="flex min-w-0 justify-center">
            <div className="pointer-events-auto grid w-full max-w-[24rem] grid-cols-2 gap-1 rounded-full border border-white/15 bg-black/25 shadow-xl shadow-black/25 backdrop-blur-xl transition-colors hover:bg-black/35 sm:p-1">
              {feedTabs.map((tab) => (
                <motion.button
                  key={tab.value}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => setActiveCategory(tab.value)}
                  className={cn(
                    "relative h-11 min-w-0 overflow-hidden rounded-full px-2 py-1.5 text-left transition-colors duration-200 sm:px-3",
                    activeCategory === tab.value
                      ? "text-white"
                      : "text-white/55 hover:bg-white/[0.04] hover:text-white/85",
                  )}
                >
                  {activeCategory === tab.value && (
                    <motion.span
                      layoutId="pill"
                      className="absolute inset-0 rounded-full bg-white/18 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]"
                      transition={{
                        type: "spring",
                        stiffness: 420,
                        damping: 34,
                      }}
                    />
                  )}
                  <span className="relative z-10 flex items-center justify-center gap-2 sm:justify-start">
                    <span
                      className={cn(
                        "hidden text-white/80 sm:block",
                        activeCategory === tab.value &&
                          "text-[var(--brand-coral-strong)]",
                      )}
                    >
                      {tab.icon}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-center text-xs font-black sm:text-left">
                        <span className="sm:hidden">{tab.shortLabel}</span>
                        <span className="hidden sm:inline">{tab.label}</span>
                      </span>
                    </span>
                  </span>
                </motion.button>
              ))}
            </div>
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-0 rounded-full border border-white/15 bg-black/25 shadow-xl shadow-black/25 backdrop-blur-xl transition-colors hover:bg-black/35 sm:gap-1 sm:p-1">
            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.93 }}
              onClick={() => resetFeed("refresh")}
              disabled={loading}
              className="flex size-11 items-center justify-center rounded-full text-white/70 transition-all hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Refresh feed"
            >
              <RefreshCw
                className={cn(
                  "h-4 w-4 sm:h-5 sm:w-5",
                  loadingMode === "refresh" && "motion-safe:animate-spin",
                )}
              />
            </motion.button>
            <Link
              href="/search"
              prefetch
              className="flex size-11 items-center justify-center rounded-full text-white/70 transition-all hover:bg-white/10 hover:text-white"
              aria-label="Search"
            >
              <Search className="h-4 w-4 sm:h-5 sm:w-5" />
            </Link>
            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.93 }}
              onClick={() => router.push("/profile")}
              className="flex size-11 items-center justify-center rounded-full text-white/70 transition-all hover:bg-white/10 hover:text-white"
              aria-label="Profile"
            >
              <User className="h-4 w-4 sm:h-5 sm:w-5" />
            </motion.button>
          </div>
        </div>
      </motion.nav>

      {/* ── MAIN VIDEO AREA ─────────────────────────────────────── */}
      <div className="relative flex h-[100svh] w-full items-center justify-center overflow-hidden bg-black">
        {currentBackdrop && (
          <div
            className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-50 blur-3xl saturate-125"
            style={{ backgroundImage: `url(${currentBackdrop})` }}
            aria-hidden="true"
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-black/30" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_44%,transparent_20%,rgba(0,0,0,0.14)_58%,rgba(0,0,0,0.72)_100%)]" />
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-24 bg-gradient-to-b from-black/35 via-black/10 to-transparent" />
        <motion.div className="absolute inset-0" style={{ y: slideOffset }}>
          {currentVideo && (
            <motion.div
              key={currentVideoIdentity}
              initial={reduceMotion ? false : { opacity: 0.7 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="absolute inset-0 flex items-center justify-center"
            >
              {/* Video iframe */}
              <div className="relative flex h-full w-full items-center justify-center bg-transparent">
                <div className={videoFrameClassName}>
                  {currentBackdrop && (
                    <div
                      className={cn(
                        "absolute inset-0 bg-cover bg-center opacity-70 blur-sm scale-105 transition-opacity duration-500",
                        videoReady && "opacity-0",
                      )}
                      style={{ backgroundImage: `url(${currentBackdrop})` }}
                      aria-hidden="true"
                    />
                  )}
                  {!currentBackdrop && (
                    <div
                      className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(233,79,55,0.22),transparent_38%),linear-gradient(180deg,#111_0%,#020202_65%,#000_100%)]"
                      aria-hidden="true"
                    />
                  )}
                  {!videoReady && !playerError && !autoplayBlocked && (
                    <div className="absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3">
                      <div className="h-9 w-9 rounded-full border-2 border-white/20 border-t-white/80 animate-spin" />
                      <span className="rounded-full border border-white/10 bg-black/45 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-white/55 backdrop-blur">
                        Loading video
                      </span>
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(circle_at_50%_42%,rgba(255,255,255,0.10),transparent_58%)] mix-blend-screen" />
                  {/* Equal mobile insets center playback and leave caption clearance. */}
                  <FeedVideoPlayer
                    videoKey={currentVideo.primary_video.key}
                    reloadKey={playerReloadKey}
                    muted={muted}
                    playbackAllowed={playbackAllowed}
                    onStatus={handlePlayerStatus}
                    attachPlayer={attachPlayer}
                    title={videoTitle || `video-${currentVideo.id}`}
                    coverArt={currentBackdrop}
                    className="feed-mobile-player absolute inset-x-0 inset-y-[min(12rem,35svh)] w-full bg-black brightness-[1.08] contrast-[1.08] saturate-[1.12] lg:inset-y-0"
                  />
                  {/*
                   * The feed keeps ownership of every gesture: the player host is
                   * pointer-transparent so a tap lands here (where play/pause runs
                   * inside a real user gesture) and a swipe still reaches the feed's
                   * touch handlers instead of the player's own scroll chrome.
                   */}
                  <button
                    type="button"
                    data-feed-gesture
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? "Pause video" : "Play video"}
                    className="absolute inset-0 z-[12] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
                  />
                  {autoplayBlocked && !playerError && (
                    <button
                      type="button"
                      data-feed-gesture
                      onClick={startPlaybackFromGesture}
                      aria-label={`Play ${videoTitle || "video"}`}
                      className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/40 transition hover:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
                    >
                      <span className="grid h-16 w-16 place-items-center rounded-full border border-white/20 bg-black/25 shadow-xl shadow-black/30">
                        <Play
                          className="h-7 w-7 translate-x-px text-white"
                          fill="currentColor"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="rounded-full border border-white/15 bg-black/55 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-white/85">
                        Tap to play
                      </span>
                    </button>
                  )}
                  {playerError && (
                    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 px-6 text-center backdrop-blur-sm">
                      <div className="max-w-xs">
                        <p className="text-base font-bold text-white">
                          Video could not start
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-white/55">
                          Check your connection or reload this trailer.
                        </p>
                        <div className="mt-4 flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setPlayerError(false);
                              setVideoReady(false);
                              setPlayerReloadKey((key) => key + 1);
                            }}
                            className="min-h-11 rounded-full bg-white px-4 text-sm font-bold text-black transition hover:bg-white/88"
                          >
                            Reload video
                          </button>
                          <a
                            href={`https://www.youtube.com/watch?v=${currentVideo.primary_video.key}`}
                            onClick={() => {
                              manuallyPausedRef.current = true;
                              gatesClearRef.current = false;
                              setManuallyPaused(true);
                              pauseActiveVideo();
                            }}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-11 items-center rounded-full border border-white/20 px-4 text-sm font-semibold text-white/80 transition hover:bg-white/10 hover:text-white"
                          >
                            Open YouTube
                          </a>
                        </div>
                      </div>
                    </div>
                  )}
                  {!audioUnlocked && muted && videoReady && (
                    <button
                      type="button"
                      onClick={enableAudio}
                      className="absolute left-1/2 top-24 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-black/55 px-3.5 py-2 text-[11px] font-semibold text-white/85 shadow-lg backdrop-blur-md transition hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      Tap for sound
                    </button>
                  )}
                </div>
              </div>

              {/*
               * ── PERMANENT BOTTOM TITLE BAR ──────────────────────
               * Always rendered. A short, translucent scrim keeps the
               * title readable while leaving most of the trailer clear.
               * Right side is padded to avoid the action buttons column.
               */}
              <div
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
              >
                <div
                  className={cn(
                    "relative flex items-end overflow-hidden",
                    videoFrameSizeClassName,
                  )}
                >
                  <div className="absolute inset-x-0 bottom-0 h-[38%] max-h-72 bg-gradient-to-t from-black/65 via-black/20 via-[35%] to-transparent" />

                  {/* Content */}
                  <div className="feed-video-meta relative w-full px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pr-20 pt-36 sm:px-6 sm:pb-7 sm:pr-28 sm:pt-40 lg:max-w-5xl lg:px-10 lg:pb-10 lg:pr-36">
                    <div className="mb-2 flex items-center gap-2.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#ff725e] shadow-[0_0_10px_rgba(255,114,94,0.8)]" />
                      <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-white/80">
                        {currentVideoTypeLabel}
                      </span>
                    </div>
                    <h2
                      className="mb-3 line-clamp-2 max-w-xl text-xl font-bold leading-tight tracking-normal text-white sm:text-2xl"
                      style={{
                        textShadow:
                          "0 10px 36px rgba(0,0,0,0.85), 0 2px 8px rgba(0,0,0,0.98)",
                      }}
                    >
                      {videoTitle}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white/80">
                      {/* Rating / Upcoming badge */}
                      <FeedRating item={currentVideo} />

                      <span className="ui-label">
                    {currentContentType === "tv" ? "Series" : "Movie"}
                      </span>

                      {activeCategory === "upcoming" &&
                        currentReleaseDateLabel && (
                          <span className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-white/15 bg-black/30 px-2.5 text-emerald-200 backdrop-blur-md">
                            <Calendar className="h-3.5 w-3.5" />
                            {currentReleaseDateLabel}
                          </span>
                        )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Buttons — always visible, Info included */}
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
                <div
                  className={cn(
                    "relative pointer-events-none",
                    videoFrameSizeClassName,
                  )}
                >
                  <ActionButtons
                    isPlaying={isPlaying}
                    liked={liked}
                    saved={inWatchlist}
                    muted={muted}
                    panelOpen={panelOpen}
                    togglePlayPause={togglePlayPause}
                    onLike={handleLikeToggle}
                    setSaved={handleWatchlistToggle}
                    toggleMute={toggleMute}
                    onInfo={() => setPanelOpen((p) => !p)}
                    className="pointer-events-auto absolute bottom-[max(1rem,env(safe-area-inset-bottom))] right-2.5 sm:bottom-6 sm:right-5 lg:bottom-8 lg:right-7"
                  />
                  {isLandscapeVideo && (
                    <button
                      type="button"
                      onClick={openMobileFullscreen}
                      aria-label="Open landscape video fullscreen"
                      className="pointer-events-auto absolute right-3 top-24 z-40 grid h-11 w-11 place-items-center rounded-full bg-black/35 text-white shadow-lg transition active:scale-90 sm:right-4 lg:hidden"
                    >
                      <Maximize2 className="h-5 w-5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </motion.div>

        {/* ── LOADING INDICATOR ───────────────────────────────────── */}
        <AnimatePresence>
          {loading && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute bottom-28 left-1/2 z-30 -translate-x-1/2 sm:bottom-24"
            >
              <div className="flex items-center gap-2.5 px-4 py-2.5 bg-black/60 backdrop-blur-xl rounded-full border border-white/15 shadow-xl">
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span className="text-white/80 text-xs font-semibold tracking-wide">
                  {loadingMode === "refresh"
                    ? "Refreshing"
                    : videos.length === 0
                      ? "Loading"
                      : "Loading more"}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── EMPTY STATE ─────────────────────────────────────────── */}
        <AnimatePresence>
          {feedError && !loading && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute bottom-28 left-1/2 z-40 w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-red-400/25 bg-black/70 p-4 text-center shadow-2xl shadow-black/40 backdrop-blur-xl"
            >
              <p className="mb-3 text-sm font-semibold text-white/80">
                {feedError}
              </p>
              <button
                onClick={() =>
                  videos.length === 0
                    ? resetFeed("refresh")
                    : fetchMoreVideos(false)
                }
                className="rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-bold text-white transition hover:bg-white/15"
              >
                Try again
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {!loading && !feedError && videos.length === 0 && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Video details"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="absolute inset-0 flex items-center justify-center px-6"
          >
            <div className="rounded-2xl border border-white/10 bg-black/45 p-8 text-center shadow-2xl shadow-black/40 backdrop-blur-xl">
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: "spring", stiffness: 280, damping: 22 }}
                className="w-20 h-20 rounded-2xl bg-gradient-to-br from-red-500 to-orange-500 flex items-center justify-center mx-auto mb-5 shadow-lg shadow-red-600/40"
              >
                <Sparkles className="w-9 h-9 text-white" />
              </motion.div>
              <p className="text-white text-xl font-bold mb-2">
                Nothing here yet
              </p>
              <p className="text-white/50 text-sm">
                Check back soon for new content.
              </p>
            </div>
          </motion.div>
        )}

        {currentVideo && (videos.length > 1 || hasMore) && !panelOpen && (
          <div className="absolute left-3 top-24 z-40 flex flex-col gap-1 sm:left-5" role="group" aria-label="Browse feed">
            <button
              type="button"
              aria-label="Previous video"
              disabled={currentIndex === 0}
              onClick={() => stepFeed(-1)}
              className={feedStepClass}
            >
              <ChevronUp className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next video"
              disabled={currentIndex === videos.length - 1 && (!hasMore || loading)}
              onClick={() => stepFeed(1)}
              className={feedStepClass}
            >
              <ChevronDown className="size-5" aria-hidden="true" />
            </button>
          </div>
        )}

      </div>

      {/* ── DETAIL PANEL ────────────────────────────────────────── */}
      <AnimatePresence>
        {isMobileFullscreen && currentVideo && isLandscapeVideo && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Fullscreen video"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black lg:hidden"
          >
            <FullscreenFeedPlayer
              key={fullscreenSession}
              videoKey={currentVideo.primary_video.key}
              title={`${videoTitle} fullscreen`}
              coverArt={currentBackdrop}
            />
            <button
              type="button"
              onClick={closeMobileFullscreen}
              aria-label="Exit fullscreen video"
              className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 grid h-11 w-11 place-items-center rounded-full bg-black/65 text-white shadow-xl backdrop-blur-md transition active:scale-90"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {panelOpen && currentVideo && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] overscroll-none"
            onWheel={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="absolute inset-0 cursor-default bg-black/72 backdrop-blur-md"
              onClick={() => setPanelOpen(false)}
              aria-label="Dismiss details"
            />
            <motion.div
              initial={{ x: 28, opacity: 0, scale: 0.98 }}
              animate={{ x: 0, opacity: 1, scale: 1 }}
              exit={{ x: 28, opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
              className="absolute inset-x-0 bottom-0 top-[max(10svh,env(safe-area-inset-top))] flex overflow-hidden rounded-t-[30px]
                         border border-white/12 bg-[#0b0c0f]/94 shadow-[0_-24px_80px_rgba(0,0,0,0.55)]
                         backdrop-blur-2xl sm:inset-x-3 sm:bottom-3 sm:top-[max(5rem,env(safe-area-inset-top))] sm:rounded-3xl
                         md:inset-y-6 md:left-auto md:right-6 md:w-[29rem] md:rounded-[28px] md:shadow-[0_24px_90px_rgba(0,0,0,0.62)]"
            >
              <div className="absolute left-1/2 top-2.5 z-20 h-1 w-10 -translate-x-1/2 rounded-full bg-white/25 md:hidden" />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/[0.035] via-transparent to-black/35" />

              <div
                className="relative flex min-h-0 flex-1 touch-pan-y flex-col overflow-y-auto overscroll-contain mobile-native-scroll"
              >
              <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.08] bg-[#0b0c0f]/72 px-4 pb-3 pt-5 backdrop-blur-2xl sm:px-5 sm:pt-3">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-[#ff6f5c] shadow-[0_0_14px_rgba(255,111,92,0.75)]" />
                  <h3 className="text-xs font-black uppercase tracking-[0.2em] text-white/70">
                    Details
                  </h3>
                </div>
                <motion.button
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.93 }}
                  onClick={() => setPanelOpen(false)}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-black/35 text-white/70 transition-all hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff725e]/80"
                  aria-label="Close details"
                >
                  <X className="h-5 w-5" />
                </motion.button>
              </div>

              <div className="relative h-44 shrink-0 overflow-hidden border-b border-white/[0.08] sm:h-56 md:h-60">
                {currentBackdrop && !modalBackdropError ? (
                  <Image
                    src={currentBackdrop}
                    alt=""
                    fill
                    unoptimized
                    sizes="(max-width: 767px) 100vw, 464px"
                    className="object-cover object-center"
                    onError={() => setModalBackdropError(true)}
                  />
                ) : currentPoster ? (
                  <Image
                    src={currentPoster}
                    alt=""
                    fill
                    unoptimized
                    sizes="(max-width: 767px) 100vw, 464px"
                    className="scale-110 object-cover object-center blur-md"
                  />
                ) : (
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(233,79,55,0.28),transparent_42%),linear-gradient(135deg,#18191e,#08090b)]" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0b0c0f] via-[#0b0c0f]/20 to-black/10" />
                <div className="absolute inset-x-0 bottom-0 px-4 pb-5 sm:px-5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#ff8a76]">
                    {currentVideoTypeLabel}
                  </p>
                  <h2 className="mt-1 line-clamp-2 max-w-md text-2xl font-bold leading-tight text-white drop-shadow-lg sm:text-3xl">
                    {currentVideo.title || currentVideo.name}
                  </h2>
                </div>
              </div>

              <div className="px-4 py-4 sm:px-5">
                <div className="flex gap-4">
                  <div
                    className="h-24 w-16 shrink-0 rounded-xl border border-white/12 bg-white/[0.06] bg-cover bg-center shadow-xl shadow-black/40"
                    style={
                      currentPoster
                        ? { backgroundImage: `url(${currentPoster})` }
                        : undefined
                    }
                    aria-hidden="true"
                  />
                  <div className="flex min-w-0 flex-1 flex-col justify-center gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {currentYear && Number.isFinite(currentYear) && (
                        <span className="inline-flex items-center gap-1 ui-label">
                          <Calendar className="h-3 w-3" />
                          {currentYear}
                        </span>
                      )}
                      {currentVideo.genres?.slice(0, 2).map((genre) => (
                        <span
                          key={genre}
                          className="rounded-full border border-white/12 bg-white/[0.08] px-2.5 py-1 text-xs font-bold text-white/70"
                        >
                          {genre}
                        </span>
                      ))}
                    </div>
                <div className="flex flex-wrap items-center gap-2">
                  <FeedRating item={currentVideo} />
                  <span className="ui-label">
                    {currentContentType === "tv" ? "Series" : "Movie"}
                  </span>
                  {currentVideoTypeLabel && (
                    <span className="rounded-full border border-red-400/25 bg-red-500/15 px-2.5 py-1 text-xs font-bold uppercase text-red-300">
                      {currentVideoTypeLabel}
                    </span>
                  )}
                </div>
                  </div>
                </div>
              </div>

              <div className="mx-4 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 shadow-lg shadow-black/15 sm:mx-5">
                <h4 className="mb-3 flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-white/40">
                  <span className="inline-block h-3.5 w-0.5 rounded-full bg-gradient-to-b from-red-500 to-orange-500" />
                  Overview
                </h4>
                <p
                  className={`text-sm leading-6 text-white/[0.74] transition-all duration-300 ${expanded ? "" : "line-clamp-5"}`}
                >
                  {currentVideo.overview || "No overview available yet."}
                </p>
                {currentVideo.overview?.length > 190 && (
                  <button
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={expanded}
                    className="mt-2 min-h-11 text-sm font-semibold text-red-300 transition-colors hover:text-red-200"
                  >
                    {expanded ? "Show less" : "Read more"}
                  </button>
                )}
              </div>

              {(currentVideo.release_date || currentVideo.first_air_date || currentVideo.original_language) && <div className="mx-4 mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 sm:mx-5">
                <h4 className="mb-3 flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-white/40">
                  <span className="inline-block h-3.5 w-0.5 rounded-full bg-gradient-to-b from-red-500 to-orange-500" />
                  Info
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  {(currentVideo.release_date ||
                    currentVideo.first_air_date) && (
                    <div className="rounded-xl border border-white/[0.08] bg-black/[0.24] p-3.5">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-white/40">
                        Release date
                      </div>
                      <div className="text-sm font-bold text-white">
                        {new Date(
                          currentVideo.release_date ??
                            currentVideo.first_air_date!,
                        ).toLocaleDateString()}
                      </div>
                    </div>
                  )}
                  {currentVideo.original_language && (
                    <div className="rounded-xl border border-white/[0.08] bg-black/[0.24] p-3.5">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-white/40">
                        Language
                      </div>
                      <div className="text-sm font-bold uppercase text-white">
                        {currentVideo.original_language}
                      </div>
                    </div>
                  )}
                </div>
              </div>}

              <div className="sticky bottom-0 mt-auto border-t border-white/[0.08] bg-[#0b0c0f]/88 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur-2xl sm:px-5 sm:pb-4">
                {href ? (
                  <Link href={href} prefetch shallow={false}>
                    <motion.span
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.97 }}
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl
                                 bg-[#e94f37] px-4 py-3 text-sm font-bold text-white
                                 shadow-[0_12px_30px_rgba(233,79,55,0.22)]
                                 transition hover:bg-[#f05b43]"
                    >
                      <ExternalLink className="h-4 w-4" />
                      View Full Details
                    </motion.span>
                  </Link>
                ) : (
                  <div className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white/5 px-4 py-3 text-sm font-semibold text-white/30">
                    <ExternalLink className="h-4 w-4" />
                    View Full Details
                  </div>
                )}
              </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function FullscreenFeedPlayer({ videoKey, title, coverArt }: {
  videoKey: string;
  title: string;
  coverArt: string | null;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [covered, setCovered] = useState(true);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    // The embed can autoplay immediately while the API attaches for playback events.
    setCovered(true);
    const frame = document.createElement("iframe");
    const origin = encodeURIComponent(window.location.origin);
    frame.src = `https://www.youtube.com/embed/${encodeURIComponent(videoKey)}?autoplay=1&controls=1&fs=0&iv_load_policy=3&modestbranding=1&rel=0&playsinline=1&mute=1&vq=hd1080&enablejsapi=1&origin=${origin}`;
    frame.title = title;
    frame.className = "block size-full";
    frame.allow = "autoplay; encrypted-media; picture-in-picture";
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.inert = true;
    host.appendChild(frame);

    let disposed = false;
    let revealed = false;
    let playing = false;
    let player: YouTubePlayer | undefined;
    const reveal = () => {
      if (disposed || revealed) return;
      revealed = true;
      window.clearTimeout(timer);
      frame.inert = false;
      setCovered(false);
    };
    let timer = window.setTimeout(reveal, FEED_FULLSCREEN_START_TIMEOUT_MS);
    const updatePlayback = (state: number) => {
      const nextPlaying = state === YT_PLAYER_STATE.PLAYING;
      if (disposed || revealed || nextPlaying === playing) return;
      playing = nextPlaying;
      window.clearTimeout(timer);
      timer = window.setTimeout(reveal, playing ? FEED_FULLSCREEN_COVER_MS : FEED_FULLSCREEN_START_TIMEOUT_MS);
    };

    void loadYouTubeApi().then((YT) => {
      if (disposed || revealed) return;
      player = new YT.Player(frame, {
        events: {
          onReady: ({ target }) => updatePlayback(target.getPlayerState()),
          onStateChange: ({ data }) => updatePlayback(data),
          onAutoplayBlocked: reveal,
          onError: reveal,
        },
      });
    }).catch(reveal);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      player?.destroy();
      frame.remove();
    };
  }, [videoKey, title]);

  return (
    <div className="relative aspect-video max-h-[100svh] w-full bg-black">
      <div ref={hostRef} className="absolute inset-0" />
      <div
        aria-hidden="true"
        data-feed-fullscreen-cover
        className={cn(
          "pointer-events-none absolute inset-0 z-10 bg-black bg-cover bg-center motion-safe:transition-opacity motion-safe:duration-200",
          !covered && "opacity-0",
        )}
        style={{ backgroundImage: `url(${coverArt ?? "/placeholder-backdrop.svg"})` }}
      />
    </div>
  );
}

/**
 * One slide, one `YT.Player`.
 *
 * The player lives in its own component so that its lifecycle is tied to the
 * exact DOM node it renders into. Each feed step immediately tears down the
 * old player and mounts the next one as the slide settles.
 *
 * The instance is published upward through `attachPlayer` because the page still
 * drives play/pause from its own gestures, and playback is reported through
 * `onStatus` so the UI only claims a video is ready once the player says so.
 */
function FeedVideoPlayer({
  videoKey,
  reloadKey,
  muted,
  playbackAllowed,
  onStatus,
  attachPlayer,
  title,
  coverArt,
  className,
}: {
  videoKey: string;
  reloadKey: number;
  muted: boolean;
  playbackAllowed: boolean;
  onStatus: (status: FeedPlayerStatus) => void;
  attachPlayer: (player: YouTubePlayer | null) => void;
  title: string;
  coverArt?: string | null;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const allowedRef = useRef(playbackAllowed);
  const [startupRevealed, setStartupRevealed] = useState(false);

  useEffect(() => {
    allowedRef.current = playbackAllowed;
  }, [playbackAllowed]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      if (muted) {
        player.mute();
      }
    } catch {
      /* the player is mid-teardown */
    }
  }, [muted]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let retriedMuted = false;
    let revealed = false;
    setStartupRevealed(false);
    const reveal = createTrailerReveal(
      (visible) => {
        if (visible) {
          revealed = true;
          setStartupRevealed(true);
        }
      },
      () => allowedRef.current && playerRef.current?.getPlayerState() === YT_PLAYER_STATE.PLAYING,
      FEED_STARTUP_COVER_MS,
    );
    let playbackTimer: number | undefined;
    const checkPlayback = (player: YouTubePlayer) => {
      window.clearTimeout(playbackTimer);
      playbackTimer = window.setTimeout(() => {
        if (cancelled || !allowedRef.current) return;
        const state = player.getPlayerState();
        if (state !== YT_PLAYER_STATE.PLAYING && state !== YT_PLAYER_STATE.BUFFERING) {
          onStatus("blocked");
        }
      }, 4000);
    };

    const mount = async () => {
      let player: YouTubePlayer | null = null;
      try {
        player = await createYouTubePlayer(host, {
          videoId: videoKey,
          width: "100%",
          height: "100%",
          playerVars: {
            autoplay: 0,
            // Keep the iframe muted through onReady; audio is gesture-only.
            mute: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            loop: 1,
            playlist: videoKey,
            rel: 0,
            modestbranding: 1,
            iv_load_policy: 3,
            cc_load_policy: 0,
            autohide: 1,
            playsinline: 1,
            origin: window.location.origin,
            vq: "hd1080",
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              const ready = event.target;
              try {
                ready.mute();
                onStatus("muted");
                if (allowedRef.current) ready.playVideo();
                else ready.pauseVideo();
              } catch {
                /* the player is mid-teardown */
              }
              // onReady is not "playing". Give the browser's answer a beat, then
              // trust the measured state over the request that was made.
              checkPlayback(ready);
            },
            onStateChange: (event) => {
              if (cancelled) return;
              // Once the clip is visible, keep the current frame on pause or loop.
              if (!revealed) reveal.update(event.data === YT_PLAYER_STATE.PLAYING);
              if (event.data === YT_PLAYER_STATE.PLAYING) {
                onStatus("playing");
              } else if (event.data === YT_PLAYER_STATE.PAUSED) {
                onStatus("paused");
              }
              // ENDED is deliberately ignored: loop=1 restarts the trailer, and
              // honouring that boundary would flicker the play/pause state.
            },
            onError: () => {
              if (cancelled) return;
              reveal.update(false);
              onStatus("error");
            },
            onAutoplayBlocked: () => {
              if (cancelled || !allowedRef.current) return;
              if (!revealed) reveal.update(false);
              const active = playerRef.current;
              // Recover an audible/transient rejection once with a muted play
              // request. A second rejection needs the visible gesture control.
              if (active && !retriedMuted) {
                retriedMuted = true;
                try {
                  active.mute();
                  onStatus("muted");
                  active.playVideo();
                  checkPlayback(active);
                  return;
                } catch {
                  /* fall through to the gesture control */
                }
              }
              onStatus("blocked");
            },
          },
        });
      } catch {
        if (!cancelled) onStatus("error");
        return;
      }

      if (!player) return;
      if (cancelled) {
        try {
          player.destroy();
        } catch {
          /* already torn down */
        }
        return;
      }

      playerRef.current = player;
      attachPlayer(player);

      // The API builds its own iframe, so permissions and the accessible name
      // have to be applied to the node it created, not to a node we render.
      const frame = player.getIframe();
      if (frame) {
        frame.setAttribute("title", title);
        frame.setAttribute(
          "allow",
          "autoplay; encrypted-media; picture-in-picture",
        );
        frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      }
    };

    void mount();

    return () => {
      cancelled = true;
      reveal.dispose();
      window.clearTimeout(playbackTimer);
      const live = playerRef.current;
      playerRef.current = null;
      if (live) {
        attachPlayer(null);
        try {
          live.destroy();
        } catch {
          /* already torn down */
        }
      }
      host.replaceChildren();
    };
  }, [videoKey, reloadKey, title, attachPlayer, onStatus]);

  return (
    <div className={cn(className, "pointer-events-none select-none")}>
      <div ref={hostRef} className="absolute inset-0" />
      <div
        aria-hidden="true"
        data-feed-startup-cover
        className={cn(
          "absolute inset-0 z-10 bg-black bg-cover bg-center motion-safe:transition-opacity motion-safe:duration-200",
          startupRevealed && "opacity-0",
        )}
        style={coverArt ? { backgroundImage: `url(${coverArt})` } : undefined}
      />
    </div>
  );
}
