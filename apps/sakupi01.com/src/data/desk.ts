import type { GummyShape } from "../scripts/gummy-shape";

export type GummyColor = "red" | "yellow" | "green" | "pink" | "blue";

export interface DeskObject {
  /** Used for the sheet id (`sheet-${id}`) and the URL hash (`#${id}`). */
  id: string;
  /** Handwritten label under the gummy; also its accessible name. */
  label: string;
  /** Shown by the interest invoker tooltip. */
  hint: string;
  shape: GummyShape;
  color: GummyColor;
  /** Big title at the top of the sheet. */
  title: string;
}

export const deskObjects: readonly DeskObject[] = [
  {
    id: "blog",
    label: "blog",
    hint: "latest writing on the blog",
    shape: "bow",
    color: "red",
    title: "Blog",
  },
  {
    id: "talks",
    label: "talks",
    hint: "slides from conferences & events",
    shape: "star",
    color: "yellow",
    title: "Talks",
  },
  {
    id: "links",
    label: "links",
    hint: "find me on the web",
    shape: "heart",
    color: "pink",
    title: "Links",
  },
  {
    id: "listening",
    label: "listening",
    hint: "podcasts & music",
    shape: "drop",
    color: "blue",
    title: "Listening",
  },
  {
    id: "etc",
    label: "etc.",
    hint: "studio, reading list & more",
    shape: "flower",
    color: "green",
    title: "etc.",
  },
];
