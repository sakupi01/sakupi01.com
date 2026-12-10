import { origins } from "@sakupi01/layout";
import { JSDOM } from "jsdom";

export interface SlideItem {
  title: string;
  url: string;
  pubDate: string;
  description?: string;
  thumbnail?: string;
  tags: string[];
}

const SLIDES_RSS_URL = `${origins.slides}/rss.xml`;
const EXCLUDED_CATEGORIES = ["ja", "en"];

function getElementText(element: Element | null): string {
  if (!element) return "";
  return element.textContent || "";
}

function parseSlideItem(item: Element): SlideItem {
  const title = getElementText(item.getElementsByTagName("title")[0]);
  const link = getElementText(item.getElementsByTagName("link")[0]);
  const pubDate = getElementText(item.getElementsByTagName("pubDate")[0]);
  const description = getElementText(
    item.getElementsByTagName("description")[0]
  );

  const mediaContent = Array.from(item.children).find(
    (child) => child.nodeName === "media:content"
  );
  const thumbnail = mediaContent?.getAttribute("url") || "";

  const categoryElements = item.getElementsByTagName("category");
  const tags: string[] = [];

  for (let j = 0; j < categoryElements.length; j++) {
    const category = getElementText(categoryElements[j]);
    if (category && !EXCLUDED_CATEGORIES.includes(category)) {
      tags.push(category);
    }
  }

  return {
    title: title || "Untitled Slide",
    url: link,
    pubDate,
    description,
    thumbnail,
    tags,
  };
}

export async function fetchSlides(): Promise<SlideItem[]> {
  try {
    const response = await fetch(SLIDES_RSS_URL);
    const xmlText = await response.text();

    const jsdom = new JSDOM();
    const parser = new jsdom.window.DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, "text/xml");

    const items = xmlDoc.getElementsByTagName("item");
    const slides: SlideItem[] = [];

    for (let i = 0; i < items.length; i++) {
      slides.push(parseSlideItem(items[i]));
    }

    return slides;
  } catch (error) {
    console.error("Error fetching RSS feed:", error);
    return [];
  }
}
