import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";

const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const browser = await chromium.launch({
  headless: true,
  channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
});
const member = { id: "profile-member", username: "profile-member", name: "Profile Member", email: "member@example.test" };
const watchlist = { movieId: ["12"], seriesId: ["34"] };
const review = {
  id: "review-1", tmdbId: 34, mediaType: "TV", rating: 8,
  content: "The cast makes every episode worth watching.",
  moodEmojis: ["/images/review-icons/amazing.png", "/images/review-icons/loved-it.png"],
  status: "PUBLISHED", createdAt: "2026-10-15T12:00:00Z",
};
const milestone = {
  achievement: {
    key: "conversation-starter", title: "Conversation Starter", category: "Community",
    description: "Publish your first review.", requirementTarget: "reviews", requiredCount: 1,
  },
  badge: { badgeName: "Conversation Starter", rarity: "Common" },
  progress: { currentProgress: 1, completionPercentage: 100, unlocked: true, unlockedAt: review.createdAt },
};
const publicFixture = {
  user: { id: "profile-member", username: "profile-member", name: "Profile Member", createdAt: review.createdAt },
  disclosure: { profileInfo: true, watchlist: true, liked: true, reviews: true, badges: true, recentActivity: true },
  stats: {
    totalReviews: 7, movieReviews: 0, tvReviews: 7, averageRating: 8,
    topMoods: [{ emoji: review.moodEmojis[0], count: 7 }],
  },
  reviews: Array.from({ length: 7 }, (_, index) => ({ ...review, id: `review-${index}` })),
  watchlist: { movieId: ["12", "55"], seriesId: ["34", "66", "77"] },
  liked: watchlist,
  achievements: [milestone],
  badges: [{ id: "badge-1", badgeType: "Conversation Starter", awardedAt: review.createdAt }],
  recentActivity: [{ type: "review", label: "Reviewed A Quiet Orbit", createdAt: review.createdAt }],
};
const hiddenFixture = { ...publicFixture, disclosure: Object.fromEntries(Object.keys(publicFixture.disclosure).map((key) => [key, false])) };
const screenshotDir = process.env.PROFILE_SCREENSHOT_DIR;
const coverFixture = "/profile-cover-fixture.jpg";

try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.route(`**${coverFixture}`, (route) => route.fulfill({
    path: fileURLToPath(new URL("../../public/images/ironmanbg2.jpg", import.meta.url)),
    contentType: "image/jpeg",
  }));
  const hiddenMediaRequests = [];
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (page.url().endsWith("/profile/private") && pathname.includes("/details/")) hiddenMediaRequests.push(pathname);
    let json = {};
    if (pathname.endsWith("/auth/bootstrap")) {
      json = { user: member, watchlist, liked: { movieId: [], seriesId: [] } };
    } else if (pathname.endsWith("/auth/me")) {
      json = member;
    } else if (pathname.endsWith("/watchlist")) {
      json = watchlist;
    } else if (pathname.endsWith("/movies/details/12")) {
      json = { info: { id: 12, title: "Zebra Crossing", release_date: "2023-06-01", vote_average: 7.1, backdrop_path: coverFixture } };
    } else if (pathname.endsWith("/tv/details/34")) {
      json = { info: { id: 34, name: "A Quiet Orbit", first_air_date: "2024-02-01", vote_average: 8.3 } };
    } else if (pathname.endsWith("/reviews/me")) {
      json = { reviews: [review] };
    } else if (pathname.endsWith("/reviews/users/profile-member/profile")) {
      json = publicFixture;
    } else if (pathname.endsWith("/reviews/users/private/profile")) {
      json = hiddenFixture;
    } else if (pathname.endsWith("/achievements/me")) {
      json = { status: "ready", achievements: [milestone], unlockedCount: 1, totalCount: 1 };
    }
    return route.fulfill({ json });
  });

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + "/profile");
    await expect(page.getByRole("heading", { name: member.name, exact: true })).toBeVisible();
    await expect(page.locator(`main header img[src$="${coverFixture}"]`)).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Your profile sections" });
    const tabBoxes = await Promise.all(["Overview", "Watchlist", "Reviews"].map((name) => tabs.getByRole("button", { name }).boundingBox()));
    assert.ok(tabBoxes.every((box) => Math.abs(box.y - tabBoxes[0].y) < 1 && box.height >= 44));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await expect(page.getByRole("link", { name: "View public profile" })).toHaveAttribute("href", "/profile/profile-member");
    if (screenshotDir && width !== 320) {
      await expect(page.getByText("1 earned · 1 goal", { exact: true })).toBeVisible();
      await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
      await page.screenshot({ path: path.join(screenshotDir, `owner-${width}.png`) });
    }
    await page.getByRole("button", { name: "Watchlist", exact: true }).click();
    await expect(page.getByRole("heading", { name: "A Quiet Orbit" })).toBeVisible();
    const search = page.getByPlaceholder("Search your watchlist...");
    await search.fill("quiet orbit");
    await expect(page.getByRole("heading", { name: "Zebra Crossing" })).toHaveCount(0);
    await page.getByRole("button", { name: "List view" }).filter({ visible: true }).click();
    await expect(page.getByRole("heading", { name: "A Quiet Orbit" })).toBeVisible();
    await expect(page.getByRole("link", { name: "A Quiet Orbit", exact: true })).toHaveAttribute("href", "/tv/34");

    await page.getByRole("button", { name: "Reviews", exact: true }).click();
    const reviewHeading = await page.getByRole("heading", { name: "My Reviews", exact: true }).boundingBox();
    const reviewFilters = await page.getByRole("group", { name: "Filter your reviews" }).boundingBox();
    assert.ok(reviewHeading.x + reviewHeading.width <= reviewFilters.x + 1 && reviewFilters.y < reviewHeading.y + reviewHeading.height && reviewFilters.y + reviewFilters.height > reviewHeading.y);
    const artwork = page.getByRole("img", { name: "Amazing", exact: true });
    await expect(artwork).toBeVisible();
    assert.ok((await artwork.boundingBox()).width >= 40, "Review mascot should be at least 40px");
    await page.getByRole("button", { name: /^Movies/ }).click();
    await expect(page.getByRole("heading", { name: "No movie reviews yet" })).toBeVisible();
    const emptyArtwork = page.locator('img[src*="conversation-starter"]');
    assert.ok((await emptyArtwork.boundingBox()).width >= 144, "The empty state should have a prominent mascot");

    const edit = page.getByRole("button", { name: "Edit profile", exact: true });
    await edit.click();
    const dialog = page.getByRole("dialog", { name: "Edit profile" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Display name" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close edit profile" })).toHaveCSS("border-radius", "10px");
    await expect(dialog.getByRole("button", { name: "Save changes" })).toHaveCSS("border-radius", "10px");
    assert.equal(await dialog.evaluate((element) => element.matches(":modal")), true);
    assert.equal(await dialog.evaluate((element) => element.contains(document.elementFromPoint(20, 20))), true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(edit).toBeFocused();
    assert.equal(await page.evaluate(() => document.body.style.overflow), "");

    await page.goto(base + "/profile/profile-member");
    await expect(page.getByRole("heading", { name: "Profile Member", exact: true })).toBeVisible();
    await expect(page.locator(`main header img[src$="${coverFixture}"]`)).toBeVisible();
    const statTops = await page.locator('dl[aria-label="Public profile statistics"] dd')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
    assert.equal(new Set(statTops).size, 1, "The public stats should fit in a single row");
    const achievementsSection = page.getByRole("region", { name: "Achievements" });
    await expect(achievementsSection.getByText("Conversation Starter", { exact: true })).toBeVisible();
    const badgeArtwork = achievementsSection.locator('img[src*="conversation-starter"]');
    await expect(badgeArtwork).toBeVisible();
    assert.ok((await badgeArtwork.boundingBox()).width >= 64, "Public achievement badges should show the mascot artwork");
    await expect(page.getByRole("link", { name: "View my profile" })).toHaveAttribute("href", "/profile");
    const sectionNav = page.getByRole("navigation", { name: "Public profile sections" });
    const shelf = page.getByRole("list", { name: "Public watchlist" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const reviewsSection = page.getByRole("region", { name: "Public reviews" });
    assert.equal(await reviewsSection.getByRole("article").count(), 6);
    await reviewsSection.getByRole("button", { name: "Show more reviews" }).click();
    assert.equal(await reviewsSection.getByRole("article").count(), 7);
    await reviewsSection.getByRole("button", { name: "Movies" }).click();
    await expect(reviewsSection.getByText("No reviews in this filter.")).toBeVisible();
    await sectionNav.getByRole("link", { name: "Watchlist" }).click();
    await expect(page).toHaveURL(/#profile-watchlist$/);
    await expect(shelf.getByRole("listitem")).toHaveCount(5);
    const shelfGeometry = await shelf.evaluate((element) => ({
      hasScroll: element.scrollWidth > element.clientWidth,
      rows: new Set([...element.children].map((child) => child.offsetTop)).size,
    }));
    assert.equal(shelfGeometry.rows, 1);
    if (width < 640) {
      assert.equal(shelfGeometry.hasScroll, true, "Shared titles should scroll within the mobile shelf");
      const reviewsBox = await reviewsSection.boundingBox();
      const moodsBox = await page.getByRole("region", { name: "Top moods" }).boundingBox();
      assert.ok(reviewsBox.y < moodsBox.y, "Public reviews should precede profile highlights on mobile");
    }
  }
  await page.goto(base + "/profile/private");
  await expect(page.getByRole("heading", { name: "profile-member", exact: true })).toBeVisible();
  await expect(page.getByText("This member hasn't shared any profile activity.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Public profile sections" })).toHaveCount(0);
  await expect(page.getByText("Joined")).toHaveCount(0);
  await expect(page.locator(`main header img[src$="${coverFixture}"]`)).toHaveCount(0);
  assert.deepEqual(hiddenMediaRequests, [], "Hidden review and shelf titles should not be requested for the profile artwork");
  console.log("Both profile layouts, mobile navigation, reviews, and private sections passed at 320px, 390px, and 1440px.");
} finally {
  await browser.close();
}
