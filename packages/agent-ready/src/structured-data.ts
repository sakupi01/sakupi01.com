import {
  emailHref,
  origins,
  profile,
  socialLinks,
} from "@sakupi01/layout/data/profile";

/** A schema.org document that describes several linked entities at once. */
export interface StructuredDataGraph {
  "@context": "https://schema.org";
  "@graph": Record<string, unknown>[];
}

/** Every site of the owner refers to this one entity as author and publisher. */
export const personId = `${origins.home}/#person`;

/** Profile URLs without the trailing slash, as the blog published them before. */
const sameAs = socialLinks
  .filter(({ href }) => !href.startsWith("mailto:"))
  .map(({ href }) => href.replace(/\/$/, ""));

export const person = {
  "@type": "Person",
  "@id": personId,
  name: profile.author,
  url: `${origins.home}/`,
  email: emailHref.split("?")[0],
  jobTitle: "Front-end developer and Design Technologist",
  sameAs,
};
