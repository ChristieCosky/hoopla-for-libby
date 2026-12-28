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

export function showStatus(
  row: HTMLElement,
  status: "checking" | "missing" | "failed",
  retry?: () => void,
) {
  const button = document.createElement("button");
  button.type = "button";
  button.disabled = status === "checking";
  if (retry) {
    button.onclick = retry;
    button.title = detailLabels[status];
  }
  showAction(row, button, status);
}

export function showMatch(row: HTMLElement, titleId: string) {
  showAction(row, hooplaLink(titleId), "available");
}

function hooplaLink(titleId: string) {
  const link = document.createElement("a");
  link.href = `https://www.hoopladigital.com/title/${titleId}`;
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
  { status: keyof typeof tooltips } | { status: "available"; titleId: string };

export function createIndicator(
  result: Availability,
  title: string,
  check: () => void,
) {
  const available = result.status === "available";
  const control = available
    ? hooplaLink(result.titleId)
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
      ? `${detailLabels.available} — ${title}`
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

function createStatusIcon(status: Availability["status"]) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("title-status");
  svg.setAttribute("viewBox", "0 0 96 96");
  svg.setAttribute("aria-hidden", "true");
  // Libby's 2-unit field stroke covers the outer unit of the card.
  svg.innerHTML = `
    <rect x="18" y="25" width="60" height="46" rx="8"
          fill="${status === "available" ? "#006dc4" : "#626262"}"/>
    <path fill="white" d="M30 35a6 6 0 0 1 12 0v8h12v-8a6 6 0 0 1 12 0v26a6 6 0 0 1-12 0v-8H42v8a6 6 0 0 1-12 0z"/>
    ${statusSymbols[status]}`;
  return svg;
}

// Libby's plus spans 22 units around (23, 66), with a 3-unit stroke.
const statusSymbols = {
  available: "",
  unchecked: "",
  missing: `<g data-symbol="missing">
    <circle cx="23" cy="66" r="12" fill="#333"/>
    <path d="M16 59l14 14M30 59L16 73" stroke="white" stroke-width="3" stroke-linecap="round"/>
  </g>`,
  failed: `<g data-symbol="failed">
    <circle cx="23" cy="66" r="12" fill="#333"/>
    <path d="M23 56.5v12M23 75.5h0" stroke="white" stroke-width="3" stroke-linecap="round"/>
  </g>`,
  checking: `<g data-symbol="checking" fill="none" stroke-width="3">
    <circle cx="73" cy="66" r="10" stroke="#333"/>
    <path d="M73 56a10 10 0 1 1-10 10" stroke="white" stroke-linecap="round"/>
  </g>`,
};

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
