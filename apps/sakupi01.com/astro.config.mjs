// @ts-check
import { fileURLToPath } from "node:url";
import sitemap from "@astrojs/sitemap";
import { markdownAlternates } from "@sakupi01/agent-ready/markdown-alternates";
import { buildPagesWorker } from "@sakupi01/agent-ready/pages-worker-build";
import { origins } from "@sakupi01/layout";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: `${origins.home}/`,
  // Keep pre-v7 whitespace handling; the v7 default "jsx" drops whitespace around inline elements.
  compressHTML: true,
  integrations: [
    sitemap(),
    markdownAlternates(),
    buildPagesWorker(
      fileURLToPath(new URL("./src/worker.ts", import.meta.url))
    ),
  ],
});
