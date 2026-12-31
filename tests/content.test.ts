// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readDetail } from "../src/libby";

const sendMessage = vi.fn();
const NativeObserver = MutationObserver;
let observer: MutationObserver;
function display(audio = false, notify = false) {
  const primary = notify
    ? '<button class="halo" role="button" type="button"><span role="text">Notify Me</span></button>'
    : `<a class="halo" href="/123/request"><span role="text">${audio ? "Place Hold" : "Borrow"}</span></a>`;
  document.body.innerHTML = `<div class="view-train-car"><div class="screen-title-details">
 <div class="screen-title-details-attribution">${audio ? "Kathryn Stockett" : "William B. Irvine"}</div>
 <h1 class="screen-title-details-title">${audio ? "The Calamity Club" : "A Guide to the Good Life"}</h1>
 <div class="screen-title-details-jacket"><div class="cover-box data-format_${audio ? "audiobook" : "book"}"></div></div>
 <ul class="title-details-actions-list">
 <li class="title-actions-item">${primary}</li>
 <li class="title-actions-item"><button>${audio ? "Play" : "Read"} Sample</button></li>
 <li class="title-actions-item"><button>Save</button></li></ul></div></div>`;
}

beforeEach(() => {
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
  vi.stubGlobal("browser", { runtime: { sendMessage } });
  vi.stubGlobal("IntersectionObserver", class {});
  display();
});
afterEach(() => {
  observer?.disconnect();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sendMessage.mockReset();
});

it("reads ebook and audiobook metadata and the primary action", () => {
  expect(readDetail()?.book).toEqual({
    title: "A Guide to the Good Life",
    author: "William B. Irvine",
    format: "EBOOK",
  });
  expect(readDetail()?.anchor.textContent).toBe("Borrow");
  display(true);
  expect(readDetail()?.book).toEqual({
    title: "The Calamity Club",
    author: "Kathryn Stockett",
    format: "AUDIOBOOK",
  });
  expect(readDetail()?.anchor.textContent).toBe("Place Hold");
});

function expectStatus(status: string, accessibleLabel: string) {
  const row = document.querySelector(".hoopla-lookup")!;
  expect(row.getAttribute("aria-live")).toBe("polite");
  expect(row.getAttribute("aria-atomic")).toBe("true");
  const action = row.querySelector<HTMLElement>(".halo")!;
  expect(action.getAttribute("aria-label")).toBe(accessibleLabel);
  expect(action.firstElementChild?.textContent).toBe("Hoopla");
  expect(action.textContent?.trim()).toBe("Hoopla");
  const svg = action.querySelector("svg")!;
  expect(action.lastElementChild).toBe(svg);
  expect(svg.getAttribute("aria-hidden")).toBe("true");
  expect(svg.hasAttribute("tabindex")).toBe(false);
  expect(svg.getAttribute("viewBox")).toBe("0 0 96 96");
  expect(svg.querySelector("rect")?.getAttribute("fill")).toBe(
    status === "available" ? "#006dc4" : "#626262",
  );
  expect(svg.querySelector("[data-symbol]")?.getAttribute("data-symbol")).toBe(
    status === "available" ? undefined : status,
  );
  if (status !== "checking") expect(action.tabIndex).toBe(0);
}

it("shows a retryable rate-limit message on details", async () => {
  vi.resetModules();
  sendMessage
    .mockResolvedValueOnce({ rateLimited: true })
    .mockResolvedValueOnce(null);
  await import("../src/content");
  await vi.advanceTimersByTimeAsync(0);
  const button = document.querySelector<HTMLButtonElement>(
    ".hoopla-lookup button",
  )!;
  expect(button.title).toContain("temporarily rate limiting");
  expect(button.disabled).toBe(false);
  expect(sendMessage).toHaveBeenCalledOnce();
  button.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(sendMessage).toHaveBeenCalledTimes(2);
  document.body.replaceChildren();
});

it("tracks navigation, ignores stale responses and retries only on demand", async () => {
  vi.resetModules();
  const first = Promise.withResolvers<object>();
  sendMessage
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({
      titleId: "19769978",
      formats: ["EBOOK", "AUDIOBOOK"],
    })
    .mockResolvedValueOnce({ titleId: "12345", formats: ["AUDIOBOOK"] })
    .mockResolvedValueOnce(null);
  await import("../src/content");
  const row = () => document.querySelector(".hoopla-lookup");
  expect(row()?.querySelector("button")?.disabled).toBe(true);
  expectStatus("checking", "Checking Hoopla availability");
  row()?.querySelector("button")?.click();
  expect(row()?.previousElementSibling?.textContent).toBe("Borrow");
  expect(row()?.nextElementSibling?.textContent).toBe("Read Sample");
  document.body.append(document.createElement("div"));
  await vi.advanceTimersByTimeAsync(200);
  expect(sendMessage).toHaveBeenCalledTimes(1);
  display(true);
  first.resolve({ titleId: "123", formats: ["EBOOK"] });
  await vi.advanceTimersByTimeAsync(200);
  expectStatus("failed", "Hoopla lookup failed. Click to retry");
  expect(row()?.previousElementSibling?.textContent).toBe("Place Hold");
  expect(sendMessage).toHaveBeenCalledTimes(2);
  row()?.querySelector("button")?.click();
  await vi.advanceTimersByTimeAsync(200);
  expect(row()?.querySelector("a")?.href).toBe(
    "https://www.hoopladigital.com/title/19769978",
  );
  expect(row()?.querySelector("a")?.title).toBe(
    "Available on Hoopla (ebook and audiobook)",
  );
  expect(row()?.querySelector("a")?.target).toBe("_blank");
  expect(row()?.querySelector("a")?.rel).toBe("noopener noreferrer");
  expect(document.querySelectorAll(".hoopla-lookup")).toHaveLength(1);
  display(false, true);
  document.querySelector("h1")!.textContent = "The Happiness\u00a0Trap";
  document.querySelector(".screen-title-details-attribution")!.textContent =
    "Russ Harris";
  await vi.advanceTimersByTimeAsync(200);
  expect(sendMessage).toHaveBeenLastCalledWith({
    title: "The Happiness\u00a0Trap",
    author: "Russ Harris",
    format: "EBOOK",
  });
  expect(row()?.previousElementSibling?.textContent).toBe("Notify Me");
  expect(row()?.nextElementSibling?.textContent).toBe("Read Sample");
  expectStatus("available", "Available on Hoopla (audiobook)");
  expect(document.querySelectorAll(".hoopla-lookup")).toHaveLength(1);
  display();
  await vi.advanceTimersByTimeAsync(200);
  expectStatus("missing", "Not found on Hoopla. Click to recheck");
  expect(row()?.querySelector("button")?.disabled).toBe(false);
  sendMessage
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ titleId: "456", formats: ["EBOOK"] });
  row()?.querySelector("button")?.click();
  expect(sendMessage).toHaveBeenLastCalledWith({ retry: readDetail()?.book });
  expect(row()?.querySelector("button")?.disabled).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expectStatus("failed", "Hoopla lookup failed. Click to retry");
  row()?.querySelector("button")?.click();
  expect(sendMessage).toHaveBeenLastCalledWith({ retry: readDetail()?.book });
  await vi.advanceTimersByTimeAsync(200);
  expect(row()?.querySelector("a")?.href).toBe(
    "https://www.hoopladigital.com/title/456",
  );
  document
    .querySelector(".view-train-car")
    ?.setAttribute("aria-hidden", "true");
  await vi.advanceTimersByTimeAsync(200);
  expect(row()).toBeNull();
});
