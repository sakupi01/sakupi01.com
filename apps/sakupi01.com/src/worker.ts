import { createPagesWorker } from "@sakupi01/agent-ready/pages-worker";
import { origins } from "@sakupi01/layout/data/profile";

export default createPagesWorker({
  origin: origins.home,
  // Must stay equal to the `/` rule in public/_headers.
  pageHeaders: {
    "/": {
      Link: '</llms.txt>; rel="describedby"; type="text/plain", </index.md>; rel="alternate"; type="text/markdown"',
    },
  },
});
