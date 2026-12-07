/**
 * Reads the blog and slides RSS feeds in the browser. Both hosts send
 * `access-control-allow-origin: *`, so the sheets fetch them when first
 * opened instead of baking a copy into the build.
 */

export interface FeedItem {
  title: string;
  url: string;
  date: Date | null;
  description: string;
  thumbnail: string | null;
}

/** Item elements, newest first (the blog feed lists the oldest first). */
export function parseRss(xml: string): FeedItem[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const error = doc.querySelector("parsererror");
  if (error) throw new Error(`Feed is not valid XML: ${error.textContent}`);

  const text = (item: Element, tag: string): string =>
    item.getElementsByTagName(tag)[0]?.textContent?.trim() ?? "";

  const items = [...doc.getElementsByTagName("item")].map((item) => {
    const rawDate = text(item, "pubDate");
    const date = rawDate ? new Date(rawDate) : null;
    const media = item.getElementsByTagName("media:content")[0];
    return {
      title: text(item, "title") || "Untitled",
      url: text(item, "link"),
      date: date && !Number.isNaN(date.getTime()) ? date : null,
      description: text(item, "description"),
      thumbnail: media?.getAttribute("url") || text(item, "thumbnail") || null,
    };
  });

  return items
    .filter((item) => item.url.startsWith("https://"))
    .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
}

/** A feed that has not answered by then counts as failed. */
const FETCH_TIMEOUT_MS = 10_000;

export async function fetchFeed(url: string): Promise<FeedItem[]> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return parseRss(await response.text());
}

export function formatDate(date: Date | null): string {
  if (date === null) return "";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}
