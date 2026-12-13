import { z } from "zod";

// Skip even the caught new Function capability probe under our strict CSP.
z.config({ jitless: true });
