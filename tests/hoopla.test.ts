import { afterEach, expect, it, vi } from "vitest";
import { searchHoopla } from "../src/hoopla";

const hit = {
  title: "The Calamity Club",
  titleId: "19769978",
  kind: { name: "AUDIOBOOK" },
  primaryArtist: { name: "Kathryn Stockett" },
};
const response = {
  data: { search: { found: 2, hits: [hit, { kind: { name: "MUSIC" } }] } },
};
const fetchMock = vi.fn<typeof fetch>();
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it("posts an anonymous FilterSearch and extracts book fields", async () => {
  vi.stubGlobal("fetch", fetchMock.mockResolvedValue(Response.json(response)));
  expect(await searchHoopla(hit.title)).toEqual([
    {
      title: hit.title,
      titleId: hit.titleId,
      format: "AUDIOBOOK",
      author: "Kathryn Stockett",
    },
  ]);
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe("https://patron-api-gateway.hoopladigital.com/graphql");
  expect(options).toMatchObject({
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
  });
  expect(JSON.parse(String(options?.body))).toMatchObject({
    operationName: "FilterSearch",
    variables: {
      criteria: {
        availability: "ALL_TITLES",
        pagination: { page: 1, pageSize: 48 },
        q: hit.title,
      },
    },
  });
});

it.each([
  ["HTTP error", new Response(null, { status: 503 })],
  [
    "GraphQL errors",
    Response.json({ ...response, errors: [{ message: "error" }] }),
  ],
  ["invalid JSON", new Response("invalid")],
  ["missing search", Response.json({ data: {} })],
  ["missing hits", Response.json({ data: { search: { found: 0 } } })],
  [
    "missing author",
    Response.json({
      data: { search: { found: 1, hits: [{ ...hit, primaryArtist: null }] } },
    }),
  ],
  [
    "unsafe ID",
    Response.json({
      data: { search: { found: 1, hits: [{ ...hit, titleId: "../" }] } },
    }),
  ],
] as const)("rejects %s", async (_, reply) => {
  vi.stubGlobal("fetch", fetchMock.mockResolvedValue(reply));
  await expect(searchHoopla(hit.title)).rejects.toThrow();
});

it("propagates network failures", async () => {
  vi.stubGlobal("fetch", fetchMock.mockRejectedValue(new TypeError("Offline")));
  await expect(searchHoopla(hit.title)).rejects.toThrow("Offline");
});

it("aborts a stalled request", async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const timer = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => timeout(5));
  vi.stubGlobal(
    "fetch",
    fetchMock.mockImplementation(
      async (_, options) =>
        new Promise((_, reject) => {
          const signal = options?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    ),
  );
  try {
    await expect(searchHoopla(hit.title)).rejects.toMatchObject({
      name: "TimeoutError",
    });
  } finally {
    timer.mockRestore();
  }
});
