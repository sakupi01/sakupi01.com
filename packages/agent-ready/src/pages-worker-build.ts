import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AstroIntegration } from "astro";
import { build } from "esbuild";

/**
 * Bundles a Worker entry into `dist/_worker.js`, the file Cloudflare Pages
 * reads in advanced mode. Pages takes a single self-contained module, so the
 * entry's imports are inlined.
 */
export function buildPagesWorker(entry: string): AstroIntegration {
  return {
    name: "build-pages-worker",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const outfile = path.join(fileURLToPath(dir), "_worker.js");
        await build({
          entryPoints: [entry],
          outfile,
          bundle: true,
          format: "esm",
          target: "es2022",
          logLevel: "warning",
        });
        logger.info(`Wrote ${path.basename(outfile)}.`);
      },
    },
  };
}
