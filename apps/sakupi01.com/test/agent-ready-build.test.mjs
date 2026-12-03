import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const dist = new URL("../dist/", import.meta.url);
const origin = "https://sakupi01.com";
const contentSignal = "ai-train=no, search=yes, ai-input=yes";

async function readDist(path) {
  return readFile(new URL(path, dist), "utf8");
}

async function htmlPages() {
  const files = await readdir(dist, { recursive: true });
  return files.filter((file) => file.endsWith(".html"));
}

function structuredData(html) {
  const matches = [
    ...html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g
    ),
  ];
  return matches.map((match) => JSON.parse(match[1]));
}

function graphEntry(documents, type) {
  return documents
    .flatMap((document) => document["@graph"] ?? [])
    .find((entry) => entry["@type"] === type);
}

function headerRule(headers, path) {
  return (
    headers.split("\n\n").find((block) => block.startsWith(`${path}\n`)) ?? ""
  );
}

test("every HTML page has a Markdown file next to it", async () => {
  const pages = await htmlPages();
  assert.deepEqual(pages.toSorted(), [
    "404.html",
    "index.html",
    "privacy/index.html",
  ]);

  for (const page of pages) {
    const path = page.replace(/\.html$/, ".md");
    const markdown = await readDist(path);

    assert.match(markdown, /^---\ntitle: "/, path);
    assert.doesNotMatch(markdown, /<!doctype|<script|<style/i, path);
    if (page === "404.html") {
      assert.doesNotMatch(markdown, /^url: /m, path);
    } else {
      const canonical = page === "index.html" ? "/" : `/${page}`.slice(0, -10);
      assert.match(markdown, new RegExp(`^url: "${origin}${canonical}"$`, "m"));
    }
  }
});

test("every page advertises its Markdown version", async () => {
  for (const [page, href] of [
    ["index.html", `${origin}/index.md`],
    ["privacy/index.html", `${origin}/privacy/index.md`],
  ]) {
    assert.ok(
      (await readDist(page)).includes(
        `<link rel="alternate" type="text/markdown" href="${href}">`
      ),
      page
    );
  }
});

test("the home page publishes Person and WebSite structured data", async () => {
  const documents = structuredData(await readDist("index.html"));
  const person = graphEntry(documents, "Person");
  const website = graphEntry(documents, "WebSite");

  assert.equal(person["@id"], `${origin}/#person`);
  assert.equal(person.name, "saku");
  assert.equal(person.url, `${origin}/`);
  assert.ok(person.sameAs.includes("https://github.com/sakupi01"));
  assert.ok(person.sameAs.includes("https://www.linkedin.com/in/sakupi01"));
  assert.ok(person.sameAs.every((url) => url.startsWith("https://")));
  assert.equal(website.url, `${origin}/`);
  assert.equal(website.author["@id"], person["@id"]);
});

test("the Markdown 404 offers absolute recovery links", async () => {
  const markdown = await readDist("404.md");
  assert.match(markdown, /^# Page not found$/m);
  assert.match(markdown, new RegExp(`\\]\\(${origin}/\\)`));
  assert.match(markdown, new RegExp(`\\]\\(${origin}/llms\\.txt\\)`));
});

test("only .md requests run the Pages worker", async () => {
  const routes = JSON.parse(await readDist("_routes.json"));
  assert.deepEqual(routes, { version: 1, include: ["/*.md"], exclude: [] });

  const worker = await readDist("_worker.js");
  assert.match(worker, /export\s*\{[^}]*\bas default\b/);
  // One self-contained module: Pages does not resolve imports.
  assert.doesNotMatch(worker, /^import\s/m);
});

test("robots, static headers, llms.txt and the worker declare one content policy", async () => {
  const robots = await readDist("robots.txt");
  const headers = await readDist("_headers");
  const worker = await readDist("_worker.js");

  assert.ok(robots.includes(`Content-Signal: ${contentSignal}`));
  assert.match(robots, /User-agent: __usage_ai-training\s+Disallow: \//);
  assert.match(robots, /^User-agent: Google-Extended\nAllow: \/$/m);
  assert.match(
    robots,
    new RegExp(`^Sitemap: ${origin}/sitemap-index.xml$`, "m")
  );
  assert.ok(
    headerRule(headers, "/*").includes(`Content-Signal: ${contentSignal}`)
  );
  assert.ok(worker.includes(`"${contentSignal}"`));
  await readDist("sitemap-index.xml");
});

test("static headers describe each representation", async () => {
  const headers = await readDist("_headers");
  const everything = headerRule(headers, "/*");
  const link = headerRule(headers, "/").match(/^ {2}Link: (.+)$/m)?.[1] ?? "";

  assert.match(everything, /^ {2}Vary: Accept, Accept-Encoding$/m);
  assert.match(everything, /^ {2}Strict-Transport-Security: max-age=\d+$/m);
  assert.match(
    headerRule(headers, "/llms.txt"),
    /^ {2}Content-Type: text\/plain; charset=utf-8$/m
  );
  assert.match(link, /<\/llms\.txt>; rel="describedby"/);
  assert.match(link, /<\/index\.md>; rel="alternate"; type="text\/markdown"/);
  // `.md` responses pass through the worker, which ignores `_headers`.
  assert.doesNotMatch(headers, /^\/.*\.md$/m);
});

test("the worker gives negotiated HTML the Link that _headers gives the page", async () => {
  const headers = await readDist("_headers");
  const link = headerRule(headers, "/").match(/^ {2}Link: (.+)$/m)?.[1];
  const { default: worker } = await import(new URL("_worker.js", dist));
  const response = await worker.fetch(
    new globalThis.Request(`${origin}/index.negotiate.md`, {
      headers: { Accept: "text/html, text/markdown;q=0.5" },
    }),
    {
      ASSETS: {
        fetch: async () => new globalThis.Response("<!DOCTYPE html>"),
      },
    }
  );

  assert.ok(link);
  assert.equal(response.headers.get("link"), link);
  assert.equal(response.headers.get("content-signal"), contentSignal);
});

test("llms.txt describes the site and its neighbours", async () => {
  const llms = await readDist("llms.txt");
  assert.match(llms, /^# saku's website/m);
  assert.match(llms, /^## When to use this site$/m);
  assert.match(llms, /Accept: text\/markdown/);
  assert.match(llms, /index\.md/);
  for (const url of [
    `${origin}/privacy/`,
    `${origin}/sitemap-index.xml`,
    "https://blog.sakupi01.com/llms.txt",
    "https://sakupi01.github.io/slides/",
    "https://studio.sakupi01.com/",
    "https://github.com/sakupi01/",
    "https://www.linkedin.com/in/sakupi01/",
  ]) {
    assert.ok(llms.includes(`](${url})`), url);
  }
  assert.doesNotMatch(llms, /mailto:/);
});
