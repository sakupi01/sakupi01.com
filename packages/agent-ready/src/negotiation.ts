/** Must stay equal to the value in each site's _headers and robots.txt. */
export const CONTENT_SIGNAL = "ai-train=no, search=yes, ai-input=yes";

const MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8";
const VARY = "Accept, Accept-Encoding";
const STRICT_TRANSPORT_SECURITY = "max-age=63072000";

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
 * high as `text/html`. Only a range naming `text/markdown` itself counts for
 * Markdown, so browsers and generic HTTP clients keep getting HTML. HTML takes
 * its quality from the most specific range that covers it: `text/html`, then
 * `text/*`, then the range for every type.
 */
export function prefersMarkdown(accept: string | null): boolean {
  if (accept === null) return false;

  const qualities = new Map<string, number>();
  for (const range of accept.split(",")) {
    const [type = "", ...parameters] = range.split(";");
    qualities.set(type.trim().toLowerCase(), quality(parameters));
  }
  const markdown = qualities.get("text/markdown") ?? 0;
  const html =
    qualities.get("text/html") ??
    qualities.get("text/*") ??
    qualities.get("*/*") ??
    0;
  return markdown > 0 && markdown >= html;
}

/**
 * The file name the zone's URL Rewrite Rule appends to a directory path when
 * the Accept header contains `text/markdown`. No asset has this name, so the
 * request reaches the Worker, which compares q-values: the rule itself can
 * only match a substring of the header.
 */
const NEGOTIATION_FILE = "index.negotiate.md";

export interface Negotiation {
  /** Path of the page the client asked for, ending in `/`. */
  page: string;
  /** Whether the client ranks Markdown at least as high as HTML. */
  markdown: boolean;
  /** Path of the representation to serve: the page or its `index.md`. */
  path: string;
}

/** The negotiation a rewritten request asks for, or `null` for any other. */
export function negotiation(request: Request): Negotiation | null {
  const { pathname } = new URL(request.url);
  if (!pathname.endsWith(`/${NEGOTIATION_FILE}`)) return null;
  const page = pathname.slice(0, -NEGOTIATION_FILE.length);
  const markdown = prefersMarkdown(request.headers.get("Accept"));
  return { page, markdown, path: markdown ? `${page}index.md` : page };
}

/** The same request, method and headers included, for another path. */
export function requestFor(request: Request, pathname: string): Request {
  const url = new URL(request.url);
  url.pathname = pathname;
  return new Request(url, request);
}

/**
 * A path ending in `.md` names a Markdown file, whatever the Accept header
 * says: an HTML body there would contradict the Markdown Content-Type.
 */
export function wantsMarkdown(request: Request): boolean {
  return (
    new URL(request.url).pathname.endsWith(".md") ||
    prefersMarkdown(request.headers.get("Accept"))
  );
}

/**
 * Headers that every response a Worker builds carries. `_headers` does not
 * apply to those responses, so they are set here.
 */
export function sharedHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Content-Signal", CONTENT_SIGNAL);
  headers.set("Strict-Transport-Security", STRICT_TRANSPORT_SECURITY);
  headers.set("Vary", VARY);
  return headers;
}

/** `sharedHeaders` labelled as Markdown. */
export function markdownHeaders(extra?: HeadersInit): Headers {
  const headers = sharedHeaders(extra);
  headers.set("Content-Type", MARKDOWN_CONTENT_TYPE);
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
