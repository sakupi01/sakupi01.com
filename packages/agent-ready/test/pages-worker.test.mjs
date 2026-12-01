import assert from "node:assert/strict";
import { test } from "node:test";
import { createPagesWorker } from "../src/pages-worker.ts";

const origin = "https://example.com";
const contentSignal = "ai-train=no, search=yes, ai-input=yes";
const worker = createPagesWorker({ origin });

/**
 * Stands in for the Pages assets binding: it looks paths up decoded, and a
 * path outside `files` answers with the HTML 404 page and status 404, as Pages
 * does.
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
      const body = files[decodeURIComponent(url.pathname)];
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

test("a Markdown file that is not a page's index is not indexed", async () => {
  const response = await worker.fetch(request("/404.md"), {
    ASSETS: assets(files),
  });

  assert.equal(response.status, 200);
  assertMarkdownHeaders(response);
  assert.equal(response.headers.has("link"), false);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
});

test("an encoded path points to the page it serves, never to itself", async () => {
  for (const [path, link] of [
    ["/%70rivacy/index.md", `<${origin}/privacy/>; rel="canonical"`],
    ["/privacy%2Findex.md", `<${origin}/privacy/>; rel="canonical"`],
    ["/privacy/%69ndex.md", `<${origin}/privacy/>; rel="canonical"`],
  ]) {
    const response = await worker.fetch(request(path), {
      ASSETS: assets(files),
    });

    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("link"), link, path);
    assert.equal(response.headers.has("x-robots-tag"), false, path);
  }

  const encoded404 = await worker.fetch(request("/%34%30%34.md"), {
    ASSETS: assets(files),
  });
  assert.equal(encoded404.headers.get("x-robots-tag"), "noindex");
});

test("a path that resolves to another host never becomes the canonical", async () => {
  for (const path of ["//evil.example/index.md", "/%2Fevil.example/index.md"]) {
    // Concatenated, not resolved: `new URL("//host/…", origin)` would change
    // the host instead of keeping the double slash in the path.
    const response = await worker.fetch(new globalThis.Request(origin + path), {
      // Serve the file as if the assets had collapsed the leading slashes.
      ASSETS: { fetch: async () => new globalThis.Response("# Home\n") },
    });

    assert.equal(response.status, 200, path);
    assert.equal(response.headers.has("link"), false, path);
    assert.equal(response.headers.get("x-robots-tag"), "noindex", path);
  }
});

test("a redirect passes through, and a 304 keeps the Markdown headers", async () => {
  const redirect = await worker.fetch(request("/index.md"), {
    ASSETS: {
      fetch: async () =>
        new globalThis.Response(null, {
          status: 308,
          headers: { Location: "/elsewhere/index.md" },
        }),
    },
  });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/elsewhere/index.md");
  assert.equal(redirect.headers.has("content-signal"), false);

  const notModified = await worker.fetch(request("/index.md"), {
    ASSETS: {
      fetch: async () =>
        new globalThis.Response(null, {
          status: 304,
          headers: { ETag: '"abc"' },
        }),
    },
  });
  assert.equal(notModified.status, 304);
  assertMarkdownHeaders(notModified);
  assert.equal(notModified.headers.get("etag"), '"abc"');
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
    ASSETS: assets(files),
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
