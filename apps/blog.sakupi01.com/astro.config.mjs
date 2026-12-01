import { unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import remarkEmbedder from "@remark-embedder/core";
import oembedTransformer from "@remark-embedder/transformer-oembed";
import { markdownAlternates } from "@sakupi01/agent-ready/markdown-alternates";
import { origins } from "@sakupi01/layout";
import { defineConfig } from "astro/config";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeRaw from "rehype-raw";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkBreaks from "remark-breaks";
import collapse from "remark-collapse";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import remarkToc from "remark-toc";
import { customClassName } from "./src/remark/customClassName";
import { rehypeSidenoteAnchors } from "./src/rehype/rehype-sidenote-anchors";
import {
  cacheSave,
  cache as remarkEmbedderCache,
} from "./src/remark/remark-embedder/cache";
import { handleHTML } from "./src/remark/remark-embedder/handleHTML";
import { CodeSandboxTransformer } from "./src/remark/remark-embedder/transformer";
import { remarkLinkCard } from "./src/remark/remark-link-card";
import { remarkFigureCaption } from "./src/remark/remark-figure-caption";

const cache = remarkEmbedderCache(".cache/remark-embedder.json");

// `check:typecheck` sets this so its result never depends on third-party sites. A dead embed or
// link card then fails `astro build` instead, which is where the rendered articles are checked.
const skipRemoteFetch = process.env.BLOG_SKIP_REMOTE_FETCH === "1";

const remoteFetchPlugins = [
  [
    // @ts-expect-error wip
    remarkEmbedder.default,
    {
      cache,
      transformers: [
        [
          // @ts-expect-error wip
          oembedTransformer.default,
          ({ provider }) => {
            const name = provider?.provider_name?.toLowerCase() ?? "";
            if (name === "twitter" || name === "x") {
              return { params: { maxwidth: 600, align: "center" } };
            }
            return { params: { maxwidth: 800 } };
          },
        ],
        CodeSandboxTransformer,
      ],
      handleHTML,
    },
  ],
  [
    remarkLinkCard,
    {
      cache: true,
      shortenUrl: true,
    },
  ],
];

export default defineConfig({
  site: `${origins.blog}/`,
  // Keep pre-v7 whitespace handling; the v7 default "jsx" drops whitespace around inline elements.
  compressHTML: true,
  integrations: [mdx(), sitemap(), cacheSave(cache), markdownAlternates()],
  markdown: {
    shikiConfig: {
      themes: {
        light: "catppuccin-latte",
        dark: "material-theme-darker",
      },
    },
    processor: unified({
      remarkPlugins: [
        ...(skipRemoteFetch ? [] : remoteFetchPlugins),
        remarkGfm,
        remarkBreaks,
        remarkDirective,
        remarkFigureCaption,
        customClassName,
        [
          remarkToc,
          {
            heading: "Table of Contents",
            ordered: false,
            tight: true,
            maxDepth: 4,
          },
        ],
        [
          collapse,
          {
            test: "Table of Contents",
            summary: (/** @type {any} */ str) => str,
          },
        ],
      ],
      rehypePlugins: [
        rehypeRaw,
        rehypeSlug,
        rehypeSidenoteAnchors,
        [rehypeStringify, { allowDangerousHtml: true }],
        [rehypeAutolinkHeadings, { behavior: "wrap" }],
      ],
      remarkRehype: {
        footnoteBackContent: () => [],
      },
    }),
  },
});
