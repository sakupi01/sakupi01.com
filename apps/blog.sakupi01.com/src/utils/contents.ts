import { getCollection } from "astro:content";
import { ZennArticleObjSchema } from "../schema";
import { assertNonNullable } from "./assertNonNullable";

async function fetchZennData() {
  const zennUrl = import.meta.env.ZENN_URL;
  assertNonNullable(zennUrl);
  const res = await fetch(zennUrl);
  return ZennArticleObjSchema.parse(await res.json());
}

export const zennArticles = async () => {
  const zennData = await fetchZennData();
  return zennData.articles.map((entry) => {
    return {
      id: entry.path,
      data: {
        title: entry.title,
        // Zenn sends a JST timestamp. In-house posts are dated by a UTC
        // midnight of their JST day, and every list formats in UTC, so keep
        // only the day here too.
        date: new Date(entry.published_at.slice(0, 10)),
        excerpt: "Blog written on Zenn",
        tags: "zenn",
        category: "dev",
        status: "published",
      },
    };
  });
};

export const allHouseBlogPosts = (await getCollection("blog")).filter(
  (entry) => entry.data.status === "published"
);

const allHouseTechBlogPosts = (await getCollection("blog")).filter(
  (entry) => entry.id.startsWith("dev") && entry.data.status === "published"
);

const allHouseLifeBlogPosts = (await getCollection("blog")).filter(
  (entry) => entry.id.startsWith("life") && entry.data.status === "published"
);

export const allTechPosts = await Promise.all([
  ...(await zennArticles()),
  ...allHouseTechBlogPosts,
]).then((posts) =>
  posts.sort((a, b) => {
    return new Date(b.data.date).getTime() - new Date(a.data.date).getTime();
  })
);

export const allLifePosts = await Promise.all([...allHouseLifeBlogPosts]).then(
  (posts) =>
    posts.sort((a, b) => {
      return new Date(b.data.date).getTime() - new Date(a.data.date).getTime();
    })
);

export const allPosts = await Promise.all([
  ...(await zennArticles()),
  ...allHouseBlogPosts,
]).then((posts) =>
  posts.sort((a, b) => {
    return new Date(b.data.date).getTime() - new Date(a.data.date).getTime();
  })
);
