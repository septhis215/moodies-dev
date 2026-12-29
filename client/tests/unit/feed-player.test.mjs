import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../../app/feed/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const revealSource = ts.transpileModule(readFileSync(new URL("../../lib/trailer-reveal.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

async function setup(initialProps = {}) {
  let index = 0;
  let config;
  let state = -1;
  let tree;
  let timerId = 0;
  const values = [], effects = [], pending = [], calls = [], statuses = [];
  const timers = new Map();
  const setTimeout = (callback, delay) => {
    timers.set(++timerId, { callback, delay });
    return timerId;
  };
  const clearTimeout = (id) => timers.delete(id);
  const revealModule = { exports: {} };
  vm.runInNewContext(revealSource, { module: revealModule, exports: revealModule.exports, setTimeout, clearTimeout });
  const attributes = new Map();
  const player = {
    mute: () => calls.push("mute"), unMute: () => calls.push("unmute"),
    setVolume: () => calls.push("volume"), playVideo: () => calls.push("play"),
    pauseVideo: () => calls.push("pause"), destroy: () => calls.push("destroy"),
    getPlayerState: () => state,
    getIframe: () => ({ setAttribute: (key, value) => attributes.set(key, value) }),
  };
  const hooks = {
    useRef(initial) { return values[index++] ??= { current: initial }; },
    useState(initial) {
      const slot = index++;
      if (!(slot in values)) values[slot] = initial;
      return [values[slot], (value) => { values[slot] = value; }];
    },
    useEffect(callback, deps) {
      const slot = index++;
      const previous = effects[slot];
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) {
        pending.push(() => {
          previous?.cleanup?.();
          effects[slot] = { deps, cleanup: callback() };
        });
      }
    },
  };
  const jsx = (type, props) => ({ type, props });
  const mod = { exports: {} };
  vm.runInNewContext(compiled + "\nmodule.exports.player = FeedVideoPlayer;", {
    module: mod, exports: mod.exports,
    window: {
      location: { origin: "https://moodies.test" },
      setTimeout,
      clearTimeout,
    },
    require(name) {
      if (name === "react") return hooks;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "@/lib/utils") return { cn: (...args) => args.join(" ") };
      if (name === "@/lib/trailer-reveal") return revealModule.exports;
      if (name === "@/lib/youtube-player") return {
        YT_PLAYER_STATE: { PLAYING: 1, PAUSED: 2, BUFFERING: 3 },
        createYouTubePlayer: async (_host, options) => { config = options; return player; },
      };
      return {};
    },
  });
  let props = {
    videoKey: "abcdefghijk", reloadKey: 0, muted: false, playbackAllowed: true,
    title: "Feed trailer", onStatus: status => statuses.push(status), attachPlayer() {}, ...initialProps,
  };
  const render = (changes = {}) => {
    props = { ...props, ...changes };
    index = 0;
    tree = mod.exports.player(props);
    tree.props.children[0].props.ref.current ??= { replaceChildren() {} };
    pending.splice(0).forEach(effect => effect());
  };
  render();
  await new Promise(resolve => setImmediate(resolve));
  return {
    config, player, calls, statuses, attributes, render,
    ready() { config.events.onReady({ target: player }); },
    state(value) { state = value; config.events.onStateChange({ data: value }); },
    blocked() { config.events.onAutoplayBlocked(); },
    tick(delay) {
      for (const [id, timer] of [...timers]) {
        if ((delay !== undefined && timer.delay !== delay) || !timers.delete(id)) continue;
        timer.callback();
      }
    },
    covered() {
      render();
      return !tree.props.children[1].props.className.includes("opacity-0");
    },
    cleanup() { effects.forEach(effect => effect?.cleanup?.()); },
  };
}

test("new clips stay muted through readiness even after sound was enabled on the previous clip", async () => {
  const feed = await setup({ muted: false });
  feed.ready();
  assert.deepEqual(feed.calls, ["mute", "play"]);
  assert.deepEqual(feed.statuses, ["muted"]);
  assert.equal(feed.config.playerVars.mute, 1);
  assert.equal(feed.config.playerVars.autoplay, 0, "Start through onReady after iframe permissions are configured");
  assert.equal(feed.config.playerVars.playsinline, 1);
  assert.equal(feed.config.width, "100%", "Player fills its responsive container");
  assert.equal(feed.config.height, "100%", "Player fills its responsive container");
  assert.equal(feed.config.playerVars.origin, "https://moodies.test");
  assert.match(feed.attributes.get("allow"), /autoplay/);
  feed.state(1);
  assert.equal(feed.statuses.at(-1), "playing");
  feed.cleanup();
});

test("blocked autoplay retries muted once, then requests a user gesture", async () => {
  const feed = await setup();
  feed.ready();
  feed.blocked();
  assert.deepEqual(feed.calls, ["mute", "play", "mute", "play"]);
  assert.ok(!feed.statuses.includes("playing"));
  feed.blocked();
  assert.equal(feed.statuses.at(-1), "blocked");
  assert.equal(feed.calls.filter(call => call === "play").length, 2);
  feed.cleanup();
});

test("buffering and intentionally paused players are not reported as autoplay failures", async () => {
  const feed = await setup();
  feed.ready();
  feed.state(3);
  feed.tick();
  assert.ok(!feed.statuses.includes("blocked"));
  feed.render({ playbackAllowed: false });
  feed.blocked();
  assert.ok(!feed.statuses.includes("blocked"));
  feed.cleanup();

  const paused = await setup({ playbackAllowed: false });
  paused.ready();
  assert.deepEqual(paused.calls, ["mute", "pause"]);
  paused.tick();
  assert.ok(!paused.statuses.includes("blocked"));
  paused.cleanup();
});

test("stalled playback offers a gesture and teardown cancels the playback check", async () => {
  const feed = await setup();
  feed.ready();
  feed.tick();
  assert.equal(feed.statuses.at(-1), "blocked");
  feed.cleanup();
  const removed = await setup();
  removed.ready();
  removed.cleanup();
  removed.tick();
  assert.deepEqual(removed.statuses, ["muted"]);
});

test("startup artwork stays up through buffering and clears after three seconds of playback", async () => {
  const feed = await setup();
  feed.ready();
  feed.tick(3000);
  assert.ok(feed.covered(), "Player readiness alone cannot remove the cover");
  feed.state(1);
  assert.ok(feed.covered());
  feed.state(3);
  feed.tick(3000);
  assert.ok(feed.covered(), "Buffering cancels the pending reveal");
  feed.state(1);
  feed.tick(3000);
  assert.equal(feed.covered(), false);
  feed.state(2);
  assert.equal(feed.covered(), false, "Pausing keeps the current frame visible after startup");
  feed.render({ reloadKey: 1 });
  assert.ok(feed.covered(), "Reloading starts covered again");
  feed.cleanup();
});


test("feed badges distinguish release status from missing ratings", () => {
  const mod = { exports: {} };
  vm.runInNewContext(compiled + "\nmodule.exports.badge = getFeedRatingBadge;", {
    module: mod, exports: mod.exports,
    require(name) { return name === "react/jsx-runtime" ? { jsx: () => ({}), jsxs: () => ({}) } : {}; },
  });
  const badge = (item) => mod.exports.badge(item, "2026-10-30");
  assert.equal(badge({ release_date: "2020-01-01", vote_average: 0 }).label, "Not rated");
  assert.equal(badge({ release_date: "2026-10-30", vote_average: 0 }).label, "Not rated");
  assert.equal(badge({ first_air_date: "2026-11-01", vote_average: 8 }).label, "Upcoming");
  assert.equal(badge({ first_air_date: "2026-11-01", vote_average: 8 }).hasRating, false);
  assert.equal(badge({ release_date: "2020-01-01", vote_average: 8.15 }).label, "8.2");
  assert.equal(badge({ vote_average: undefined }).label, "Not rated");
});
