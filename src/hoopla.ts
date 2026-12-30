import type { CatalogTitle } from "./book";

const endpoint = "https://patron-api-gateway.hoopladigital.com/graphql";

export function hooplaTitleUrl(titleId: string) {
  return `https://www.hoopladigital.com/title/${titleId}`;
}

const query = `
query FilterSearch($criteria: SearchCriteria!, $sort: Sort) {
 search(criteria: $criteria, sort: $sort) {
 found
 hits { ...TitleListItemFragment __typename }
 aggregations { ...AggregationsFragment __typename }
 algorithm
 __typename
 }
}
fragment AggregationsFragment on Facet {
 name
 buckets { key value __typename }
 __typename
}
fragment TitleListItemFragment on Title {
 id artKey issueNumberDescription
 kind { name __typename }
 holdsPerCopy parentalAdvisory
 primaryArtist { name __typename }
 releaseDate title titleId status licenseType __typename
}`;

function parseSearch(payload: unknown) {
  const response = payload as {
    errors?: unknown;
    data?: { search?: { found: number; hits: unknown[] } };
  };
  const search = response?.data?.search;
  if (
    response?.errors ||
    !search ||
    !Number.isSafeInteger(search.found) ||
    !Array.isArray(search.hits) ||
    search.found < search.hits.length ||
    (search.found > 0 && !search.hits.length)
  ) {
    throw new Error("Invalid Hoopla search response");
  }
  const titles: CatalogTitle[] = [];
  const excluded = [];
  for (const item of search.hits) {
    const hit = item as {
      kind?: { name: string };
      primaryArtist?: { name: string };
      title: string;
      titleId: string;
    };
    const format = hit?.kind?.name;
    if (typeof format !== "string" || !format)
      throw new Error("Missing Hoopla format");
    if (format !== "EBOOK" && format !== "AUDIOBOOK") {
      excluded.push({
        format,
        title: typeof hit.title === "string" ? hit.title : null,
        author:
          typeof hit.primaryArtist?.name === "string"
            ? hit.primaryArtist.name
            : null,
        titleId: typeof hit.titleId === "string" ? hit.titleId : null,
        reasons: ["unsupported format"],
      });
      continue;
    }
    const author = hit.primaryArtist?.name;
    if (
      typeof hit.title !== "string" ||
      !hit.title.trim() ||
      typeof author !== "string" ||
      !author.trim() ||
      typeof hit.titleId !== "string" ||
      !/^\d+$/.test(hit.titleId)
    ) {
      throw new Error("Invalid Hoopla title");
    }
    titles.push({ format, author, title: hit.title, titleId: hit.titleId });
  }
  return {
    titles,
    excluded,
    found: search.found,
    returned: search.hits.length,
  };
}

export function searchRequest(title: string) {
  const criteria = {
    availability: "ALL_TITLES",
    pagination: { page: 1, pageSize: 48 },
    q: title,
  };
  return { operationName: "FilterSearch", query, variables: { criteria } };
}

export class HooplaHttpError extends Error {
  readonly status: number;
  readonly retryAfter: string | null;

  constructor(status: number, retryAfter: string | null) {
    super(`Hoopla HTTP ${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export async function searchPage(request: ReturnType<typeof searchRequest>) {
  const response = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(request),
  });
  if (!response.ok)
    throw new HooplaHttpError(
      response.status,
      response.status === 429 ? response.headers.get("Retry-After") : null,
    );
  return parseSearch(await response.json());
}

export async function searchHoopla(title: string) {
  return (await searchPage(searchRequest(title))).titles;
}
