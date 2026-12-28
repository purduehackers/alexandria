import { resolve } from "node:path";

import { scheduled } from "../src/jobs/run.ts";
import { discord } from "../src/jobs/schedules.ts";

export const POST = scheduled(discord, resolve(import.meta.dir, ".."));
