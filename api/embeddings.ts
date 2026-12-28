import { resolve } from "node:path";

import { scheduled } from "../src/jobs/run.ts";
import { embeddings } from "../src/jobs/schedules.ts";

export const POST = scheduled(embeddings, resolve(import.meta.dir, ".."));
