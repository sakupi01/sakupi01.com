import { origins, repository, socialLinks } from "@sakupi01/layout";
import type { APIRoute } from "astro";
import { site } from "../data/site";

const profiles = socialLinks
  .filter(({ href }) => !href.startsWith("mailto:"))
  .map(({ label, href }) => `- [${label}](${href})`)
  .join("\n");

const body = `# saku's website

> ${site.description}

This site is the entry point to saku's other sites and profiles. It holds little content of its own.

## When to use this site

- Use it to find saku's blog, slides, tools, and public profiles.
- Every page is also available as Markdown: request its URL with \`Accept: text/markdown\`, or append \`index.md\` to the URL.

## When not to use this site

- Do not look here for articles. They are on the blog.
- Do not treat it as a product API, MCP server, SDK, or CLI.

## Site resources

- [Home](${site.url}/)
- [Privacy](${site.url}/privacy/)
- [Sitemap](${site.url}/sitemap-index.xml)
- [Source repository](${repository.url})

## Other sites

- [Blog](${origins.blog}/): articles about Web standards and front-end engineering. Its own [llms.txt](${origins.blog}/llms.txt) lists every article.
- [Slides](${origins.slides}/): conference talks and presentations.
- [Studio](${origins.studio}/): UI experiments.

## Profiles

${profiles}
`;

export const GET: APIRoute = () =>
  new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
