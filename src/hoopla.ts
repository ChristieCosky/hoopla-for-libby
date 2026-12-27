import type { CatalogTitle } from "./book";

const endpoint = "https://patron-api-gateway.hoopladigital.com/graphql";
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

function parseSearch(payload: unknown): CatalogTitle[] {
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
    if (format !== "EBOOK" && format !== "AUDIOBOOK") continue;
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
  return titles;
}

export async function searchHoopla(title: string) {
  const criteria = {
    availability: "ALL_TITLES",
    pagination: { page: 1, pageSize: 48 },
    q: title,
  };
  const response = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      operationName: "FilterSearch",
      query,
      variables: { criteria },
    }),
  });
  if (!response.ok) throw new Error(`Hoopla HTTP ${response.status}`);
  return parseSearch(await response.json());
}

export async function readEbookPage(
  titleId: string,
): Promise<CatalogTitle | null> {
  const response = await fetch(
    `https://www.hoopladigital.com/title/${titleId}`,
    {
      credentials: "omit",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Hoopla HTTP ${response.status}`);
  const page = new DOMParser().parseFromString(
    await response.text(),
    "text/html",
  );
  for (const script of page.querySelectorAll(
    'script[type="application/ld+json"]',
  )) {
    const data = JSON.parse(script.textContent ?? "");
    if (data?.["@type"] !== "Book") continue;
    if (
      data.bookFormat !== "https://schema.org/EBook" ||
      typeof data.name !== "string" ||
      !Array.isArray(data.author) ||
      data.author.length !== 1 ||
      typeof data.author[0]?.name !== "string" ||
      typeof data.url !== "string" ||
      !data.url.startsWith("https://www.hoopladigital.com/ebook/") ||
      !data.url.endsWith(`/${titleId}`)
    )
      return null;
    return {
      titleId,
      title: data.name,
      author: data.author[0].name,
      format: "EBOOK",
    };
  }
  return null;
}
