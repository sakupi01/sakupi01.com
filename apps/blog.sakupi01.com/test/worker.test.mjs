import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/worker.ts";

const origin = "https://blog.sakupi01.com";
const notFoundHtml = "<!DOCTYPE html><title>Page not found</title>";
const notFoundMarkdown = "# Page not found\n";

const aboutHtml = "<!DOCTYPE html><title>About</title>";
const aboutMarkdown = "# About\n";

/**
 * Stands in for the static assets binding: the paths in `files` exist, and
 * any other path is the HTML 404 page with status 404.
 */
function assets(files = { "/404.md": notFoundMarkdown }) {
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
        return new globalThis.Response(body, { status: 200 });
      }
      return new globalThis.Response(notFoundHtml, {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  };
}

function request(path, headers = {}, method = "GET") {
  return new globalThis.Request(new URL(path, origin), { headers, method });
}

async function assertMarkdown404(response, expectedBody = notFoundMarkdown) {
  assert.equal(response.status, 404);
  assert.equal(
    response.headers.get("content-type"),
    "text/markdown; charset=utf-8"
  );
  assert.equal(
    response.headers.get("content-signal"),
    "ai-train=no, search=yes, ai-input=yes"
  );
  assert.equal(response.headers.get("vary"), "Accept, Accept-Encoding");
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
  assert.ok(response.headers.has("strict-transport-security"));
  assert.equal(await response.text(), expectedBody);
}

test("a client that prefers Markdown gets the Markdown 404", async () => {
  const response = await worker.fetch(
    request("/missing", { Accept: "text/markdown" }),
    { ASSETS: assets() }
  );
  await assertMarkdown404(response);
});

test("HEAD gets the same headers without a body", async () => {
  const response = await worker.fetch(
    request("/missing", { Accept: "text/markdown" }, "HEAD"),
    { ASSETS: assets() }
  );
  await assertMarkdown404(response, "");
});

test("a missing .md path is a Markdown 404 whatever the Accept header says", async () => {
  for (const headers of [
    {},
    { Accept: "text/html" },
    { Accept: "text/markdown;q=0" },
  ]) {
    const response = await worker.fetch(request("/removed/index.md", headers), {
      ASSETS: assets(),
    });
    await assertMarkdown404(response);
  }
});

test("other clients get the static 404 page untouched", async () => {
  for (const headers of [
    {},
    { Accept: "text/html" },
    { Accept: "text/html, text/markdown;q=0.5" },
  ]) {
    const binding = assets();
    const response = await worker.fetch(request("/missing", headers), {
      ASSETS: binding,
    });

    assert.equal(response.status, 404);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    assert.equal(await response.text(), notFoundHtml);
    assert.deepEqual(binding.requested, ["/missing"]);
  }
});

test("without a built 404.md the HTML 404 is returned", async () => {
  const binding = assets({});
  const response = await worker.fetch(
    request("/missing", { Accept: "text/markdown" }),
    { ASSETS: binding }
  );

  assert.equal(response.status, 404);
  assert.equal(await response.text(), notFoundHtml);
  assert.deepEqual(binding.requested, ["/404.md", "/missing"]);
});

const pages = {
  "/about/": aboutHtml,
  "/about/index.md": aboutMarkdown,
  "/404.md": notFoundMarkdown,
};

test("the negotiation file serves the page as the client ranks it", async () => {
  for (const [accept, served, body] of [
    ["text/markdown", "/about/index.md", aboutMarkdown],
    ["text/html, text/markdown", "/about/index.md", aboutMarkdown],
    ["text/html;q=0.9, text/markdown;q=0.5", "/about/", aboutHtml],
    ["text/markdown;q=0", "/about/", aboutHtml],
  ]) {
    const binding = assets(pages);
    const response = await worker.fetch(
      request("/about/index.negotiate.md", { Accept: accept }),
      { ASSETS: binding }
    );

    assert.equal(response.status, 200, accept);
    assert.equal(await response.text(), body, accept);
    assert.deepEqual(binding.requested, [served], accept);
  }
});

test("the negotiation file for a missing page is a 404 of the preferred type", async () => {
  await assertMarkdown404(
    await worker.fetch(
      request("/missing/index.negotiate.md", { Accept: "text/markdown" }),
      { ASSETS: assets(pages) }
    )
  );

  const binding = assets(pages);
  const html = await worker.fetch(
    request("/missing/index.negotiate.md", { Accept: "text/markdown;q=0" }),
    { ASSETS: binding }
  );
  assert.equal(html.status, 404);
  assert.equal(await html.text(), notFoundHtml);
  assert.deepEqual(binding.requested, ["/missing/"]);
});

test("the negotiation file without a built 404.md falls back to the HTML 404", async () => {
  const binding = assets({ "/about/": aboutHtml });
  const response = await worker.fetch(
    request("/missing/index.negotiate.md", { Accept: "text/markdown" }),
    { ASSETS: binding }
  );

  assert.equal(response.status, 404);
  assert.equal(await response.text(), notFoundHtml);
  assert.deepEqual(binding.requested, ["/missing/index.md", "/404.md"]);
});
