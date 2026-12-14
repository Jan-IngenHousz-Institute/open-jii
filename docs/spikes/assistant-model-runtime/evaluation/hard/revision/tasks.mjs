import { identify } from "../sites.mjs";
import { tasks as baseline } from "../tasks.mjs";
import { revisedInvestigations } from "./investigations.mjs";
import { revisedSessions } from "./sessions.mjs";
import { revisedWork } from "./work.mjs";

const changes = [...revisedInvestigations, ...revisedWork, ...revisedSessions].map(identify);
export const revised = baseline.map((t) => changes.find((v) => v.id === t.id) ?? t);
export const revisionById = new Map(revised.map((t) => [t.id, t]));
