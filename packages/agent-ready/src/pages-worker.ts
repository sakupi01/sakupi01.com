import {
  markdownHeaders,
  markdownNotFound,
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
}

/**
 * Worker for Cloudflare Pages advanced mode, run only for `.md` requests
 * (`_routes.json`). Everything else is served from static assets without
 * invoking it.
 *
 * Pages assets answer a missing path with the HTML 404 page, so a missing
 * Markdown file is replaced by `/404.md`. `_headers` is not applied to a
 * response that passes through a Worker, so the Markdown headers are set here.
 */
export function createPagesWorker({ origin }: PagesWorkerOptions) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const { pathname } = new URL(request.url);
      if (!pathname.endsWith(".md")) return env.ASSETS.fetch(request);

      const asset = await env.ASSETS.fetch(request);
      if (asset.status === 404) {
        return (await markdownNotFound(env.ASSETS, request)) ?? asset;
      }
      // A redirect is passed on as is; a 304 still needs the Markdown headers.
      if (asset.status >= 300 && asset.status !== 304) return asset;

      const headers = markdownHeaders(asset.headers);
      // Pages looks assets up by the decoded path, so `/privacy%2Findex.md`
      // serves `/privacy/index.md`; the canonical is decided on the same path.
      const served = decodePath(pathname);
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
    },
  };
}
