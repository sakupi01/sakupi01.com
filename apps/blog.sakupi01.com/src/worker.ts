import {
  markdownNotFound,
  wantsMarkdown,
  type Assets,
} from "@sakupi01/agent-ready/negotiation";

/**
 * Runs only for requests that match no static asset. Existing pages, their
 * Markdown siblings, feeds and images are served straight from static assets
 * and never reach this code, so traffic to them costs no Worker invocation.
 *
 * `_headers` does not apply to responses built here, so `markdownNotFound`
 * sets the Markdown 404's headers itself.
 */
interface Env {
  ASSETS: Assets;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!wantsMarkdown(request)) {
      return env.ASSETS.fetch(request);
    }
    // Without the Markdown page, the HTML 404 is still a truthful answer.
    return (
      (await markdownNotFound(env.ASSETS, request)) ?? env.ASSETS.fetch(request)
    );
  },
};
