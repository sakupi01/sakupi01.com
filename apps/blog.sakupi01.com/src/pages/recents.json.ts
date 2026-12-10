import { allPosts } from "../utils/contents";
import { postUrl } from "../utils/postUrl";

const RECENT_COUNT = 4;

/** The newest posts, for sakupi01.com to list at build time. */
export function GET() {
  const items = allPosts.slice(0, RECENT_COUNT).map((post) => ({
    title: post.data.title,
    url: postUrl(post),
    date: post.data.date.toISOString(),
  }));
  return new Response(JSON.stringify(items), {
    headers: { "Content-Type": "application/json" },
  });
}
