import {
  markdownNotFound,
  negotiation,
  requestFor,
  wantsMarkdown,
  type Assets,
} from "@sakupi01/agent-ready/negotiation";

/**
 * Runs only for requests that match no static asset. Requests for existing
 * pages, their Markdown siblings, feeds and images are served straight from
 * static assets and cost no Worker invocation, unless the zone's rewrite rule
 * turned them into a negotiation file.
 *
 * Two kinds of request arrive here:
 * - The zone's rewrite rule sends a page request whose Accept header contains
 *   `text/markdown` to the page's negotiation file. The page's HTML or
 *   Markdown is served from the assets, which apply `_headers` by the path
 *   they are asked for.
 * - A path with no asset. `_headers` does not apply to responses built here,
 *   so `markdownNotFound` sets the Markdown 404's headers itself.
 *
 * Browser navigations reach this code too only because `wrangler.json` sets
 * `assets_navigation_has_no_effect`; without it, the assets answer a
 * navigation to a missing path, such as a negotiation file, with the 404 page.
 */
interface Env {
  ASSETS: Assets;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const negotiated = negotiation(request);
    if (negotiated !== null) {
      const page = await env.ASSETS.fetch(requestFor(request, negotiated.path));
      if (page.status !== 404 || !negotiated.markdown) return page;
      return (await markdownNotFound(env.ASSETS, request)) ?? page;
    }

    if (!wantsMarkdown(request)) {
      return env.ASSETS.fetch(request);
    }
    // Without the Markdown page, the HTML 404 is still a truthful answer.
    return (
      (await markdownNotFound(env.ASSETS, request)) ?? env.ASSETS.fetch(request)
    );
  },
};
