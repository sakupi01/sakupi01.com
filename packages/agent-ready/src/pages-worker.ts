import {
  markdownHeaders,
  markdownNotFound,
  type Assets,
} from "./negotiation.ts";

interface Env {
  ASSETS: Assets;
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
      if (asset.status >= 300 && asset.status !== 304) return asset;

      const headers = markdownHeaders(asset.headers);
      // A page's Markdown is indexable only through the HTML URL it mirrors.
      if (pathname.endsWith("/index.md")) {
        const page = pathname.slice(0, -"index.md".length);
        headers.set("Link", `<${origin}${page}>; rel="canonical"`);
      } else if (pathname === "/404.md") {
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
