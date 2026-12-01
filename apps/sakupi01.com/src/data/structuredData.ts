import {
  person,
  personId,
  type StructuredDataGraph,
} from "@sakupi01/agent-ready/structured-data";
import { site } from "./site";

const website = {
  "@type": "WebSite",
  "@id": `${site.url}/#website`,
  name: site.title,
  description: site.description,
  url: `${site.url}/`,
  inLanguage: ["ja-JP", "en"],
  author: { "@id": personId },
  publisher: { "@id": personId },
};

export const siteStructuredData: StructuredDataGraph = {
  "@context": "https://schema.org",
  "@graph": [person, website],
};
