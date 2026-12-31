// @vitest-environment jsdom
/// <reference types="vite/client" />
import css from "../src/row.css?inline";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readTile, readPlank } from "../src/libby";

function card(kind = "tile", format = "book", title = "The Witch") {
  const tile = kind === "tile";
  const prefix = "title-" + kind;
  const status =
    '<div class="title-status"><svg viewBox="0 0 96 96"></svg></div>';
  const button = tile
    ? `<button class="title-tile-status">${status}</button>`
    : `<div class="title-plank-gutter"><button class="title-plank-actions">${status}</button></div>`;
  const element = document.createElement("div");
  element.className = `${prefix} data-title_42 ${tile ? "data-title-tile-format_" + format : ""}`;
  const facts = `<h3><a class="${prefix}-action"><span class="${prefix}-title">${title}</span></a>
  <div aria-hidden="true" class="${prefix}-author"><a>Freida McFadden</a></div></h3>`;
  element.innerHTML = tile
    ? `<div class="title-tile-head"><div class="title-tile-facts">${facts}</div>${button}</div>`
    : `<div class="title-plank-flex-row"><div class="cover-box data-format_${format}"></div><div class="title-plank-details">${facts}</div>${button}</div>`;
  return element;
}

it.each(["tile", "plank"])(
  "extracts both formats and complete credits from a %s",
  (kind) => {
    const read = kind === "tile" ? readTile : readPlank;
    const ebook = card(kind);
    expect(read(ebook)?.book).toEqual({
      id: "42",
      title: "The Witch",
      author: "Freida McFadden",
      format: "EBOOK",
    });
    const audio = card(kind, "audiobook");
    audio.querySelector(`.title-${kind}-author`)!.innerHTML =
      "<a>First Author</a>, <a>Second Author</a>";
    expect(read(audio)?.book).toEqual({
      id: "42",
      title: "The Witch",
      author: "First Author, Second Author",
      format: "AUDIOBOOK",
    });
    for (const field of ["author", "title"]) {
      const incomplete = card(kind);
      incomplete.querySelector(`.title-${kind}-${field}`)!.remove();
      expect(read(incomplete)).toBeUndefined();
    }
    expect(read(card(kind, "unknown"))).toBeUndefined();
  },
);

const observed = new Set<Element>();
let intersect: IntersectionObserverCallback;
const ports: ReturnType<typeof createPort>[] = [];
function createPort() {
  let receive!: (
    message: { match: object | null } | { rateLimited: true },
  ) => void;
  let disconnect!: () => void;
  const port = {
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onMessage: {
      addListener: (listener: typeof receive) => {
        receive = listener;
      },
    },
    onDisconnect: {
      addListener: (listener: typeof disconnect) => {
        disconnect = listener;
      },
    },
    respond: (titleId: string | null) =>
      receive({
        match: titleId ? { titleId, formats: ["EBOOK", "AUDIOBOOK"] } : null,
      }),
    limit: () => receive({ rateLimited: true }),
    fail: () => disconnect(),
  };
  return port;
}
function connect() {
  const port = createPort();
  ports.push(port);
  return port;
}

function enter(...elements: Element[]) {
  intersect(
    elements.map(
      (target) =>
        ({ target, isIntersecting: true }) as IntersectionObserverEntry,
    ),
    {} as IntersectionObserver,
  );
}

let observer: MutationObserver;
const NativeObserver = MutationObserver;

beforeEach(async () => {
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: MutationCallback) {
        observer = new NativeObserver(callback);
        return observer;
      }
    },
  );
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = callback;
      }
      observe(element: Element) {
        observed.add(element);
      }
      unobserve(element: Element) {
        observed.delete(element);
      }
    },
  );
  vi.stubGlobal("browser", {
    runtime: {
      connect,
      sendMessage: vi.fn(async (message) =>
        "cacheOnly" in message ? {} : { titleId: "321", formats: ["EBOOK"] },
      ),
    },
  });
  await import("../src/content");
});

afterEach(() => {
  observer.disconnect();
  document.body.className = "";
  document.body.replaceChildren();
  observed.clear();
  ports.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("loads near the viewport, shares results and preserves the original buttons", async () => {
  const tile = card();
  const plank = card("plank");
  const distant = card("tile", "audiobook");
  const button = tile.querySelector("button")!;
  const original = button.outerHTML;
  document.body.className = "screen-tags-tag";
  document.body.append(tile, plank, distant, card("plank", "unknown"));
  await vi.advanceTimersByTimeAsync(80);
  expect(observed.size).toBe(3);
  expect(ports).toHaveLength(0);
  enter(tile, plank);
  expect(ports).toHaveLength(1);
  expect(observed.has(distant)).toBe(false);
  expect(tile.querySelector("a.hoopla-indicator")).toBeNull();
  ports[0].respond("456");
  enter(tile);
  expect(ports).toHaveLength(1);
  for (const element of [tile, plank, distant]) {
    const link = element.querySelector<HTMLAnchorElement>(".hoopla-indicator")!;
    expect(link.nextElementSibling).toBe(
      element.querySelector(
        ".title-plank-gutter, .title-tile-status:not(.hoopla-indicator)",
      ),
    );
    expect(link.tabIndex).toBe(0);
    const control = element.querySelector<HTMLButtonElement>(
      "button:not(.hoopla-indicator)",
    )!;
    const activate = vi.fn();
    control.addEventListener("click", activate);
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(activate).not.toHaveBeenCalled();
    control.click();
    expect(activate).toHaveBeenCalledOnce();
    expect(link.href).toBe("https://www.hoopladigital.com/title/456");
    expect(link.target).toBe("_blank");
    expect(link.title).toBe(
      "Available on Hoopla (ebook and audiobook) — The Witch",
    );
    expect(link.getAttribute("aria-label")).toBe(
      "Available on Hoopla (ebook and audiobook) — The Witch",
    );
    expectIcon(link, "available");
    expect(element.querySelectorAll(".hoopla-indicator")).toHaveLength(1);
  }
  expect(button.outerHTML).toBe(original);
  expect(tile.querySelector("button")).toBe(button);
  enter(distant);
  expect(ports).toHaveLength(1);
});

it("keeps a list match independent of the detail row when opening and closing details", async () => {
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  indicator(tile).click();
  const detail = document.createElement("div");
  detail.className = "screen-title-details";
  detail.innerHTML = `<h1 class="screen-title-details-title">Another Book</h1>
    <div class="screen-title-details-attribution">An Author</div>
    <div class="screen-title-details-jacket"><div class="cover-box data-format_book"></div></div>
    <ul class="title-details-actions-list"><li class="title-actions-item">
    <a href="/request"><span role="text">Borrow</span></a></li></ul>`;
  document.body.append(detail);
  await vi.advanceTimersByTimeAsync(80);
  await vi.waitFor(() =>
    expect(
      detail.querySelector(".hoopla-lookup a")?.getAttribute("href"),
    ).toMatch(/\/321$/),
  );
  ports[0].respond("456");
  const link = tile.querySelector(".hoopla-indicator");
  expect(link?.getAttribute("href")).toMatch(/\/456$/);
  expect(
    detail.querySelector(".hoopla-lookup a")?.getAttribute("href"),
  ).toMatch(/\/321$/);
  detail.setAttribute("aria-hidden", "true");
  await vi.advanceTimersByTimeAsync(80);
  await vi.waitFor(() =>
    expect(detail.querySelector(".hoopla-lookup")).toBeNull(),
  );
  expect(tile.querySelector(".hoopla-indicator")).toBe(link);
  expect(ports).toHaveLength(1);
});

function expectIcon(control: HTMLElement, status: string) {
  expect(control.querySelector("img")).toBeNull();
  expect(control.querySelectorAll("svg")).toHaveLength(1);
  const svg = control.querySelector("svg")!;
  expect(svg.getAttribute("viewBox")).toBe("0 0 96 96");
  expect(svg.getAttribute("aria-hidden")).toBe("true");
  expect(svg.querySelector("rect")?.getAttribute("fill")).toBe(
    status === "available" ? "#006dc4" : "#626262",
  );
  expect(svg.querySelector('path[fill="white"]')).toBeTruthy();
  const symbols = svg.querySelectorAll("g[data-symbol]");
  for (const symbol of symbols) {
    expect(symbol.querySelector("path")?.getAttribute("d")).toBeTruthy();
    const badge = symbol.querySelector("circle")!;
    expect(badge.getAttribute("cx")).toBe(status === "checking" ? "73" : "23");
    expect(badge.getAttribute("cy")).toBe("66");
  }
  expect(
    Array.from(symbols, (group) => group.getAttribute("data-symbol")),
  ).toEqual(["available", "unchecked"].includes(status) ? [] : [status]);
}

function indicator(element: Element) {
  return element.querySelector<HTMLButtonElement>(".hoopla-indicator")!;
}

it("uses the failed indicator and allows manual retry when rate limited", async () => {
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  indicator(tile).click();
  ports[0].limit();
  expect(indicator(tile).dataset.status).toBe("failed");
  expect(indicator(tile).title).toContain("temporarily rate limiting");
  expectIcon(indicator(tile), "failed");
  await vi.advanceTimersByTimeAsync(60000);
  expect(ports).toHaveLength(1);
  indicator(tile).click();
  expect(ports[1].postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ retry: true }),
  );
});

it("distinguishes misses and failures and retries only on click", async () => {
  document.body.className = "screen-tags-tag";
  const miss = card();
  const error = card("plank", "audiobook", "Other");
  document.body.append(miss, error);
  await vi.advanceTimersByTimeAsync(80);
  enter(miss, error);
  ports[0].respond(null);
  ports[1].fail();
  enter(miss, error);
  expect(ports).toHaveLength(2);
  expect(indicator(miss).dataset.status).toBe("missing");
  expect(indicator(miss).title).toBe("Not found on Hoopla — click to recheck");
  expect(indicator(error).dataset.status).toBe("failed");
  expect(indicator(error).title).toBe("Hoopla lookup failed — click to retry");
  expectIcon(indicator(miss), "missing");
  expectIcon(indicator(error), "failed");
  for (const element of [miss, error]) {
    indicator(element).click();
  }
  expect(ports).toHaveLength(4);
  expect(ports[2].postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ retry: true }),
  );
  expect(ports[3].postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ retry: true }),
  );
  expect(observed.size).toBe(0);
});

it("cleans up removed cards and rejects stale results after reuse", async () => {
  const tile = card();
  const removed = card("plank", "audiobook", "Other");
  const distant = card("plank");
  document.body.className = "screen-tags-tag";
  document.body.append(tile, removed, distant);
  await vi.advanceTimersByTimeAsync(80);
  enter(tile, removed);
  removed.remove();
  distant.remove();
  tile.querySelector(".title-tile-title")!.textContent = "The Other Book";
  await vi.advanceTimersByTimeAsync(80);
  expect(observed.has(distant)).toBe(false);
  expect(ports[0].disconnect).toHaveBeenCalled();
  expect(ports[1].disconnect).toHaveBeenCalled();
  ports[0].respond("1");
  ports[1].respond("2");
  expect(
    document.querySelector(".hoopla-indicator")?.getAttribute("data-status"),
  ).toBe("unchecked");
  enter(tile);
  ports[2].respond("3");
  expect(tile.querySelector(".hoopla-indicator")?.getAttribute("href")).toMatch(
    /\/3$/,
  );
  tile.querySelector(".title-tile-title")!.textContent = "Another Book";
  await vi.advanceTimersByTimeAsync(80);
  expect(
    tile.querySelector(".hoopla-indicator")?.getAttribute("data-status"),
  ).toBe("unchecked");
  expect(observed.has(tile)).toBe(true);
});

it("coalesces class changes and ignores indicator mutations", async () => {
  const tile = card();
  const queries = vi.spyOn(document, "querySelectorAll");
  const scans = () =>
    queries.mock.calls.filter(
      ([selector]) => selector === ".title-tile, .title-plank",
    );
  document.body.append(tile);
  await Promise.resolve();
  tile.classList.add("active");
  await Promise.resolve();
  tile.classList.remove("active");
  await vi.advanceTimersByTimeAsync(79);
  expect(scans()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(scans()).toHaveLength(1);
  indicator(tile).click();
  ports[0].respond("456");
  await vi.advanceTimersByTimeAsync(100);
  expect(scans()).toHaveLength(1);
  queries.mockRestore();
});

it.each(["screen-search", "screen-library-list", "unknown"])(
  "checks only the clicked book in %s",
  async (context) => {
    document.body.className = context;
    const first = card();
    const second = card("plank", "book", "Another Book");
    document.body.append(first, second);
    await vi.advanceTimersByTimeAsync(80);
    expect(observed.size).toBe(0);
    expect(ports).toHaveLength(0);
    const button = indicator(first);
    expect(button.dataset.status).toBe("unchecked");
    expect(button.title).toBe("Check Hoopla availability");
    expectIcon(button, "unchecked");
    button.focus();
    expect(document.activeElement).toBe(button);
    button.click();
    expectIcon(indicator(first), "checking");
    expect(indicator(first).disabled).toBe(true);
    expect(indicator(first).dataset.status).toBe("checking");
    expect(indicator(first).getAttribute("aria-busy")).toBe("true");
    expect(indicator(first).title).toBe("Checking Hoopla…");
    indicator(first).click();
    expect(ports).toHaveLength(1);
    expect(ports[0].postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ retry: false }),
    );
    expect(indicator(second).dataset.status).toBe("unchecked");
  },
);

it("shows cached matches and misses without starting a search", async () => {
  vi.mocked(browser.runtime.sendMessage)
    .mockResolvedValueOnce({
      match: { titleId: "123", formats: ["AUDIOBOOK"] },
    })
    .mockResolvedValueOnce({ match: null });
  const match = card();
  const miss = card("plank", "audiobook", "Other");
  document.body.append(match, miss);
  await vi.advanceTimersByTimeAsync(80);
  expect(
    match.querySelector("a.hoopla-indicator")?.getAttribute("href"),
  ).toMatch(/\/123$/);
  expect(indicator(miss).dataset.status).toBe("missing");
  expect(ports).toHaveLength(0);
});

it("reevaluates a reused card when entering and leaving a tag list", async () => {
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  expect(observed.has(tile)).toBe(false);
  document.body.className = "screen-tags-tag";
  await vi.advanceTimersByTimeAsync(80);
  expect(observed.has(tile)).toBe(true);
  document.body.className = "screen-library-list";
  await vi.advanceTimersByTimeAsync(80);
  expect(observed.has(tile)).toBe(false);
  enter(tile);
  expect(ports).toHaveLength(0);
  document.body.className = "screen-tags-tag";
  await vi.advanceTimersByTimeAsync(80);
  enter(tile);
  expect(ports).toHaveLength(1);
  expect(tile.querySelectorAll(".hoopla-indicator")).toHaveLength(1);
});

it.each([
  { titleId: "123", status: "available" },
  { titleId: null, status: "missing" },
])(
  "uses a pending cached $status result after an early click",
  async ({ titleId, status }) => {
    const pending = Promise.withResolvers<{ match: object | null }>();
    vi.mocked(browser.runtime.sendMessage).mockReturnValueOnce(pending.promise);
    document.body.className = "screen-tags-tag";
    const tile = card();
    document.body.append(tile);
    await vi.advanceTimersByTimeAsync(80);
    expect(observed.has(tile)).toBe(false);
    indicator(tile).click();
    expect(ports).toHaveLength(0);
    pending.resolve({
      match: titleId ? { titleId, formats: ["EBOOK"] } : null,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(indicator(tile).dataset.status).toBe(status);
    expect(ports).toHaveLength(0);
  },
);

it("starts one lookup after a pending cache miss despite repeated clicks", async () => {
  const pending = Promise.withResolvers<object>();
  vi.mocked(browser.runtime.sendMessage).mockReturnValueOnce(pending.promise);
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  indicator(tile).click();
  indicator(tile).click();
  expect(ports).toHaveLength(0);
  pending.resolve({});
  await vi.advanceTimersByTimeAsync(0);
  expect(ports).toHaveLength(1);
  expect(ports[0].postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ retry: false }),
  );
});

it("drops a pending click when the card is reused before the cache responds", async () => {
  const pending = Promise.withResolvers<object>();
  vi.mocked(browser.runtime.sendMessage).mockReturnValueOnce(pending.promise);
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  indicator(tile).click();
  tile.querySelector(".title-tile-title")!.textContent = "Another Book";
  pending.resolve({});
  await vi.advanceTimersByTimeAsync(80);
  expect(ports).toHaveLength(0);
  expect(indicator(tile).dataset.status).toBe("unchecked");
});

it("shares Libby's icon sizing and alignment rules on tiles and planks", async () => {
  const style = document.createElement("style");
  style.textContent =
    `
    .title-tile-head { display: flex; align-items: flex-end; }
    .title-status { width: 5.2rem; height: 5.2rem; }
    .title-plank-gutter { display: flex; flex-direction: column; }
    .title-plank-actions { width: 100%; padding: .75rem 0.3rem 0; }
    .title-plank-actions .title-status { width: 4.8rem; height: 4.8rem; }
  ` + css;
  document.head.append(style);
  try {
    const tile = card();
    const plank = card("plank");
    document.body.append(tile, plank);
    await vi.advanceTimersByTimeAsync(80);
    for (const element of [tile, plank]) {
      const control = indicator(element);
      const native = element.querySelector("button:not(.hoopla-indicator)")!;
      const icon = getComputedStyle(control.querySelector("svg")!);
      const reference = getComputedStyle(
        native.querySelector(".title-status")!,
      );
      expect(icon.width).toBe(reference.width);
      expect(icon.height).toBe(reference.height);
      expect(getComputedStyle(control).paddingTop).toBe(
        getComputedStyle(native).paddingTop,
      );
      expect(getComputedStyle(control).top).toBe("");
    }
    expect(getComputedStyle(indicator(tile).parentElement!).alignItems).toBe(
      "flex-end",
    );
    const gutter = plank.querySelector(".title-plank-gutter")!;
    expect(getComputedStyle(gutter).flexDirection).toBe("column");
    const native = getComputedStyle(gutter.querySelector("button")!);
    expect(native.width).toBe("100%");
    expect(native.paddingRight).toBe("0.3rem");
    expect(getComputedStyle(indicator(plank)).width).toBe("auto");
    expect(getComputedStyle(indicator(plank)).alignSelf).toBe("flex-start");
  } finally {
    style.remove();
  }
});

it.each([
  ["available", "Borrow"],
  ["wait-list", "Place Hold"],
  ["notify", "Notify Me"],
])("preserves tile and plank controls for %s (%s)", async (status, label) => {
  const tile = card();
  const plank = card("plank");
  const controls = [tile, plank].map((element) =>
    element.querySelector<HTMLButtonElement>("button:not(.hoopla-indicator)")!,
  );
  const clicks = vi.fn();
  for (const control of controls) {
    control.onclick = clicks;
    control.title = label;
    const availability = control.querySelector(".title-status")!;
    availability.classList.add(`data-icon_${status}`);
    availability.innerHTML =
      '<div class="title-status-icon"></div><div class="title-status-badge"></div>';
  }
  document.body.append(tile, plank);
  await vi.advanceTimersByTimeAsync(80);
  expect(indicator(tile).tabIndex).toBe(0);
  expect(indicator(plank).tabIndex).toBe(0);
  expect(indicator(tile).nextElementSibling).toBe(controls[0]);
  expect(indicator(plank).nextElementSibling).toBe(controls[1].parentElement);
  expect(controls[1].parentElement?.children).toHaveLength(1);
  for (const control of controls) control.click();
  expect(clicks).toHaveBeenCalledTimes(2);
});

it("updates an unchecked card when details return the same book", async () => {
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  const detail = document.createElement("div");
  detail.className = "screen-title-details";
  detail.innerHTML = `<h1 class="screen-title-details-title">The Witch</h1>
    <div class="screen-title-details-attribution">Freida McFadden</div>
    <div class="screen-title-details-jacket"><div class="cover-box data-format_book"></div></div>
    <ul class="title-details-actions-list"><li class="title-actions-item">
    <a href="/request"><span role="text">Borrow</span></a></li></ul>`;
  document.body.append(detail);
  await vi.advanceTimersByTimeAsync(80);
  expect(indicator(tile).getAttribute("href")).toMatch(/\/321$/);
  expect(ports).toHaveLength(0);
});
