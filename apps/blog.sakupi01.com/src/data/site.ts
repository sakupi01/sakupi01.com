import {
  origins,
  profile,
  repository,
  type BlogSiteConfig,
} from "@sakupi01/layout";

export const site: BlogSiteConfig = {
  title: "saku's blog | @sakupi01.com",
  description: profile.description,
  url: origins.blog,
  author: profile.author,
  keywords: profile.keywords,
  ogImage: profile.ogImage,
  twitterHandle: profile.twitterHandle,
  githubRepo: repository.name,
};

export const identity = {
  url: "https://sakupi01.com/",
  email: "mailto:saku@email.sakupi01.com",
  profiles: {
    github: "https://github.com/sakupi01",
    bluesky: "https://bsky.app/profile/sakupi01.com",
    x: "https://x.com/sakupi01",
    codepen: "https://codepen.io/sakupi01",
  },
} as const;
