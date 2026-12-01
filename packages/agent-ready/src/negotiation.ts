/** Must stay equal to the value in each site's _headers and robots.txt. */
export const CONTENT_SIGNAL = "ai-train=no, search=yes, ai-input=yes";

export const MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8";
export const MARKDOWN_VARY = "Accept, Accept-Encoding";
export const STRICT_TRANSPORT_SECURITY = "max-age=63072000";

const NOT_FOUND_MARKDOWN = "/404.md";

export interface Assets {
  fetch(input: Request | URL): Promise<Response>;
}

function quality(parameters: string[]): number {
  const q = parameters
    .map((parameter) => parameter.trim().toLowerCase())
    .find((parameter) => parameter.startsWith("q="));
  if (q === undefined) return 1;
  const value = Number(q.slice(2));
  return Number.isNaN(value) ? 0 : value;
}

/**
 * True when the Accept header names `text/markdown` and ranks it at least as
 * high as `text/html`. Wildcard ranges do not count, so browsers and generic
 * HTTP clients keep getting HTML.
 */
export function prefersMarkdown(accept: string | null): boolean {
  if (accept === null) return false;

  const qualities = new Map<string, number>();
  for (const range of accept.split(",")) {
    const [type = "", ...parameters] = range.split(";");
    qualities.set(type.trim().toLowerCase(), quality(parameters));
  }
  const markdown = qualities.get("text/markdown") ?? 0;
  return markdown > 0 && markdown >= (qualities.get("text/html") ?? 0);
}

/**
 * A path ending in `.md` names a Markdown file, whatever the Accept header
 * says. It also covers requests that the zone's rewrite rule turned into
 * `…/index.md`: an HTML body there would contradict the Markdown Content-Type.
 */
export function wantsMarkdown(request: Request): boolean {
  return (
    new URL(request.url).pathname.endsWith(".md") ||
    prefersMarkdown(request.headers.get("Accept"))
  );
}

/**
 * Headers that every Markdown response from a Worker carries. `_headers` does
 * not apply to responses a Worker builds, so they are set here.
 */
export function markdownHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Content-Type", MARKDOWN_CONTENT_TYPE);
  headers.set("Content-Signal", CONTENT_SIGNAL);
  headers.set("Strict-Transport-Security", STRICT_TRANSPORT_SECURITY);
  headers.set("Vary", MARKDOWN_VARY);
  return headers;
}

/**
 * The Markdown 404 built from the site's `/404.md` asset, or `null` when the
 * build did not produce one and the HTML 404 is the only truthful answer.
 */
export async function markdownNotFound(
  assets: Assets,
  request: Request
): Promise<Response | null> {
  const page = await assets.fetch(new URL(NOT_FOUND_MARKDOWN, request.url));
  if (!page.ok) return null;
  return new Response(request.method === "HEAD" ? null : page.body, {
    status: 404,
    headers: markdownHeaders({ "X-Robots-Tag": "noindex" }),
  });
}
