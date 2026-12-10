import { getCollection, type CollectionEntry } from "astro:content";
import { ZennArticleObjSchema } from "../schema";
import { assertNonNullable } from "./assertNonNullable";
import { postUrl } from "./postUrl";

/** A post in the lists: an in-house entry or a Zenn article. */
export interface Post {
  id: string;
  data: Pick<
    CollectionEntry<"blog">["data"],
    "title" | "date" | "excerpt" | "tags"
  >;
}

/** What a post list shows for one post. */
export interface PostRow {
  url: string;
  title: string;
  date: Date;
  excerpt: string;
}

export function toPostRow(post: Post): PostRow {
  return {
    url: postUrl(post),
    title: post.data.title,
    date: post.data.date,
    excerpt: post.data.excerpt,
  };
}

async function fetchZennPosts(): Promise<Post[]> {
  const zennUrl = import.meta.env.ZENN_URL;
  assertNonNullable(zennUrl);
  const res = await fetch(zennUrl);
  const { articles } = ZennArticleObjSchema.parse(await res.json());
  return articles.map((entry) => ({
    id: entry.path,
    data: {
      title: entry.title,
      // Zenn sends a JST timestamp. In-house posts are dated by a UTC
      // midnight of their JST day, and every list formats in UTC, so keep
      // only the day here too.
      date: new Date(entry.published_at.slice(0, 10)),
      excerpt: "Blog written on Zenn",
      tags: ["zenn"],
    },
  }));
}

const newestFirst = (a: Post, b: Post) =>
  b.data.date.getTime() - a.data.date.getTime();

const zennPosts = await fetchZennPosts();

export const allHouseBlogPosts = (await getCollection("blog")).filter(
  (entry) => entry.data.status === "published"
);

export const allPosts: Post[] = [...zennPosts, ...allHouseBlogPosts].sort(
  newestFirst
);

export const allTechPosts: Post[] = [
  ...zennPosts,
  ...allHouseBlogPosts.filter((entry) => entry.id.startsWith("dev")),
].sort(newestFirst);

export const allLifePosts = allHouseBlogPosts
  .filter((entry) => entry.id.startsWith("life"))
  .sort(newestFirst);
