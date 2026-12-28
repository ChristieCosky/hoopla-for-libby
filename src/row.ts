export function createRow() {
  const row = document.createElement("li");
  row.className = "title-actions-item hoopla-lookup";
  row.setAttribute("aria-live", "polite");
  row.setAttribute("aria-atomic", "true");
  return row;
}

export function showStatus(
  row: HTMLElement,
  status: "Checking…" | "Not Found" | "Lookup failed",
  retry?: () => void,
) {
  const button = document.createElement("button");
  button.type = "button";
  button.disabled = !retry;
  if (retry) {
    button.onclick = retry;
    button.title = "Retry Hoopla lookup";
    button.setAttribute("aria-label", "Hoopla lookup failed. Retry");
  }
  showAction(row, button, status);
}

export function showMatch(row: HTMLElement, titleId: string) {
  showAction(row, hooplaLink(titleId), "Available");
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
      ? `Available on Hoopla — ${title}`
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
  // Libby's plus spans 22 units around (23, 66), with a 3-unit stroke.
  svg.innerHTML = `
    <rect x="17" y="24" width="62" height="48" rx="9"
          fill="${status === "available" ? "#006dc4" : "#626262"}"/>
    <path fill="white" d="M30 35a6 6 0 0 1 12 0v8h12v-8a6 6 0 0 1 12 0v26a6 6 0 0 1-12 0v-8H42v8a6 6 0 0 1-12 0z"/>
    <g fill="none" stroke="white" stroke-width="3" stroke-linecap="round">
      <g data-symbol="missing">
        <circle cx="23" cy="66" r="12" fill="#333" stroke="none"/>
        <path d="M16 59l14 14M30 59L16 73"/>
      </g>
      <g data-symbol="failed">
        <circle cx="23" cy="66" r="12" fill="#333" stroke="none"/>
        <path d="M23 56.5v12M23 75.5h0"/>
      </g>
      <g data-symbol="checking">
        <circle cx="73" cy="66" r="10" stroke="#333"/>
        <path d="M73 56a10 10 0 1 1-10 10"/>
      </g>
    </g>`;
  for (const symbol of svg.querySelectorAll<SVGGElement>("[data-symbol]")) {
    if (symbol.dataset.symbol !== status)
      symbol.setAttribute("display", "none");
  }
  return svg;
}

function showAction(row: HTMLElement, action: HTMLElement, status: string) {
  action.className = "halo";
  const label = document.createElement("span");
  label.textContent = "Hoopla";
  const result = document.createElement("span");
  result.textContent = status;
  action.append(label, result);
  row.replaceChildren(action);
}
