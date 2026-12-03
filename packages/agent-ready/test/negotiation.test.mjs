import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTENT_SIGNAL,
  markdownNotFound,
  negotiation,
  prefersMarkdown,
  requestFor,
  sharedHeaders,
  wantsMarkdown,
} from "../src/negotiation.ts";
import { markdownAlternateUrl } from "../src/markdown-alternate-url.ts";
import { person } from "../src/structured-data.ts";

const origin = "https://example.com";

function assets(responses) {
  return {
    async fetch(input) {
      const url = new URL(
        input instanceof globalThis.Request ? input.url : input
      );
      return (
        responses[url.pathname] ?? new globalThis.Response("", { status: 404 })
      );
    },
  };
}

test("media types are compared by name and quality", () => {
  assert.equal(prefersMarkdown("text/markdown"), true);
  assert.equal(prefersMarkdown("text/markdown, text/html;q=0.9"), true);
  assert.equal(prefersMarkdown("TEXT/Markdown; q=0.8, text/html;q=0.8"), true);
  assert.equal(prefersMarkdown("text/html, text/markdown;q=0.5"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0"), false);
  assert.equal(prefersMarkdown("text/html,application/xhtml+xml"), false);
  assert.equal(prefersMarkdown("*/*"), false);
  assert.equal(prefersMarkdown(""), false);
  assert.equal(prefersMarkdown(null), false);
});

test("wildcards rank HTML but never Markdown", () => {
  assert.equal(prefersMarkdown("text/markdown, */*"), true);
  assert.equal(prefersMarkdown("text/markdown;q=0.8, */*;q=0.5"), true);
  assert.equal(prefersMarkdown("text/markdown;q=0.5, */*;q=0.8"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0.5, text/*"), false);
  // The most specific range decides HTML's quality.
  assert.equal(
    prefersMarkdown("text/markdown;q=0.5, text/html;q=0.1, */*"),
    true
  );
  assert.equal(prefersMarkdown("text/markdown;q=0.5, text/*;q=0.1, */*"), true);
  assert.equal(prefersMarkdown("text/*, */*"), false);
});

test("a .md path wants Markdown whatever the Accept header says", () => {
  const request = (path, headers = {}) =>
    new globalThis.Request(new URL(path, origin), { headers });

  assert.equal(wantsMarkdown(request("/a/index.md")), true);
  assert.equal(
    wantsMarkdown(request("/a/index.md", { Accept: "text/html" })),
    true
  );
  assert.equal(wantsMarkdown(request("/a/")), false);
  assert.equal(
    wantsMarkdown(request("/a/", { Accept: "text/markdown" })),
    true
  );
});

test("the negotiation file names the page and compares q-values", () => {
  const request = (path, accept) =>
    new globalThis.Request(new URL(path, origin), {
      headers: accept === undefined ? {} : { Accept: accept },
    });

  // The file name must match the rewrite rule in apps/blog.sakupi01.com/README.md.
  assert.deepEqual(
    negotiation(request("/index.negotiate.md", "text/markdown")),
    { page: "/", markdown: true, path: "/index.md" }
  );
  assert.deepEqual(
    negotiation(
      request("/a/b/index.negotiate.md", "text/html;q=0.9, text/markdown;q=0.5")
    ),
    { page: "/a/b/", markdown: false, path: "/a/b/" }
  );
  assert.deepEqual(negotiation(request("/a/index.negotiate.md")), {
    page: "/a/",
    markdown: false,
    path: "/a/",
  });
  assert.equal(negotiation(request("/a/index.md", "text/markdown")), null);
  assert.equal(negotiation(request("/a/xindex.negotiate.md")), null);
});

test("a request moved to another path keeps its method and headers", () => {
  const moved = requestFor(
    new globalThis.Request(new URL("/a/index.negotiate.md?x=1", origin), {
      method: "HEAD",
      headers: { Accept: "text/markdown", "If-None-Match": '"abc"' },
    }),
    "/a/index.md"
  );

  assert.equal(moved.url, `${origin}/a/index.md?x=1`);
  assert.equal(moved.method, "HEAD");
  assert.equal(moved.headers.get("accept"), "text/markdown");
  assert.equal(moved.headers.get("if-none-match"), '"abc"');
});

test("the shared headers are set on every response a Worker builds", () => {
  const headers = sharedHeaders({ ETag: '"abc"', Vary: "Origin" });

  assert.equal(headers.get("content-signal"), CONTENT_SIGNAL);
  assert.equal(headers.get("vary"), "Accept, Accept-Encoding");
  assert.ok(headers.has("strict-transport-security"));
  assert.equal(headers.get("etag"), '"abc"');
  assert.equal(headers.has("content-type"), false);
});

test("the Markdown 404 is null without a built 404.md", async () => {
  const request = new globalThis.Request(new URL("/x", origin));
  assert.equal(await markdownNotFound(assets({}), request), null);
});

test("the Markdown 404 carries the shared headers", async () => {
  const request = new globalThis.Request(new URL("/x", origin));
  const response = await markdownNotFound(
    assets({ "/404.md": new globalThis.Response("# gone\n") }),
    request
  );

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("content-signal"), CONTENT_SIGNAL);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
  assert.equal(await response.text(), "# gone\n");
});

test("the Markdown alternate sits next to the page", () => {
  assert.equal(
    markdownAlternateUrl("/a/b/", "https://example.com"),
    "https://example.com/a/b/index.md"
  );
  assert.equal(
    markdownAlternateUrl("/a", "https://example.com/"),
    "https://example.com/a/index.md"
  );
});

test("the shared Person keeps its identifier and drops the e-mail link", () => {
  assert.equal(person["@id"], "https://sakupi01.com/#person");
  assert.equal(person.email, "mailto:saku@email.sakupi01.com");
  assert.ok(person.sameAs.includes("https://github.com/sakupi01"));
  assert.ok(person.sameAs.includes("https://www.linkedin.com/in/sakupi01"));
  assert.ok(person.sameAs.every((url) => url.startsWith("https://")));
});
