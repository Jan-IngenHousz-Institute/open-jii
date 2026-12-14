import { analysisTasks } from "./analysis.mjs";
import { investigations } from "./investigations.mjs";
import { sessions } from "./sessions.mjs";
import { identify } from "./sites.mjs";
import { workTasks } from "./work.mjs";

export const tasks = [...investigations, ...workTasks, ...sessions, ...analysisTasks].map(identify);
export const byId = new Map(tasks.map((t) => [t.id, t]));
