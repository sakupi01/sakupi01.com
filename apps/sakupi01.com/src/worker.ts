import { createPagesWorker } from "@sakupi01/agent-ready/pages-worker";
import { origins } from "@sakupi01/layout/data/profile";

export default createPagesWorker({ origin: origins.home });
