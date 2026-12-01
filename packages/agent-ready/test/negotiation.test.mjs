import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTENT_SIGNAL,
  markdownNotFound,
  prefersMarkdown,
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

test("media types are compared by name and quality, ignoring wildcards", () => {
  assert.equal(prefersMarkdown("text/markdown"), true);
  assert.equal(prefersMarkdown("text/markdown, text/html;q=0.9"), true);
  assert.equal(prefersMarkdown("TEXT/Markdown; q=0.8, text/html;q=0.8"), true);
  assert.equal(prefersMarkdown("text/markdown;q=0.5, */*;q=0.8"), true);
  assert.equal(prefersMarkdown("text/html, text/markdown;q=0.5"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0"), false);
  assert.equal(prefersMarkdown("text/html,application/xhtml+xml"), false);
  assert.equal(prefersMarkdown("*/*"), false);
  assert.equal(prefersMarkdown(""), false);
  assert.equal(prefersMarkdown(null), false);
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
