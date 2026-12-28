// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readTile, readPlank } from "../src/libby";

function card(kind = "tile", format = "book", title = "The Witch") {
  const tile = kind === "tile";
  const prefix = "title-" + kind;
  const status = '<div class="title-status"></div>';
  const button = tile
    ? `<button class="title-tile-status">${status}</button>`
    : `<div class="title-plank-gutter"><button class="title-plank-actions">${status}</button></div>`;
  const element = document.createElement("div");
  element.className = `${prefix} data-title_42 ${tile ? "data-title-tile-format_" + format : ""}`;
  const facts = `<h3><a class="${prefix}-action"><span class="${prefix}-title">${title}</span></a>
  <div aria-hidden="true" class="${prefix}-author"><a>Freida McFadden</a></div></h3>`;
  element.innerHTML = tile
    ? `<div class="title-tile-head"><div class="title-tile-facts">${facts}</div>${button}</div>`
    : `${facts}<div class="cover-box data-format_${format}"></div>${button}`;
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
  let receive!: (message: { titleId: string | null }) => void;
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
    respond: (titleId: string | null) => receive({ titleId }),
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
  vi.stubGlobal("MutationObserver", class {
    constructor(callback: MutationCallback) {
      observer = new NativeObserver(callback);
      return observer;
    }
  });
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
      getURL: (path: string) => "moz-extension://test/" + path,
      sendMessage: vi.fn().mockResolvedValue("321"),
    },
  });
  await import("../src/content");
});

afterEach(() => {
  observer.disconnect();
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
  document.body.append(tile, plank, distant, card("plank", "unknown"));
  await vi.advanceTimersByTimeAsync(80);
  expect(observed.size).toBe(3);
  expect(ports).toHaveLength(0);
  enter(tile, plank);
  expect(ports).toHaveLength(1);
  expect(observed.has(distant)).toBe(true);
  expect(tile.querySelector("a.hoopla-indicator")).toBeNull();
  ports[0].respond("456");
  enter(tile);
  expect(ports).toHaveLength(1);
  for (const element of [tile, plank]) {
    const link = element.querySelector<HTMLAnchorElement>(".hoopla-indicator")!;
    expect(link.nextElementSibling).toBe(element.querySelector("button"));
    expect(link.tabIndex).toBe(0);
    const control = element.querySelector("button")!;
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
    expect(link.title).toBe("The Witch");
    expect(link.getAttribute("aria-label")).toBe("Available on Hoopla");
    expect(link.querySelector("img")?.src).toBe(
      "moz-extension://test/hoopla.png",
    );
    expect(element.querySelectorAll(".hoopla-indicator")).toHaveLength(1);
  }
  expect(button.outerHTML).toBe(original);
  expect(tile.querySelector("button")).toBe(button);
  enter(distant);
  expect(ports).toHaveLength(2);
});

it("keeps a list match independent of the detail row when opening and closing details", async () => {
  const tile = card();
  document.body.append(tile);
  await vi.advanceTimersByTimeAsync(80);
  enter(tile);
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

it("keeps misses and errors silent across repeated intersections", async () => {
  const miss = card();
  const error = card("plank", "audiobook");
  document.body.append(miss, error);
  await vi.advanceTimersByTimeAsync(80);
  enter(miss, error);
  ports[0].respond(null);
  ports[1].fail();
  enter(miss, error);
  expect(ports).toHaveLength(2);
  expect(document.querySelector(".hoopla-indicator")).toBeNull();
  expect(observed.size).toBe(0);
});

it("cleans up removed cards and rejects stale results after reuse", async () => {
  const tile = card();
  const removed = card("plank", "audiobook");
  const distant = card("plank");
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
  expect(document.querySelector(".hoopla-indicator")).toBeNull();
  enter(tile);
  ports[2].respond("3");
  expect(tile.querySelector(".hoopla-indicator")?.getAttribute("href")).toMatch(
    /\/3$/,
  );
  tile.querySelector(".title-tile-title")!.textContent = "Another Book";
  await vi.advanceTimersByTimeAsync(80);
  expect(tile.querySelector(".hoopla-indicator")).toBeNull();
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
  enter(tile);
  ports[0].respond("456");
  await vi.advanceTimersByTimeAsync(100);
  expect(scans()).toHaveLength(1);
  queries.mockRestore();
});

it("allows a new card to retry a failed lookup while the old card remains", async () => {
  const first = card();
  document.body.append(first);
  await vi.advanceTimersByTimeAsync(80);
  enter(first);
  ports[0].fail();
  const second = card("plank");
  document.body.append(second);
  await vi.advanceTimersByTimeAsync(80);
  enter(second);
  expect(ports).toHaveLength(2);
  ports[1].respond("456");
  expect(second.querySelector(".hoopla-indicator")).not.toBeNull();
});
