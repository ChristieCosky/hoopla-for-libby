// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readDetail } from "../src/libby";

const sendMessage = vi.fn();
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
  vi.useFakeTimers();
  vi.stubGlobal("browser", { runtime: { sendMessage } });
  vi.stubGlobal("IntersectionObserver", class {});
  display();
});
afterEach(() => {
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

it("tracks navigation, ignores stale responses and retries only on demand", async () => {
  const first = Promise.withResolvers<string>();
  sendMessage
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce("19769978")
    .mockResolvedValueOnce("12345")
    .mockResolvedValueOnce(null);
  await import("../src/content");
  const row = () => document.querySelector(".hoopla-lookup");
  expect(row()?.querySelector("button")?.disabled).toBe(true);
  expect(row()?.textContent).toContain("Checking");
  expect(row()?.previousElementSibling?.textContent).toBe("Borrow");
  expect(row()?.nextElementSibling?.textContent).toBe("Read Sample");
  document.body.append(document.createElement("div"));
  await vi.advanceTimersByTimeAsync(200);
  expect(sendMessage).toHaveBeenCalledTimes(1);
  display(true);
  first.resolve("123");
  await vi.advanceTimersByTimeAsync(200);
  expect(row()?.textContent).toContain("Lookup failed");
  expect(row()?.previousElementSibling?.textContent).toBe("Place Hold");
  expect(sendMessage).toHaveBeenCalledTimes(2);
  row()?.querySelector("button")?.click();
  await vi.advanceTimersByTimeAsync(200);
  expect(row()?.querySelector("a")?.href).toBe(
    "https://www.hoopladigital.com/title/19769978",
  );
  expect(row()?.querySelector("a")?.target).toBe("_blank");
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
  expect(row()?.textContent).toContain("Available");
  expect(document.querySelectorAll(".hoopla-lookup")).toHaveLength(1);
  display();
  await vi.advanceTimersByTimeAsync(200);
  expect(row()?.textContent).toContain("Not Found");
  expect(row()?.querySelector("button")?.disabled).toBe(true);
  document
    .querySelector(".view-train-car")
    ?.setAttribute("aria-hidden", "true");
  await vi.advanceTimersByTimeAsync(200);
  expect(row()).toBeNull();
});
