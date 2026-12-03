import {
  markdownHeaders,
  markdownNotFound,
  negotiation,
  requestFor,
  sharedHeaders,
  type Assets,
} from "./negotiation.ts";

interface Env {
  ASSETS: Assets;
}

function decodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

export interface PagesWorkerOptions {
  /** Origin of the HTML pages, without a trailing slash. */
  origin: string;
  /**
   * Headers that `_headers` gives a page's HTML beyond the shared ones, keyed
   * by the page's path. They are set again on the HTML this Worker serves.
   */
  pageHeaders?: Record<string, HeadersInit>;
}

async function serveMarkdown(
  request: Request,
  env: Env,
  origin: string
): Promise<Response> {
  const asset = await env.ASSETS.fetch(request);
  if (asset.status === 404) {
    return (await markdownNotFound(env.ASSETS, request)) ?? asset;
  }
  // A redirect is passed on as is; a 304 still needs the Markdown headers.
  if (asset.status >= 300 && asset.status !== 304) return asset;

  const headers = markdownHeaders(asset.headers);
  // Pages looks assets up by the decoded path, so `/privacy%2Findex.md`
  // serves `/privacy/index.md`; the canonical is decided on the same path.
  const served = decodePath(new URL(request.url).pathname);
  // A page's Markdown is indexable only through the HTML URL it mirrors.
  // A path such as `//host/index.md` would resolve to another origin, so
  // only a canonical on this site's origin is accepted.
  const canonical = served?.endsWith("/index.md")
    ? new URL(served.slice(0, -"index.md".length), origin)
    : undefined;
  if (canonical?.origin === new URL(origin).origin) {
    headers.set("Link", `<${canonical.href}>; rel="canonical"`);
  } else {
    headers.set("X-Robots-Tag", "noindex");
  }
  return new Response(asset.body, {
    status: asset.status,
    statusText: asset.statusText,
    headers,
  });
}

/**
 * Worker for Cloudflare Pages advanced mode, run only for `.md` requests
 * (`_routes.json`). Everything else is served from static assets without
 * invoking it.
 *
 * The zone's rewrite rule sends a page request whose Accept header contains
 * `text/markdown` to the page's negotiation file, which also ends in `.md`.
 * It is answered with the page's Markdown or HTML, by q-value.
 *
 * Pages assets answer a missing path with the HTML 404 page, so a missing
 * Markdown file is replaced by `/404.md`. `_headers` is not applied to a
 * response that passes through a Worker, so the shared headers are set here.
 */
export function createPagesWorker({
  origin,
  pageHeaders = {},
}: PagesWorkerOptions) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const negotiated = negotiation(request);
      if (negotiated !== null) {
        const moved = requestFor(request, negotiated.path);
        if (negotiated.markdown) return serveMarkdown(moved, env, origin);

        const page = await env.ASSETS.fetch(moved);
        const headers = sharedHeaders(page.headers);
        const own = pageHeaders[negotiated.page];
        if (page.ok && own !== undefined) {
          for (const [name, value] of new Headers(own)) {
            headers.set(name, value);
          }
        }
        return new Response(page.body, {
          status: page.status,
          statusText: page.statusText,
          headers,
        });
      }

      if (!new URL(request.url).pathname.endsWith(".md")) {
        return env.ASSETS.fetch(request);
      }
      return serveMarkdown(request, env, origin);
    },
  };
}
