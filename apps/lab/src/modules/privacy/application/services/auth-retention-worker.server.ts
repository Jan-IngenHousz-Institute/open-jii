import type { Database } from "../../../../db/client.server.ts";
import { runPrivacyMaintenance } from "./retention-maintenance.server.ts";

// Expiry already blocks authentication; this removes the stored rows as well.
export function startAuthRetention(db: Database) {
  let running = false;
  const clean = async () => {
    if (running) return;
    running = true;
    try {
      const counts = await runPrivacyMaintenance(db);
      console.info(JSON.stringify({ job: "expired-auth-cleanup", ...counts }));
    } catch {
      // Query errors may include credentials; log only a fixed message.
      console.error(JSON.stringify({ job: "expired-auth-cleanup", status: "failed" }));
    } finally {
      running = false;
    }
  };
  const schedule = () => void clean();
  schedule();
  const timer = setInterval(schedule, 24 * 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
