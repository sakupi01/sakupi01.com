import { origins } from "@sakupi01/layout";

export interface RecentPost {
  title: string;
  url: string;
  /** ISO 8601 */
  date: string;
}

const RECENT_POSTS_URL = new URL(
  "recents.json",
  import.meta.env.PUBLIC_BLOG ?? `${origins.blog}/`
).href;
const FETCH_TIMEOUT_MS = 10_000;

function isRecentPost(value: unknown): value is RecentPost {
  if (typeof value !== "object" || value === null) return false;
  const { title, url, date } = value as Record<string, unknown>;
  return (
    typeof title === "string" &&
    typeof url === "string" &&
    typeof date === "string" &&
    !Number.isNaN(new Date(date).getTime())
  );
}

/**
 * Fetched at build time from the blog's `recents.json`. Throws, failing the
 * build, when the list cannot be read: a home page published without it
 * would stay that way until the next build. The dev server logs the error
 * and shows no posts instead, so the page can be worked on offline.
 */
export async function fetchRecentPosts(): Promise<RecentPost[]> {
  if (!import.meta.env.DEV) return loadRecentPosts();
  try {
    return await loadRecentPosts();
  } catch (error) {
    console.error("Error fetching recent posts:", error);
    return [];
  }
}

async function loadRecentPosts(): Promise<RecentPost[]> {
  const response = await fetch(RECENT_POSTS_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${RECENT_POSTS_URL} responded ${response.status}`);
  }
  const items: unknown = await response.json();
  if (!Array.isArray(items) || !items.every(isRecentPost)) {
    throw new Error(`${RECENT_POSTS_URL} returned an unexpected shape`);
  }
  return items;
}

/** "Sep 30, 2026". The blog's dates are UTC midnights, so the day is read in UTC. */
export function formatPostDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
}
