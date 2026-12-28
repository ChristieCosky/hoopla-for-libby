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
  const image = document.createElement("img");
  image.alt = "";
  image.src = browser.runtime.getURL(
    available ? "hoopla.png" : "hoopla-inactive.png",
  );
  control.append(image);
  control.addEventListener("click", (event) => event.stopPropagation());
  return control;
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
