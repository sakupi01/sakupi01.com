import assert from "node:assert/strict";
import { test } from "node:test";
import { createPagesWorker } from "../src/pages-worker.ts";

const origin = "https://example.com";
const contentSignal = "ai-train=no, search=yes, ai-input=yes";
const worker = createPagesWorker({ origin });

/**
 * Stands in for the Pages assets binding: a path outside `files` answers with
 * the HTML 404 page and status 404, as Pages does.
 */
function assets(files) {
  const requested = [];
  return {
    requested,
    async fetch(input) {
      const url = new URL(
        input instanceof globalThis.Request ? input.url : input
      );
      requested.push(url.pathname);
      const body = files[url.pathname];
      if (body !== undefined) {
        return new globalThis.Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            ETag: '"abc"',
          },
        });
      }
      return new globalThis.Response("<!DOCTYPE html><title>404</title>", {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  };
}

function request(path, headers = {}, method = "GET") {
  return new globalThis.Request(new URL(path, origin), { headers, method });
}

function assertMarkdownHeaders(response) {
  assert.equal(
    response.headers.get("content-type"),
    "text/markdown; charset=utf-8"
  );
  assert.equal(response.headers.get("content-signal"), contentSignal);
  assert.equal(response.headers.get("vary"), "Accept, Accept-Encoding");
  assert.ok(response.headers.has("strict-transport-security"));
}

async function assertMarkdown404(response, body = "# Not found\n") {
  assert.equal(response.status, 404);
  assertMarkdownHeaders(response);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
  assert.equal(await response.text(), body);
}

const files = {
  "/index.md": "# Home\n",
  "/privacy/index.md": "# Privacy\n",
  "/404.md": "# Not found\n",
};

test("an existing page's Markdown gets the worker's headers and canonical Link", async () => {
  for (const [path, page] of [
    ["/index.md", "/"],
    ["/privacy/index.md", "/privacy/"],
  ]) {
    const response = await worker.fetch(request(path), {
      ASSETS: assets(files),
    });

    assert.equal(response.status, 200);
    assertMarkdownHeaders(response);
    assert.equal(
      response.headers.get("link"),
      `<${origin}${page}>; rel="canonical"`
    );
    assert.equal(response.headers.has("x-robots-tag"), false);
    assert.equal(response.headers.get("etag"), '"abc"');
    assert.equal(await response.text(), files[path]);
  }
});

test("a Markdown file that is not a page's index has no canonical Link", async () => {
  const response = await worker.fetch(request("/404.md"), {
    ASSETS: assets(files),
  });

  assert.equal(response.status, 200);
  assertMarkdownHeaders(response);
  assert.equal(response.headers.has("link"), false);
});

test("a missing .md path is a Markdown 404 whatever the request looks like", async () => {
  for (const [path, headers] of [
    ["/nope.md", {}],
    ["/nope/index.md", { Accept: "text/html" }],
    ["/nope/index.md", { Accept: "text/markdown;q=0" }],
    [
      "/nope/index.md",
      { Accept: "text/html,*/*;q=0.8", "Sec-Fetch-Mode": "navigate" },
    ],
  ]) {
    const response = await worker.fetch(request(path, headers), {
      ASSETS: assets(files),
    });
    await assertMarkdown404(response);
  }
});

test("HEAD gets the same headers without a body", async () => {
  const missing = await worker.fetch(request("/nope.md", {}, "HEAD"), {
    ASSETS: assets(files),
  });
  await assertMarkdown404(missing, "");

  const existing = await worker.fetch(request("/index.md", {}, "HEAD"), {
    ASSETS: assets({ ...files }),
  });
  assert.equal(existing.status, 200);
  assertMarkdownHeaders(existing);
});

test("without a built 404.md the asset's own 404 is returned", async () => {
  const binding = assets({ "/index.md": "# Home\n" });
  const response = await worker.fetch(request("/nope.md"), {
    ASSETS: binding,
  });

  assert.equal(response.status, 404);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  assert.deepEqual(binding.requested, ["/nope.md", "/404.md"]);
});

test("a request outside .md passes straight to the assets", async () => {
  const binding = assets(files);
  const response = await worker.fetch(request("/missing"), {
    ASSETS: binding,
  });

  assert.equal(response.status, 404);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  assert.deepEqual(binding.requested, ["/missing"]);
});
