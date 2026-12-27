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
  const link = document.createElement("a");
  link.href = `https://www.hoopladigital.com/title/${titleId}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  showAction(row, link, "Available");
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
