import { hooplaTitleUrl, type MatchLink } from "./book";

export function createRow() {
  const row = document.createElement("li");
  row.className = "title-actions-item hoopla-lookup";
  row.setAttribute("aria-live", "polite");
  row.setAttribute("aria-atomic", "true");
  return row;
}

const detailLabels = {
  available: "Available on Hoopla",
  checking: "Checking Hoopla availability",
  missing: "Not found on Hoopla. Click to recheck",
  failed: "Hoopla lookup failed. Click to retry",
};

const rateLimitLabel =
  "Hoopla is temporarily rate limiting requests. Try again later.";

export function showStatus(
  row: HTMLElement,
  status: "checking" | "missing" | "failed",
  retry?: () => void,
  rateLimited = false,
) {
  const button = document.createElement("button");
  button.type = "button";
  button.disabled = status === "checking";
  if (retry) {
    button.onclick = retry;
    button.title = rateLimited ? rateLimitLabel : detailLabels[status];
  }
  showAction(row, button, status);
  if (rateLimited) button.setAttribute("aria-label", rateLimitLabel);
}

export function showMatch(row: HTMLElement, match: MatchLink) {
  const link = hooplaLink(match);
  showAction(row, link, "available");
  link.setAttribute("aria-label", link.title);
}

function hooplaLink(match: MatchLink) {
  const link = document.createElement("a");
  link.href = hooplaTitleUrl(match.titleId);
  link.dataset.formats = match.formats.join(",");
  const formats = match.formats.map((format) =>
    format === "EBOOK" ? "ebook" : "audiobook",
  );
  link.title = `${detailLabels.available} (${formats.join(" and ")})`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

const tooltips = {
  unchecked: "Check Hoopla availability",
  checking: "Checking Hoopla…",
  missing: "Not found on Hoopla — click to recheck",
  failed: "Hoopla lookup failed — click to retry",
};

export type Availability =
  | { status: keyof typeof tooltips; rateLimited?: boolean }
  | { status: "available"; match: MatchLink };

export function createIndicator(
  result: Availability,
  title: string,
  check: () => void,
) {
  const available = result.status === "available";
  const control = available
    ? hooplaLink(result.match)
    : document.createElement("button");
  if (control instanceof HTMLButtonElement) {
    control.type = "button";
    control.disabled = result.status === "checking";
    control.onclick = check;
  }
  control.className = "hoopla-indicator";
  control.dataset.status = result.status;
  control.title =
    result.status === "available"
      ? `${control.title} — ${title}`
      : result.rateLimited
        ? rateLimitLabel
        : tooltips[result.status];
  control.setAttribute(
    "aria-label",
    available ? control.title : `${control.title} — ${title}`,
  );
  if (result.status === "checking") control.setAttribute("aria-busy", "true");
  control.append(createStatusIcon(result.status));
  control.addEventListener("click", (event) => event.stopPropagation());
  return control;
}

function svgElement<Tag extends keyof SVGElementTagNameMap>(
  tag: Tag,
  attributes: Record<string, string>,
) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  return element;
}

function createStatusIcon(status: Availability["status"]) {
  const svg = svgElement("svg", {
    class: "title-status",
    viewBox: "0 0 96 96",
    "aria-hidden": "true",
  });
  // Libby's 2-unit field stroke covers the outer unit of the card.
  svg.append(
    svgElement("rect", {
      x: "18",
      y: "25",
      width: "60",
      height: "46",
      rx: "8",
      fill: status === "available" ? "#006dc4" : "#626262",
    }),
    svgElement("path", {
      fill: "white",
      d: "M30 35a6 6 0 0 1 12 0v8h12v-8a6 6 0 0 1 12 0v26a6 6 0 0 1-12 0v-8H42v8a6 6 0 0 1-12 0z",
    }),
  );
  if (status !== "available" && status !== "unchecked") {
    svg.append(createStatusSymbol(status));
  }
  return svg;
}

function createStatusSymbol(status: "checking" | "missing" | "failed") {
  const group = svgElement("g", { "data-symbol": status });
  if (status === "checking") {
    group.setAttribute("fill", "none");
    group.setAttribute("stroke-width", "3");
    group.append(
      svgElement("circle", { cx: "73", cy: "66", r: "10", stroke: "#333" }),
      svgElement("path", {
        d: "M73 56a10 10 0 1 1-10 10",
        stroke: "white",
        "stroke-linecap": "round",
      }),
    );
    return group;
  }

  // Libby's plus spans 22 units around (23, 66), with a 3-unit stroke.
  group.append(
    svgElement("circle", { cx: "23", cy: "66", r: "12", fill: "#333" }),
    svgElement("path", {
      d:
        status === "missing"
          ? "M16 59l14 14M30 59L16 73"
          : "M23 56.5v12M23 75.5h0",
      stroke: "white",
      "stroke-width": "3",
      "stroke-linecap": "round",
    }),
  );
  return group;
}

function showAction(
  row: HTMLElement,
  action: HTMLElement,
  status: keyof typeof detailLabels,
) {
  action.className = "halo";
  action.setAttribute("aria-label", detailLabels[status]);
  const label = document.createElement("span");
  label.textContent = "Hoopla";
  action.append(label, createStatusIcon(status));
  row.replaceChildren(action);
}
