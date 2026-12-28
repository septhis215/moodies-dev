"use client";

import { LoadingRegion, SkeletonGrid } from "@/components/loading/PageSkeleton";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, ArrowLeft, ArrowRight, RotateCcw, X } from "lucide-react";
import { TmdbImage as Image } from "@/components/ui/TmdbImage";
import { BadgeMascot } from "@/components/ui/BadgeMascot";
import type { BadgeMascotName } from "@/lib/badge-mascots";
import { RatingBadge } from "@/components/ui/rating-badge";
import { PosterActions } from "@/components/ui/PosterActions";
import { tmdbImage } from "@/lib/tmdb";
import { apiRequest } from "@/lib/errors/api-client";
import { handleAppError } from "@/lib/errors/handle-app-error";
import { useAuth } from "@/app/context/AuthProvider";
import { achievementRequest, browserTimezone, ACHIEVEMENTS_CHANGED } from "@/lib/achievements";
import styles from "./quiz.module.css";
import {
  QUIZ_SIGNALS,
  createQuizSessionQuestions,
  getMoodMascotSrc,
  getQuizSessionQuestions,
} from "./quiz-signals";

type Stage = "welcome" | "quiz" | "loading" | "results" | "error";
type MovieItem = {
  id: number;
  title?: string;
  name?: string;
  poster_path?: string;
  backdrop_path?: string;
  vote_average: number;
  overview?: string;
  release_date?: string;
  status?: string | null;
  first_air_date?: string;
  media_type?: string;
  matchScore?: number;
  matchReasons?: string[];
};
type ResponseData = {
  results: MovieItem[];
  completionReceipt?: string;
  partialResults?: boolean;
  analysis?: { rankingVersion?: string };
};
const STORAGE_KEY = "moodies:quiz:signal-reel:v2";
const emptyAnswers = (length: number) =>
  Array.from({ length }, () => null as number | null);
const titleOf = (item: MovieItem) => item.title || item.name || "Untitled";
const detailUrl = (item: MovieItem) =>
  `/${item.media_type === "tv" ? "tv" : "movies"}/${item.id}`;
const posterOf = (item: MovieItem) =>
  item.poster_path
    ? tmdbImage(item.poster_path, "w500")
    : "/placeholder-poster.svg";
const reasonOf = (item: MovieItem) =>
  item.matchReasons?.[0] ||
  "A genre-led suggestion from the available catalogue.";
const focusClass =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--brand-coral)]";
const resultGuides: Record<string, { name: BadgeMascotName; line: string }> = {
  cozy: { name: "comfort-watcher", line: "Cozy spot saved. Your stories are ready." },
  thrilling: { name: "action-chaser", line: "Ready for a little edge-of-your-seat magic?" },
  "mind-bending": { name: "deep-diver", line: "A few stories worth getting lost in." },
  bittersweet: { name: "romance-dreamer", line: "For the stories that stay with you." },
  inspirational: { name: "super-fan", line: "Here’s to your next favourite story." },
};

export default function MovieQuizPage() {
  const { isAuthenticated, user } = useAuth();
  const attemptRef = useRef("");
  const [pendingCompletion, setPendingCompletion] = useState<{ owner: string; body: string } | null>(null);
  const [savingCompletion, setSavingCompletion] = useState(false);
  const [stage, setStage] = useState<Stage>("welcome");
  const [questions, setQuestions] = useState(QUIZ_SIGNALS);
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<(number | null)[]>(() =>
    emptyAnswers(QUIZ_SIGNALS.length),
  );
  const [ready, setReady] = useState(false);
  const [resumed, setResumed] = useState(false);
  const [result, setResult] = useState<ResponseData | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [selectedMovie, setSelectedMovie] = useState<MovieItem | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const accountRef = useRef(user?.id);

  useEffect(() => {
    if (accountRef.current !== user?.id) {
      requestRef.current?.abort();
      requestRef.current = null;
      setPendingCompletion(null);
    }
    accountRef.current = user?.id;
  }, [user?.id]);

  useEffect(() => {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(STORAGE_KEY) || "null",
      ) as {
        answers?: unknown;
        current?: unknown;
        questionIds?: unknown;
        attemptId?: unknown;
      } | null;
      const savedQuestions =
        saved &&
        Array.isArray(saved.questionIds) &&
        saved.questionIds.every((id) => typeof id === "string")
          ? getQuizSessionQuestions(saved.questionIds)
          : null;
      if (
        saved &&
        savedQuestions &&
        Array.isArray(saved.answers) &&
        saved.answers.length === savedQuestions.length &&
        saved.answers.every(
          (value, i) =>
            value === null ||
            (Number.isInteger(value) &&
              Number(value) >= 0 &&
              Number(value) < savedQuestions[i].options.length),
        ) &&
        Number.isInteger(saved.current) &&
        Number(saved.current) >= 0 &&
        Number(saved.current) < savedQuestions.length
      ) {
        setQuestions(savedQuestions);
        setAnswers(saved.answers as (number | null)[]);
        setCurrent(Number(saved.current));
        setResumed(true);
        if (typeof saved.attemptId === "string" && /^[0-9a-f-]{36}$/i.test(saved.attemptId)) attemptRef.current = saved.attemptId;
        setStage("quiz");
      }
    } catch {
      /* Storage is optional; private browsing must still work. */
    }
    if (!attemptRef.current) attemptRef.current = crypto.randomUUID();
    setReady(true);
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || stage === "welcome") return;
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          answers,
          current,
          questionIds: questions.map((question) => question.id),
          attemptId: attemptRef.current,
        }),
      );
    } catch {
      /* Optional persistence. */
    }
  }, [answers, current, questions, ready, stage]);

  useEffect(() => {
    if (stage !== "welcome") headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [stage, current]);

  useEffect(() => {
    if (!selectedMovie || !dialogRef.current) return;
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    closeRef.current?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, [selectedMovie]);

  const allAnswered = answers.every((answer) => answer !== null);
  const choice = (index: number) =>
    answers[index] === null ? null : questions[index].options[answers[index]!];
  const choiceByCategory = (category: string) => {
    const index = questions.findIndex(
      (question) => question.category === category,
    );
    return index < 0 ? null : choice(index);
  };
  const resultGuide = resultGuides[choiceByCategory("feeling")?.mood ?? ""] ?? {
    name: "taste-maker" as const,
    line: "Your taste. Your very own story shortlist.",
  };
  const start = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    const randomizedQuestions = createQuizSessionQuestions();
    attemptRef.current = crypto.randomUUID();
    setQuestions(randomizedQuestions);
    setAnswers(emptyAnswers(randomizedQuestions.length));
    setCurrent(0);
    setResult(null);
    setPendingCompletion(null);
    setResumed(false);
    setStage("quiz");
  };
  const exit = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* Optional persistence. */
    }
    setStage("welcome");
    setPendingCompletion(null);
    setAnswers(emptyAnswers(questions.length));
    setCurrent(0);
    setResumed(false);
  };
  const submit = async () => {
    if (!allAnswered) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    setStage("loading");
    setPendingCompletion(null);
    try {
      const base =
        process.env.NEXT_PUBLIC_API_URL || "https://dev.api.moodies.tech/api";
      const completedAnswers = questions.map((signal, i) => ({ ...choice(i), category: signal.category }));
      const data = await apiRequest<ResponseData>(
        `${base}/quiz/recommendations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            answers: completedAnswers,
            attemptId: attemptRef.current,
            version: "signal-reel-v2",
          }),
        },
      );
      if (
        !Array.isArray(data.results) ||
        data.results.some((item) => !item || typeof item.id !== "number")
      )
        throw new Error("Invalid recommendations");
      if (requestRef.current !== controller) return;
      const unique = new Map(
        data.results
          .filter(
            (item) => item.media_type === "movie" || item.media_type === "tv",
          )
          .map((item) => [`${item.media_type}-${item.id}`, item]),
      );
      setResult({ ...data, results: [...unique.values()].slice(0, 12) });
      setStage("results");
      if (isAuthenticated && user?.id && data.completionReceipt) {
        const body = JSON.stringify({ answers: completedAnswers, attemptId: attemptRef.current, version: "signal-reel-v2", receipt: data.completionReceipt, timezone: browserTimezone() });
        try {
          await achievementRequest("/quiz-completions", { method: "POST", signal: controller.signal, body });
          window.dispatchEvent(new Event(ACHIEVEMENTS_CHANGED));
        } catch {
          if (requestRef.current === controller) setPendingCompletion({ owner: user.id, body });
        }
      }
    } catch (error) {
      if (requestRef.current === controller) {
        const normalized = handleAppError(error, {
          showToast: false,
          log: false,
        });
        setErrorMessage(
          controller.signal.aborted
            ? "The request took too long. Please retry."
            : normalized.userMessage,
        );
        setStage("error");
      }
    } finally {
      clearTimeout(timeout);
    }
  };
  const retryCompletion = async () => {
    if (!pendingCompletion || pendingCompletion.owner !== user?.id || savingCompletion) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setSavingCompletion(true);
    try {
      await achievementRequest("/quiz-completions", { method: "POST", body: pendingCompletion.body, signal: controller.signal });
      if (!controller.signal.aborted) { setPendingCompletion(null); window.dispatchEvent(new Event(ACHIEVEMENTS_CHANGED)); }
    } catch { /* Keep the completed attempt available for an explicit retry. */ }
    finally { setSavingCompletion(false); }
  };
  const question = questions[current];
  const questionCount = questions.length;
  const topPick = result?.results[0];
  const remainingPicks = result?.results.slice(1) ?? [];
  const ranked = result?.analysis?.rankingVersion === "genre-proxy-v1";

  const renderMatchRecipe = (headingId: string) => (
    <div className="overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-1)]">
      <div className="border-b border-[var(--surface-border)] bg-[radial-gradient(circle_at_100%_0%,rgba(240,100,75,0.16),transparent_13rem)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="ui-kicker">Your match recipe</p>
            <h2
              id={headingId}
              className="mt-2 text-2xl font-bold leading-tight text-[var(--ink)]"
            >
              How we matched this
            </h2>
          </div>
          <span className="rounded-full border border-[var(--brand-coral)]/35 bg-[var(--brand-coral)]/10 px-2.5 py-1 text-xs font-bold text-[var(--brand-coral-strong)]">
            {questions.length} signals
          </span>
        </div>
        <p className="mt-3 text-sm leading-6 text-[var(--ink-muted)]">
          {ranked
            ? "Your story and mood choices shape the strongest matches. Pace, format and time help refine the shortlist."
            : "Your answers guide a broader genre-led shortlist from the available catalogue."}
        </p>
      </div>

      <div className="p-3 sm:p-4">
        <div className="mb-3 flex items-center justify-between gap-3 px-1">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--ink-muted)]">
            Your answers
          </p>
          <span className="text-xs text-[var(--ink-muted)]">
            Select one to edit
          </span>
        </div>
        <ul className="grid min-w-0 grid-cols-1 gap-2">
          {questions.map((signal, i) => (
            <li key={signal.id} className="min-w-0">
              <button
                onClick={() => {
                  setCurrent(i);
                  setStage("quiz");
                }}
                aria-label={`Edit ${signal.label}: ${choice(i)?.text ?? "No answer"}`}
                className={`group flex min-h-12 min-w-0 w-full items-center gap-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-2)]/55 px-3 py-2.5 text-left transition-colors hover:border-[var(--brand-coral)] hover:bg-[var(--surface-2)] ${focusClass}`}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--surface-0)] text-xs font-bold text-[var(--brand-coral-strong)] ring-1 ring-[var(--surface-border)]">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-[var(--ink-muted)]">
                    {signal.label}
                  </span>
                  <span className="mt-0.5 block truncate text-sm font-semibold text-[var(--ink)]">
                    {choice(i)?.text}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs font-bold text-[var(--brand-coral-strong)]">
                  Edit
                  <ArrowRight
                    className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="border-t border-[var(--surface-border)] px-5 py-4">
        <p className="text-xs leading-5 text-[var(--ink-muted)]">
          Ratings only break ties in fit. Results come from a limited TMDB
          candidate pool, so a score is not a promise that you will like a
          title.
        </p>
      </div>
    </div>
  );

  return (
    <div className={`${stage === "quiz" ? styles.questionPage : "min-h-screen"} bg-[var(--surface-0)] text-[var(--ink)]`}>
      <div className={`ui-shell py-6 sm:py-10 lg:pt-24 ${stage === "quiz" ? styles.questionShell : ""}`}>
        {stage === "welcome" && (
          <section
            aria-labelledby="quiz-welcome"
            className="mx-auto grid max-w-6xl items-center gap-6 overflow-hidden rounded-2xl bg-[var(--surface-1)] px-6 py-8 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] sm:px-12 sm:py-14 lg:px-16 lg:py-20"
          >
            <div>
              <p className="ui-kicker">
                Personality quiz
              </p>
              <h1
                id="quiz-welcome"
                className="mt-3 text-balance text-[2.1rem] font-bold leading-[0.98] min-[390px]:text-[2.45rem] sm:text-[clamp(2.45rem,4.6vw,4rem)]"
              >
                Find your next watch.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-[var(--ink-muted)]">
                Answer five questions to get a shortlist of movies and series for your mood.
              </p>
              <button
                onClick={start}
                disabled={!ready}
                className={`ui-primary-action mt-6 min-h-11 ${focusClass}`}
              >
                Start quiz <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <Link
                href="/moods"
                className={`mt-4 flex min-h-11 w-fit items-center text-sm font-semibold text-[var(--ink-muted)] ${focusClass}`}
              >
                <span className="ui-text-reveal">Browse moods</span>
              </Link>
            </div>
            <BadgeMascot
              name="quiz-starter"
              alt="Your curious quiz guide"
              reaction="No wrong answers. Just your kind of stories."
              sizes="(max-width: 639px) 160px, 360px"
              priority
              className="mx-auto w-40 object-contain sm:w-full sm:max-w-[360px]"
            />
          </section>
        )}

        {stage === "quiz" && (
          <section
            aria-labelledby="quiz-question"
            className={`${styles.question} relative mx-auto max-w-4xl sm:rounded-2xl sm:bg-[var(--surface-1)] sm:px-8 sm:py-6 lg:px-12`}
          >
            <div className="flex items-center justify-between gap-4 sm:mb-5">
              <p className="ui-kicker hidden sm:block">Personality quiz</p>
              <button
                onClick={exit}
                aria-label="Exit quiz"
                className={`absolute right-0 top-0 flex min-h-11 min-w-11 items-center justify-center text-sm text-[var(--ink-muted)] hover:text-[var(--ink)] sm:static sm:px-2 ${focusClass}`}
              >
                <X className="h-5 w-5 sm:hidden" aria-hidden="true" />
                <span className="hidden sm:inline">Exit quiz</span>
              </button>
            </div>
            <ol
              className="grid grid-cols-5 gap-1 pr-13 sm:gap-3 sm:pr-0"
              aria-label={`${answers.filter((a) => a !== null).length} of ${questionCount} signals answered`}
            >
              {questions.map((signal, i) => (
                <li key={signal.id}>
                  <button
                    onClick={() => setCurrent(i)}
                    disabled={answers[i] === null && i !== current}
                    aria-current={i === current ? "step" : undefined}
                    aria-label={`${signal.label}: ${choice(i)?.text ?? "not answered"}`}
                    className={`flex min-h-11 w-full min-w-0 flex-col items-center justify-center rounded-sm border-b-2 px-1 py-1.5 text-left sm:min-h-16 sm:items-stretch sm:justify-between sm:px-3 sm:py-2 ${focusClass} ${i === current ? "border-[var(--brand-coral)] text-[var(--brand-coral-strong)]" : "border-[var(--surface-border)]"}`}
                  >
                    <span className="flex items-center justify-between gap-1 text-xs text-[var(--ink-muted)]">
                      <span className={answers[i] !== null ? "hidden sm:inline" : ""}>{i + 1}</span>
                      {answers[i] !== null && (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </span>
                    <span className="hidden truncate text-xs font-semibold sm:block">
                      {signal.label}
                    </span>
                    <span className="hidden w-full truncate text-xs text-[var(--ink-muted)] sm:block">
                      {choice(i)?.label ?? (i === current ? "Now" : "—")}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            {resumed && (
              <p className="sr-only sm:not-sr-only sm:mt-3 sm:text-xs sm:text-[var(--ink-muted)]">
                Your saved answers are here. Continue or change any completed
                signal.
              </p>
            )}
            <p className="sr-only sm:not-sr-only sm:mt-6 sm:text-sm sm:text-[var(--ink-muted)]">
              Question {current + 1} of {questionCount} · Choose one
            </p>
            <h1
              ref={headingRef}
              tabIndex={-1}
              id="quiz-question"
              className="mt-3 text-2xl font-bold leading-tight outline-none sm:mt-2 sm:text-4xl"
            >
              {question.question}
            </h1>
            <p className="mt-1 text-xs leading-5 text-[var(--ink-muted)] sm:mt-2 sm:text-sm sm:leading-6">
              {question.hint}
            </p>
            <div
              className={`mt-3 grid gap-2 sm:mt-5 sm:grid-cols-2 sm:gap-3 ${question.options.length > 4 ? "grid-cols-2" : ""}`}
              role="group"
              aria-label="Answer choices"
            >
              {question.options.map((option, i) => (
                <button
                  key={`${question.category}-${i}`}
                  aria-pressed={answers[current] === i}
                  onClick={() =>
                    setAnswers((old) =>
                      old.map((answer, index) =>
                        index === current ? i : answer,
                      ),
                    )
                  }
                  className={`flex min-h-12 items-center gap-2 group rounded-lg border px-3 py-2 text-left text-sm leading-5 motion-safe:transition-colors sm:min-h-16 sm:gap-3 sm:px-4 sm:py-3 sm:text-base ${focusClass} ${answers[current] === i ? "border-[var(--brand-coral)] bg-[var(--surface-2)]" : "border-transparent bg-[var(--surface-2)]"}`}
                >
                  {option.mood && (
                    <Image
                      src={getMoodMascotSrc(option.mood)}
                      alt=""
                      width={40}
                      height={40}
                      className="h-7 w-7 shrink-0 object-contain sm:h-10 sm:w-10"
                    />
                  )}
                  <span className="min-w-0 flex-1"><span className="ui-text-reveal">{option.text}</span></span>
                  <Check
                    className={`h-4 w-4 shrink-0 text-[var(--brand-coral-strong)] sm:h-5 sm:w-5 ${answers[current] === i ? "" : "invisible"}`}
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
            <div className={`${styles.actions} mt-5 flex flex-wrap items-center justify-between gap-3`}>
              <button
                disabled={current === 0}
                onClick={() => setCurrent((step) => step - 1)}
                className={`ui-secondary-action min-h-11 disabled:cursor-default disabled:opacity-40 ${focusClass}`}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
              </button>
              <button
                disabled={answers[current] === null}
                onClick={() =>
                  current === questionCount - 1 || (result && allAnswered)
                    ? void submit()
                    : setCurrent((step) => step + 1)
                }
                className={`ui-primary-action min-h-11 disabled:cursor-default disabled:opacity-40 ${focusClass}`}
              >
                {result && allAnswered
                  ? "Update matches"
                  : current === questionCount - 1
                    ? "Find my matches"
                    : "Continue"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              {!result && allAnswered && current !== questionCount - 1 && (
                <button
                  onClick={() => void submit()}
                  className={`min-h-11 text-sm font-semibold text-[var(--brand-coral-strong)] ${focusClass}`}
                >
                  Update matches
                </button>
              )}
            </div>
          </section>
        )}

        {(stage === "loading" || stage === "error") && (
          <section
            className="mx-auto max-w-xl py-8"
            aria-labelledby="quiz-status"
            aria-busy={stage === "loading"}
          >
            <Image
              src={getMoodMascotSrc(
                stage === "error" ? "sad" : choiceByCategory("feeling")?.mood,
              )}
              alt=""
              width={96}
              height={96}
            />
            <h1
              id="quiz-status"
              ref={headingRef}
              tabIndex={-1}
              className="mt-4 text-3xl font-bold outline-none sm:text-4xl"
            >
              {stage === "loading"
                ? "Finding your next watch"
                : "We couldn’t load your matches"}
            </h1>
            <p
              className="mt-3 text-sm leading-6 text-[var(--ink-muted)]"
              role={stage === "error" ? "alert" : "status"}
            >
              {stage === "loading"
                ? "Comparing your viewing signals with the available catalogue."
                : `Your answers are safe. ${errorMessage || "Please retry in a moment."}`}
            </p>
            {stage === "loading" && <LoadingRegion label="Loading your matches" className="mt-6"><SkeletonGrid count={6} /></LoadingRegion>}
            <div className="mt-5 flex flex-wrap gap-3">
              {stage === "error" && (
                <button
                  onClick={() => void submit()}
                  className={`ui-primary-action min-h-11 ${focusClass}`}
                >
                  Retry matches
                </button>
              )}
              <button
                onClick={() => {
                  requestRef.current?.abort();
                  requestRef.current = null;
                  setStage("quiz");
                }}
                className={`ui-secondary-action min-h-11 ${focusClass}`}
              >
                Back to answers
              </button>
            </div>
          </section>
        )}

        {stage === "results" && (
          <section aria-labelledby="quiz-results" className="mx-auto max-w-6xl">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-5">
                <div className="min-w-0">
                <p className="ui-kicker">Your viewing shortlist</p>
                <h1
                  id="quiz-results"
                  ref={headingRef}
                  tabIndex={-1}
                  className="mt-2 text-balance text-3xl font-bold leading-none outline-none sm:text-4xl"
                >
                  Your matches
                </h1>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--ink-muted)]">
                  {choiceByCategory("feeling")?.label} ·{" "}
                  {choiceByCategory("genre")?.label} ·{" "}
                  {choiceByCategory("format")?.label}
                </p>
                </div>
                <BadgeMascot name={resultGuide.name} alt="Your quiz results companion"
                  reaction={resultGuide.line} className="h-16 w-16 shrink-0 sm:h-28 sm:w-28"
                  sizes="(max-width: 639px) 80px, 112px" />
              </div>
              <button
                onClick={start}
                className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-sm font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] ${focusClass}`}
              >
                <RotateCcw className="size-4 sm:hidden" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Start again</span>
              </button>
            </div>
            {pendingCompletion && pendingCompletion.owner === user?.id && (
              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-1)] px-4 py-3" role="status">
                <p className="text-sm leading-6 text-[var(--ink-muted)]">Your matches are ready. Quiz progress hasn’t saved yet.</p>
                <button type="button" disabled={savingCompletion} onClick={retryCompletion} className="ui-secondary-action">{savingCompletion ? "Saving…" : "Save quiz progress"}</button>
              </div>
            )}
            {result?.partialResults && (
              <p role="status" className="mb-4 text-sm text-[var(--ink-muted)]">
                Some catalogue requests were unavailable. These are the matches
                we could load.
              </p>
            )}
            <details className="mb-5 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-1)] lg:hidden">
              <summary
                className={`cursor-pointer px-4 py-3 text-sm font-semibold text-[var(--ink)] ${focusClass}`}
              >
                Your answers · edit your mix
              </summary>
              {renderMatchRecipe("match-recipe-mobile-heading")}
            </details>
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="min-w-0">
                {topPick ? (
                  <>
                    <button
                      onClick={() => setSelectedMovie(topPick)}
                      className={`group relative isolate flex min-h-60 w-full items-end overflow-hidden rounded-xl bg-[var(--surface-2)] p-5 text-left sm:min-h-80 sm:p-8 ${focusClass}`}
                    >
                      {(topPick.backdrop_path || topPick.poster_path) && (
                        <span className={topPick.backdrop_path ? "absolute inset-0 -z-20" : "absolute inset-y-0 right-0 -z-20 aspect-[2/3] max-w-full"}>
                          <Image src={topPick.backdrop_path ? tmdbImage(topPick.backdrop_path, "backdropHero") : posterOf(topPick)} alt="" fill sizes="(min-width: 1024px) 70vw, 100vw" className="object-cover" />
                        </span>
                      )}
                      <span aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-r from-[var(--surface-0)] via-[var(--surface-0)]/90 to-[var(--surface-0)]/35" />
                      <div className="min-w-0">
                        <p className="ui-kicker">
                          {ranked && typeof topPick.matchScore === "number"
                            ? "Top match"
                            : "Start here"}
                        </p>
                        <h2
                          title={titleOf(topPick)}
                          className="ui-text-reveal mt-2 line-clamp-3 break-words text-3xl font-bold leading-none sm:text-5xl"
                        >
                          {titleOf(topPick)}
                        </h2>
                        <Metadata item={topPick} />
                        <p className="mt-3 line-clamp-3 text-sm leading-6 text-[var(--ink-muted)]">
                          {reasonOf(topPick)}
                        </p>
                        <span className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-[var(--brand-coral-strong)]">
                          View details{" "}
                          <ArrowRight
                            className="ml-2 h-4 w-4"
                            aria-hidden="true"
                          />
                        </span>
                      </div>
                    </button>
                    {remainingPicks.length > 0 && (
                      <div className="mt-6">
                        <h2 className="mb-4 text-2xl font-bold">
                          More to watch
                        </h2>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 xl:grid-cols-4">
                          {remainingPicks.map((item) => (
                            <article
                              key={`${item.media_type}-${item.id}`}
                              className="group min-w-0 text-left"
                            >
                              <div className="relative aspect-[2/3] overflow-hidden rounded-md border border-[var(--surface-border)] bg-[var(--surface-2)] transition-colors motion-reduce:transition-none">
                                <button type="button" onClick={() => setSelectedMovie(item)} className={`absolute inset-0 ${focusClass}`} aria-label={`View ${titleOf(item)}`}>
                                <Image
                                  src={posterOf(item)}
                                  alt=""
                                  fill
                                  sizes="(max-width: 639px) 44vw, (max-width: 1023px) 28vw, 200px"
                                  className="object-cover"
                                />
                                </button>
                              </div>
                              <div className="ui-poster-caption">
                              <h3 className="ui-poster-title" title={titleOf(item)}>
                                <button type="button" onClick={() => setSelectedMovie(item)} className={`block w-full truncate text-left ${focusClass}`}>{titleOf(item)}</button>
                              </h3>
                              {(item.release_date || item.first_air_date) && <p className="ui-poster-meta">
                                {(
                                  item.release_date ||
                                  item.first_air_date ||
                                  ""
                                ).slice(0, 4)}
                              </p>}
                              </div>
                              <PosterActions id={item.id} type={item.media_type === "tv" ? "tv" : "movie"} title={titleOf(item)} rating={item.vote_average} releaseDate={item.media_type === "tv" ? item.first_air_date || item.release_date : item.release_date} status={item.status} posterUrl={posterOf(item)} />
                            </article>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-8">
                    <h2 className="text-2xl font-bold">
                      No titles in this shortlist yet
                    </h2>
                    <p className="mt-2 text-sm leading-6 text-[var(--ink-muted)]">
                      The available catalogue didn’t return titles for this
                      combination. You can retry or widen the time window.
                    </p>
                    <button
                      onClick={() => void submit()}
                      className={`ui-secondary-action mt-4 min-h-11 ${focusClass}`}
                    >
                      Try again
                    </button>
                  </div>
                )}
              </div>
              <aside
                className="hidden min-w-0 rounded-2xl lg:sticky lg:top-24 lg:block lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto lg:overscroll-contain lg:self-start"
                aria-labelledby="match-recipe-heading"
              >
                {renderMatchRecipe("match-recipe-heading")}
              </aside>
            </div>
          </section>
        )}
      </div>

      {selectedMovie && (
        <dialog
          ref={dialogRef}
          aria-labelledby="quiz-movie-title"
          aria-describedby="quiz-movie-overview"
          onCancel={() => setSelectedMovie(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedMovie(null);
          }}
          className="fixed inset-0 m-auto h-[100dvh] max-h-[100dvh] w-full max-w-none overflow-hidden border-0 bg-[var(--surface-1)] p-0 text-[var(--ink)] backdrop:bg-black/80 sm:h-[min(42rem,90dvh)] sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-lg sm:border sm:border-[var(--surface-border)]"
        >
          <div className="flex h-full max-h-[100dvh] flex-col sm:max-h-[90dvh]">
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--surface-border)] bg-[var(--surface-1)] p-4 pt-[max(1rem,env(safe-area-inset-top))]">
              <span className="text-sm font-semibold">
                Your shortlist · details
              </span>
              <button
                ref={closeRef}
                onClick={() => setSelectedMovie(null)}
                aria-label="Close details"
                className={`flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-[var(--surface-border)] px-3 ${focusClass}`}
              >
                <X className="h-4 w-4" aria-hidden="true" /> Close
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6">
              <div className="flex items-start gap-4">
                <span className="relative block aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-md sm:w-28">
                  <Image
                    src={posterOf(selectedMovie)}
                    alt=""
                    fill
                    sizes="(max-width: 639px) 80px, 112px"
                    className="object-cover"
                  />
                </span>
                <div className="min-w-0">
                  <h2
                    id="quiz-movie-title"
                    className="break-words text-2xl font-bold leading-tight sm:text-3xl"
                  >
                    {titleOf(selectedMovie)}
                  </h2>
                  <Metadata item={selectedMovie} />
                </div>
              </div>
              <h3 className="mt-6 text-base font-semibold">Why it’s here</h3>
              <ul className="mt-2 list-inside list-disc space-y-2 text-sm leading-6 text-[var(--ink-muted)]">
                {(selectedMovie.matchReasons?.length
                  ? selectedMovie.matchReasons
                  : [reasonOf(selectedMovie)]
                ).map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <p
                id="quiz-movie-overview"
                className="mt-5 text-base leading-7 text-[var(--ink-muted)]"
              >
                {selectedMovie.overview ||
                  "A synopsis is not available for this title."}
              </p>
              <Link
                href={detailUrl(selectedMovie)}
                className={`ui-primary-action mt-6 min-h-11 ${focusClass}`}
              >
                Open full details{" "}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}

function Metadata({ item }: { item: MovieItem }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
      <RatingBadge rating={item.vote_average} size="sm" />
      <span>
        {item.media_type === "tv" ? "Series" : "Movie"} ·{" "}
        {(item.release_date || item.first_air_date || "").slice(0, 4) ||
          "Date TBA"}
      </span>
    </div>
  );
}
