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

export function createIndicator(titleId: string, title: string) {
  const link = hooplaLink(titleId);
  link.className = "hoopla-indicator";
  link.title = title;
  link.setAttribute("aria-label", "Available on Hoopla");
  const image = document.createElement("img");
  image.alt = "";
  image.src = browser.runtime.getURL("hoopla.png");
  link.append(image);
  link.addEventListener("click", (event) => event.stopPropagation());
  return link;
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
