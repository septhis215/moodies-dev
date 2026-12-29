import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, expect } from "playwright/test";

// Start Next in local mode with LOCAL_API_URL=http://127.0.0.1:4096/api.
const base = process.env.BASE_URL || "http://127.0.0.1:3096";
const output = process.env.MOOD_MATCHER_SCREENSHOT_DIR;
if (output) await mkdir(output, { recursive: true });

const moods = [
  ["Happy", "#ffd700"], ["Funny", "#ffb347"], ["Cozy", "#fb923c"],
  ["Thrilling", "#ff6b35"], ["Epic", "#e6b65c"], ["Dark", "#413e65"],
  ["Mind-Bending", "#4b0082"], ["Romantic", "#ff69b4"],
  ["Inspirational", "#90ee90"], ["Chill", "#87ceeb"],
].map(([name, color]) => ({ id: name, name, color, description: `A ${name.toLowerCase()} mood.` }));

const calls = [];
let failMoods = false;
let failPicks = false;
const server = createServer((request, response) => {
  const url = new URL(request.url, base);
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Access-Control-Allow-Origin", base);
  response.setHeader("Access-Control-Allow-Credentials", "true");
  if (request.method === "OPTIONS") {
    response.setHeader("Access-Control-Allow-Headers", request.headers["access-control-request-headers"] || "Content-Type");
    response.end();
    return;
  }
  let body = [];
  if (url.pathname === "/api/moods") {
    response.statusCode = failMoods ? 503 : 200;
    body = failMoods ? {} : moods;
  } else if (url.pathname === "/api/moods/recommendations") {
    const mood = url.searchParams.get("moodId");
    const type = url.searchParams.get("mediaType");
    calls.push({ mood, type });
    response.statusCode = failPicks ? 503 : 200;
    body = { recommendations: failPicks || mood === "Cozy" ? [] : [
      { tmdbId: 101, title: "The night flight" },
      { tmdbId: 102, title: "A very long title that needs room in a recommendation card" },
      { tmdbId: 103, title: "The second window" },
    ].map((pick) => ({
      ...pick,
      mediaType: type === "tv" ? "TV" : "MOVIE",
      posterPath: "/matcher-poster.jpg",
      backdropPath: "/matcher-backdrop.jpg",
      score: 0.92,
      reason: `Adventure for your ${mood.toLowerCase()} mood.`,
      overview: "A pilot answers an unexpected call and follows it across the horizon.",
      genreNames: ["Adventure"],
      releaseDate: "2024-07-01",
      voteAverage: 8.4,
    })) };
  } else if (url.pathname === "/api/auth/bootstrap") {
    body = { user: null, canRefresh: false };
  }
  response.end(JSON.stringify(body));
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(4096, "127.0.0.1", resolve);
});

let browser;
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const poster = await readFile(new URL("../../public/images/ironmanposter.jpeg", import.meta.url));
  const backdrop = await readFile(new URL("../../public/images/ironmanbg.jpg", import.meta.url));
  await page.route("https://image.tmdb.org/**", (route) => route.fulfill({
    contentType: "image/jpeg",
    body: route.request().url().includes("backdrop") ? backdrop : poster,
  }));

  for (const [path, type, width] of [["/movies", "movie", 320], ["/tv", "tv", 390], ["/movies", "movie", 768], ["/tv", "tv", 1280]]) {
    await page.setViewportSize({ width, height: 900 });
    const before = calls.length;
    await page.goto(`${base}${path}#moods`);
    const matcher = page.getByRole("region", { name: "Mood matcher", exact: true });
    const choices = matcher.getByRole("group", { name: "Choose a mood" });
    const happy = choices.getByRole("button", { name: "Choose Happy mood" });
    const stage = matcher.getByRole("region", { name: "Your picks" });
    await expect(happy).toBeVisible();
    await expect(stage).toBeVisible();
    await matcher.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => !document.querySelector("[data-loading-screen], [inert]"));
    await page.evaluate(() => document.fonts.ready);
    assert.equal(calls.length, before, "Initial display does not fetch recommendations");

    const layout = await matcher.evaluate((element) => {
      const results = element.querySelector("#mood-matcher-results");
      const palette = results.previousElementSibling.getBoundingClientRect();
      const stage = results.getBoundingClientRect();
      return { horizontalGap: stage.left - palette.right, verticalGap: stage.top - palette.bottom };
    });
    assert.ok(width >= 900 ? layout.horizontalGap > 0 : layout.verticalGap > 0, `${width}px: ${JSON.stringify(layout)}`);
    assert.ok((await happy.boundingBox()).height >= 44);
    await expect(choices.getByRole("button")).toHaveCount(8);
    await matcher.getByRole("button", { name: "See all 10 moods" }).click();
    await expect(choices.getByRole("button")).toHaveCount(10);
    await matcher.getByRole("button", { name: "Show fewer moods" }).click();
    if (output && [390, 1280].includes(width)) {
      await page.waitForFunction(() => !document.querySelector("[data-loading-screen], [inert]"));
      await matcher.screenshot({ path: `${output}/matcher-ready-${width}.png` });
    }

    await happy.focus();
    await page.keyboard.press("Enter");
    await expect(happy).toHaveAttribute("aria-pressed", "true");
    await expect(happy).toBeFocused();
    const result = matcher.getByRole("region", { name: "Happy picks" });
    await expect(result.getByRole("heading", { name: "The night flight" })).toBeVisible();
    assert.deepEqual(calls.at(-1), { mood: "Happy", type });
    await expect(result.getByRole("link", { name: "View details for The night flight" })).toHaveAttribute("href", `${path}/101`);
    await expect(matcher.getByRole("region", { name: "More matches" }).getByRole("article")).toHaveCount(2);
    assert.ok(await matcher.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
    if (output && [390, 1280].includes(width)) await matcher.screenshot({ path: `${output}/matcher-results-${width}.png` });

    await matcher.getByRole("button", { name: "Shuffle moods" }).click();
    await expect(choices.getByRole("button").first()).toHaveAccessibleName("Choose Epic mood");
    await expect(happy).toHaveAttribute("aria-pressed", "true");
    failPicks = true;
    await result.getByRole("button", { name: "Refresh picks" }).click();
    await expect(result.getByText("Couldn’t load your picks")).toBeVisible();
    failPicks = false;
    await result.getByRole("button", { name: "Try again" }).click();
    await expect(result.getByRole("heading", { name: "The night flight" })).toBeVisible();
    await matcher.getByRole("button", { name: "See all 10 moods" }).click();
    await choices.getByRole("button", { name: "Choose Cozy mood" }).click();
    await expect(matcher.getByText("No matches for this mood.", { exact: false })).toBeVisible();
    console.log(`Mood Matcher passed on ${path} at ${width}px.`);
  }

  failMoods = true;
  await page.goto(`${base}/movies#moods`);
  const matcher = page.getByRole("region", { name: "Mood matcher", exact: true });
  await expect(matcher.getByText("Couldn’t load moods.")).toBeVisible();
  failMoods = false;
  await matcher.getByRole("button", { name: "Try again" }).click();
  await expect(matcher.getByRole("button", { name: "Choose Happy mood" })).toBeVisible();
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
