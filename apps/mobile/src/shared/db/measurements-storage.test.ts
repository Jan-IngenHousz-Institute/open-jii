import AsyncStorage from "@react-native-async-storage/async-storage";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { compressForStorage } from "~/shared/compression/storage-compression";
import * as schema from "~/shared/db/schema";

const migrationFiles = [
  "0000_outgoing_firebird.sql",
  "0001_add_pending_status.sql",
  "0002_dashing_lenny_balinger.sql",
  "0003_drop_uploading_status.sql",
  "0004_add_day_key.sql",
  "0005_add_workbook_run_id.sql",
  "0006_add_failure_reason.sql",
];
const migrationSqls = migrationFiles.map((f) =>
  readFileSync(resolve(__dirname, "../../../drizzle", f), "utf-8"),
);

let sqlite: ReturnType<typeof Database>;
let db: ReturnType<typeof drizzle>;

function createTestDb() {
  sqlite = new Database(":memory:");
  for (const sql of migrationSqls) {
    // Drizzle uses "--> statement-breakpoint" markers as a hint to its mobile
    // migrator; better-sqlite3.exec already understands ; separators, so
    // stripping the marker is enough.
    sqlite.exec(sql.replace(/-->\s*statement-breakpoint/g, ""));
  }
  db = drizzle(sqlite, { schema });
}

vi.mock("~/shared/db/client", () => ({
  get db() {
    return db;
  },
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    setItem: vi.fn(),
    getItem: vi.fn(),
    getAllKeys: vi.fn(() => Promise.resolve([])),
    multiGet: vi.fn(() => Promise.resolve([])),
    removeItem: vi.fn(),
    multiRemove: vi.fn(),
  },
}));

vi.mock("uuid", () => ({
  v4: () => "test-uuid-1234",
}));

const mockMeasurement = {
  topic: "test/topic",
  measurementResult: { value: 42 },
  metadata: {
    experimentName: "Test Experiment",
    protocolName: "protocol-1",
    timestamp: "2026-03-02T10:00:00.000Z",
  },
};

function insertRow(
  id: string,
  status: "pending" | "failed" | "successful",
  overrides: Partial<{ topic: string; timestamp: string; createdAt: number }> = {},
) {
  sqlite
    .prepare(
      `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at, questions_text, has_comment, day_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL)`,
    )
    .run(
      id,
      status,
      overrides.topic ?? "test/topic",
      compressForStorage({ value: 42 }),
      "Test Experiment",
      "protocol-1",
      overrides.timestamp ?? "2026-03-02T10:00:00.000Z",
      overrides.createdAt ?? Date.now(),
    );
}

describe("measurements-storage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createTestDb();
    vi.resetModules();
  });

  // ---------------------------------------------------------------------------
  // saveMeasurement
  // ---------------------------------------------------------------------------

  describe("saveMeasurement", () => {
    it("inserts a pending row and returns its id (save-first default)", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const id = await mod.saveMeasurement(mockMeasurement, "pending");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("pending");
      expect(rows[0].id).toBe("test-uuid-1234");
      expect(id).toBe("test-uuid-1234");
    });

    it("inserts a failed row and returns its id", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const id = await mod.saveMeasurement(mockMeasurement, "failed");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("failed");
      expect(id).toBe("test-uuid-1234");
    });

    it("inserts a successful row", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      await mod.saveMeasurement(mockMeasurement, "successful");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("successful");
    });

    it("rejects an unknown status at the database level (CHECK constraint)", () => {
      // The DB-level CHECK constraint must reject anything outside the enum,
      // even if a type-cast slips past the TS guard.
      expect(() =>
        sqlite
          .prepare(
            `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at)
             VALUES ('bad', 'gibberish', 't', '{}', 'e', 'p', '2026-01-01', 0)`,
          )
          .run(),
      ).toThrow(/CHECK constraint/i);
    });
  });

  // ---------------------------------------------------------------------------
  // saveMeasurement: derived columns
  // ---------------------------------------------------------------------------

  describe("saveMeasurement — derived columns", () => {
    it("populates questions_text from the measurement payload at save time", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const payload = {
        topic: "t/t",
        measurementResult: {
          questions: [{ question_label: "lbl", question_text: "ask?", question_answer: "yes" }],
        },
        metadata: {
          experimentName: "Exp",
          protocolName: "proto-1",
          timestamp: "2026-03-02T10:00:00.000Z",
        },
      };
      await mod.saveMeasurement(payload, "pending");

      const row = sqlite.prepare("SELECT questions_text FROM measurements").get() as {
        questions_text: string;
      };
      expect(JSON.parse(row.questions_text)).toEqual(payload.measurementResult.questions);
    });

    it("flags has_comment when the payload has an annotation with type 'comment'", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      await mod.saveMeasurement(
        {
          topic: "t/t",
          measurementResult: {
            annotations: [{ type: "comment", content: { text: "looks good", flagType: null } }],
          },
          metadata: {
            experimentName: "Exp",
            protocolName: "proto-1",
            timestamp: "2026-03-02T10:00:00.000Z",
          },
        },
        "pending",
      );

      const row = sqlite.prepare("SELECT has_comment FROM measurements").get() as {
        has_comment: number;
      };
      expect(row.has_comment).toBe(1);
    });

    it("keeps has_comment=0 when no comment annotation is present", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      await mod.saveMeasurement(
        {
          topic: "t/t",
          measurementResult: { questions: [] },
          metadata: {
            experimentName: "Exp",
            protocolName: "proto-1",
            timestamp: "2026-03-02T10:00:00.000Z",
          },
        },
        "pending",
      );

      const row = sqlite.prepare("SELECT has_comment FROM measurements").get() as {
        has_comment: number;
      };
      expect(row.has_comment).toBe(0);
    });

    it("lifts workbook_run_id out of the payload so the list can group a run", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      await mod.saveMeasurement(
        {
          topic: "t/t",
          measurementResult: { workbook_run_id: "run-abc", questions: [] },
          metadata: {
            experimentName: "Exp",
            protocolName: "proto-1",
            timestamp: "2026-03-02T10:00:00.000Z",
          },
        },
        "pending",
      );

      const row = sqlite.prepare("SELECT workbook_run_id FROM measurements").get() as {
        workbook_run_id: string;
      };
      expect(row.workbook_run_id).toBe("run-abc");
    });

    it("writes an empty workbook_run_id (never NULL) when the payload has none", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      await mod.saveMeasurement(mockMeasurement, "pending");

      const row = sqlite.prepare("SELECT workbook_run_id FROM measurements").get() as {
        workbook_run_id: string;
      };
      expect(row.workbook_run_id).toBe("");
    });
  });

  // ---------------------------------------------------------------------------
  // updateMeasurement — derived columns (parity with saveMeasurement)
  // ---------------------------------------------------------------------------

  describe("updateMeasurement — derived columns", () => {
    it("refreshes questions_text from the updated measurement payload", async () => {
      insertRow("u1", "failed");
      const mod = await import("~/shared/db/measurements-storage");
      const newQuestions = [
        { question_label: "plot", question_text: "Plot?", question_answer: "B12" },
      ];
      await mod.updateMeasurement("u1", {
        topic: "t/t",
        measurementResult: { questions: newQuestions },
        metadata: {
          experimentName: "Exp",
          protocolName: "proto-1",
          timestamp: "2026-03-02T10:00:00.000Z",
        },
      });

      const row = sqlite
        .prepare("SELECT questions_text FROM measurements WHERE id = 'u1'")
        .get() as { questions_text: string };
      expect(JSON.parse(row.questions_text)).toEqual(newQuestions);
    });

    it("flips has_comment to 1 when an update adds a comment annotation", async () => {
      insertRow("u1", "failed");
      const mod = await import("~/shared/db/measurements-storage");
      await mod.updateMeasurement("u1", {
        topic: "t/t",
        measurementResult: {
          annotations: [{ type: "comment", content: { text: "needs reshoot", flagType: null } }],
        },
        metadata: {
          experimentName: "Exp",
          protocolName: "proto-1",
          timestamp: "2026-03-02T10:00:00.000Z",
        },
      });

      const row = sqlite.prepare("SELECT has_comment FROM measurements WHERE id = 'u1'").get() as {
        has_comment: number;
      };
      expect(row.has_comment).toBe(1);
    });

    it("keeps has_comment at 0 when the updated payload has no comment annotation", async () => {
      insertRow("u1", "failed");
      const mod = await import("~/shared/db/measurements-storage");
      await mod.updateMeasurement("u1", {
        topic: "t/t",
        measurementResult: { questions: [] },
        metadata: {
          experimentName: "Exp",
          protocolName: "proto-1",
          timestamp: "2026-03-02T10:00:00.000Z",
        },
      });

      const row = sqlite.prepare("SELECT has_comment FROM measurements WHERE id = 'u1'").get() as {
        has_comment: number;
      };
      expect(row.has_comment).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // getMeasurementsList
  // ---------------------------------------------------------------------------

  describe("getMeasurementsList", () => {
    function insertListRow(
      id: string,
      status: "pending" | "failed" | "uploading" | "successful",
      timestamp: string,
      questionsText: string | null = null,
      hasComment = 0,
      workbookRunId: string | null = "",
    ) {
      sqlite
        .prepare(
          `INSERT INTO measurements
           (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at, questions_text, has_comment, workbook_run_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          status,
          "test/topic",
          compressForStorage({ value: 42 }),
          "Test Experiment",
          "protocol-1",
          timestamp,
          Date.now(),
          questionsText,
          hasComment,
          workbookRunId,
        );
    }

    it("returns one day by its moments, whatever the status or the day stored with it", async () => {
      insertListRow("late", "pending", "2026-01-02T12:00:00.000Z");
      insertListRow("midnight", "successful", "2026-01-01T23:00:00.000Z");
      insertListRow("just-before", "successful", "2026-01-01T22:59:59.999Z");
      insertListRow("next-midnight", "successful", "2026-01-02T23:00:00.000Z");
      sqlite.exec("UPDATE measurements SET day_key = '2025-12-31'");

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsOfDay({
        from: new Date("2026-01-01T23:00:00.000Z"),
        to: new Date("2026-01-02T23:00:00.000Z"),
      });

      expect(rows.map((r) => [r.id, r.status])).toEqual([
        ["midnight", "successful"],
        ["late", "pending"],
      ]);
    });

    it("counts a reading without a readable time on the day it was saved", async () => {
      insertListRow("unreadable", "pending", "not a time");
      const mod = await import("~/shared/db/measurements-storage");
      const from = new Date(2026, 0, 2);
      sqlite.prepare("UPDATE measurements SET day_key = ?").run("2026-01-02");

      const ids = async (day: { from: Date; to: Date }) =>
        (await mod.getMeasurementsOfDay(day)).map((r) => r.id);

      expect(await ids({ from, to: new Date(2026, 0, 3) })).toEqual(["unreadable"]);
      expect(await ids({ from: new Date(2026, 0, 3), to: new Date(2026, 0, 4) })).toEqual([]);
    });

    it("rejects when a day cannot be read, so Home does not show it as empty", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());
      sqlite.prepare("DROP TABLE measurements").run();

      await expect(
        mod.getMeasurementsOfDay({ from: new Date(2026, 0, 2), to: new Date(2026, 0, 3) }),
      ).rejects.toThrow();
      await expect(mod.getMeasurementsByStatus(["pending"], { limit: 50 })).rejects.toThrow();
      logSpy.mockRestore();
    });

    it("returns rows ordered DESC by timestamp", async () => {
      insertListRow("a", "successful", "2026-01-01T08:00:00Z");
      insertListRow("b", "successful", "2026-01-01T12:00:00Z");
      insertListRow("c", "successful", "2026-01-01T10:00:00Z");

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["successful"], { limit: 50, offset: 0 });

      expect(rows.map((r) => r.id)).toEqual(["b", "c", "a"]);
    });

    it("honours limit and offset (offset pagination)", async () => {
      for (let i = 0; i < 5; i++) {
        insertListRow(`id-${i}`, "successful", `2026-01-0${i + 1}T10:00:00Z`);
      }

      const mod = await import("~/shared/db/measurements-storage");
      const page1 = await mod.getMeasurementsList(["successful"], { limit: 2, offset: 0 });
      const page2 = await mod.getMeasurementsList(["successful"], { limit: 2, offset: 2 });

      expect(page1).toHaveLength(2);
      expect(page2).toHaveLength(2);
      expect(page1[0].id).not.toBe(page2[0].id);
    });

    it("narrows to one experiment by its topic, both shapes the app has published", async () => {
      const ts = "2026-01-01T10:00:00Z";
      insertRow("current", "failed", {
        topic: "experiment/data_ingest/v1/exp-1/mobile/1.2.0/phone",
        timestamp: ts,
      });
      insertRow("legacy", "successful", {
        topic: "experiment/data_ingest/v1/exp-1/multispeq/v1.0/client/proto",
        timestamp: ts,
      });
      insertRow("longer-id", "failed", {
        topic: "experiment/data_ingest/v1/exp-10/mobile/1.2.0/phone",
        timestamp: ts,
      });

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["pending", "failed", "successful"], {
        limit: 50,
        offset: 0,
        experimentId: "exp-1",
      });

      expect(rows.map((r) => r.id).sort()).toEqual(["current", "legacy"]);
    });

    describe("getMeasurementsByStatus", () => {
      const ORDER = ["failed", "pending", "successful"] as const;

      it("lists one status after the other, newest first within each", async () => {
        insertRow("s-new", "successful", { timestamp: "2026-01-05T10:00:00Z" });
        insertRow("p-old", "pending", { timestamp: "2026-01-01T10:00:00Z" });
        insertRow("p-new", "pending", { timestamp: "2026-01-02T10:00:00Z" });
        insertRow("f", "failed", { timestamp: "2026-01-01T09:00:00Z" });

        const mod = await import("~/shared/db/measurements-storage");
        const rows = await mod.getMeasurementsByStatus(ORDER, { limit: 50 });

        expect(rows.map((r) => r.id)).toEqual(["f", "p-new", "p-old", "s-new"]);
      });

      it("continues behind the cursor, across rows that share a timestamp", async () => {
        for (const id of ["a", "b", "c"]) {
          insertRow(id, "failed", { timestamp: "2026-01-01T10:00:00Z" });
        }
        insertRow("p", "pending", { timestamp: "2026-01-01T10:00:00Z" });

        const mod = await import("~/shared/db/measurements-storage");
        const first = await mod.getMeasurementsByStatus(ORDER, { limit: 2 });
        const second = await mod.getMeasurementsByStatus(ORDER, { limit: 2, after: first[1] });

        expect([...first, ...second].map((r) => r.id)).toEqual(["c", "b", "a", "p"]);
      });

      it("does not skip unloaded rows when loaded ones settle in between", async () => {
        for (let i = 0; i < 4; i++) {
          insertRow(`p${i}`, "pending", { timestamp: `2026-01-0${i + 1}T10:00:00Z` });
        }

        const mod = await import("~/shared/db/measurements-storage");
        const first = await mod.getMeasurementsByStatus(ORDER, { limit: 2 });
        for (const row of first) await mod.markAsSuccessful(row.id);
        const second = await mod.getMeasurementsByStatus(ORDER, { limit: 2, after: first[1] });

        expect(second.map((r) => r.id)).toEqual(["p1", "p0"]);
      });
    });

    it("parses questions_text from the plain column (no Zod, no decompression)", async () => {
      const questions = [{ question_label: "lbl", question_text: "ask?", question_answer: "yes" }];
      insertListRow("k1", "failed", "2026-01-01T10:00:00Z", JSON.stringify(questions), 0);

      const mod = await import("~/shared/db/measurements-storage");
      const [row] = await mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 });

      expect(row.questions).toEqual(questions);
    });

    it("returns empty questions array for legacy rows whose questions_text is NULL", async () => {
      insertListRow("legacy", "failed", "2026-01-01T10:00:00Z", null, 0);

      const mod = await import("~/shared/db/measurements-storage");
      const [row] = await mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 });

      expect(row.questions).toEqual([]);
    });

    it('surfaces workbook_run_id, and "" for legacy rows still pending backfill', async () => {
      insertListRow("grouped", "failed", "2026-01-01T11:00:00Z", null, 0, "run-abc");
      insertListRow("legacy", "failed", "2026-01-01T10:00:00Z", null, 0, null);

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 });

      expect(rows.map((r) => [r.id, r.workbookRunId])).toEqual([
        ["grouped", "run-abc"],
        ["legacy", ""],
      ]);
    });

    it("falls back to [] for a single malformed questions_text row without failing the rest", async () => {
      insertListRow("bad", "failed", "2026-01-01T11:00:00Z", "not-json", 0);
      insertListRow(
        "good",
        "failed",
        "2026-01-01T10:00:00Z",
        '[{"question_label":"x","question_text":"x","question_answer":"y"}]',
        0,
      );
      const consoleSpy = vi.spyOn(console, "warn").mockImplementation(vi.fn());

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 });

      const byId = new Map(rows.map((r) => [r.id, r.questions]));
      expect(byId.get("bad")).toEqual([]);
      expect(byId.get("good")).toEqual([
        { question_label: "x", question_text: "x", question_answer: "y" },
      ]);
      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("questions_text malformed"));

      consoleSpy.mockRestore();
    });

    it("falls back to [] when questions_text parses to a non-array (e.g. '{}', null)", async () => {
      insertListRow("obj", "failed", "2026-01-01T11:00:00Z", "{}", 0);
      insertListRow("nul", "failed", "2026-01-01T10:00:00Z", "null", 0);
      const consoleSpy = vi.spyOn(console, "warn").mockImplementation(vi.fn());

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 });

      expect(rows.find((r) => r.id === "obj")?.questions).toEqual([]);
      expect(rows.find((r) => r.id === "nul")?.questions).toEqual([]);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("questions_text not an array"),
      );

      consoleSpy.mockRestore();
    });

    it("returns hasComment as boolean from the has_comment column", async () => {
      insertListRow("with", "failed", "2026-01-01T11:00:00Z", "[]", 1);
      insertListRow("without", "failed", "2026-01-01T10:00:00Z", "[]", 0);

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 });

      const byId = new Map(rows.map((r) => [r.id, r.hasComment]));
      expect(byId.get("with")).toBe(true);
      expect(byId.get("without")).toBe(false);
    });

    it("filters by status (returns only rows matching the given statuses)", async () => {
      insertListRow("p1", "pending", "2026-01-01T10:00:00Z");
      insertListRow("f1", "failed", "2026-01-01T10:00:00Z");
      insertListRow("s1", "successful", "2026-01-01T10:00:00Z");

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList(["pending", "failed"], { limit: 50, offset: 0 });

      expect(rows).toHaveLength(2);
      expect(rows.every((r) => ["pending", "failed"].includes(r.status))).toBe(true);
    });

    it("returns an empty array when called with no statuses", async () => {
      insertListRow("p1", "pending", "2026-01-01T10:00:00Z");

      const mod = await import("~/shared/db/measurements-storage");
      const rows = await mod.getMeasurementsList([], { limit: 50, offset: 0 });

      expect(rows).toEqual([]);
    });

    it("logs and rejects when the underlying query throws", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.prepare("DROP TABLE measurements").run();
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.getMeasurementsList(["failed"], { limit: 50, offset: 0 })).rejects.toThrow();
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to fetch measurements list"),
      );

      consoleSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // getMeasurement (fetch-one)
  // ---------------------------------------------------------------------------

  describe("getMeasurement", () => {
    it("returns the full decompressed payload for the given id", async () => {
      insertRow("k1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      const row = await mod.getMeasurement("k1");

      expect(row).toMatchObject({
        id: "k1",
        status: "pending",
        data: { measurementResult: { value: 42 } },
      });
    });

    it("returns null when no row matches the id", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const row = await mod.getMeasurement("does-not-exist");
      expect(row).toBeNull();
    });

    it("returns null and logs when the underlying query throws", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.prepare("DROP TABLE measurements").run();
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      const row = await mod.getMeasurement("anything");

      expect(row).toBeNull();
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to fetch measurement by id"),
      );

      consoleSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // getMeasurements
  // ---------------------------------------------------------------------------

  describe("getMeasurements", () => {
    it("returns only failed rows when status is failed", async () => {
      insertRow("f1", "failed");
      insertRow("s1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      const result = await mod.getMeasurements("failed");

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("f1");
      expect(result[0].status).toBe("failed");
    });

    it("returns only successful rows when status is successful", async () => {
      insertRow("f1", "failed");
      insertRow("s1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      const result = await mod.getMeasurements("successful");

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("s1");
      expect(result[0].status).toBe("successful");
    });

    it("returns empty array when no rows match", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const result = await mod.getMeasurements("failed");
      expect(result).toEqual([]);
    });

    it("deserializes the measurement correctly", async () => {
      insertRow("f1", "failed");

      const mod = await import("~/shared/db/measurements-storage");
      const [first] = await mod.getMeasurements("failed");

      expect(first.data).toEqual(mockMeasurement);
    });

    it("returns rows for multiple statuses in one query (array form)", async () => {
      insertRow("p1", "pending");
      insertRow("f1", "failed");
      insertRow("s1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      const result = await mod.getMeasurements(["pending", "failed"]);

      expect(result).toHaveLength(2);
      const byId = new Map(result.map((r) => [r.id, r.status]));
      expect(byId.get("p1")).toBe("pending");
      expect(byId.get("f1")).toBe("failed");
      expect(byId.has("s1")).toBe(false);
    });

    it("returns empty array when called with an empty status list", async () => {
      insertRow("p1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      const result = await mod.getMeasurements([]);

      expect(result).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  // updateMeasurement (status-agnostic)
  // ---------------------------------------------------------------------------

  describe("updateMeasurement", () => {
    it("updates a failed row", async () => {
      insertRow("u1", "failed");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.updateMeasurement("u1", {
        ...mockMeasurement,
        topic: "updated/topic",
      });

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'u1'").get() as any;
      expect(row.topic).toBe("updated/topic");
      expect(row.status).toBe("failed");
    });

    it("updates a successful row", async () => {
      insertRow("u2", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.updateMeasurement("u2", {
        ...mockMeasurement,
        topic: "updated/topic",
      });

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'u2'").get() as any;
      expect(row.topic).toBe("updated/topic");
      expect(row.status).toBe("successful");
    });

    it("rejects when the update fails, so comment edits don't look saved", async () => {
      insertRow("u1", "failed");
      const mod = await import("~/shared/db/measurements-storage");
      // A closed handle is the cheapest way to make the statement throw.
      sqlite.close();
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.updateMeasurement("u1", mockMeasurement)).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // countMeasurementsByStatus
  // ---------------------------------------------------------------------------

  describe("countMeasurementsByStatus", () => {
    it("returns the per-status counts via a single GROUP BY query", async () => {
      insertRow("p1", "pending");
      insertRow("p2", "pending");
      insertRow("f1", "failed");
      insertRow("s1", "successful");
      insertRow("s2", "successful");
      insertRow("s3", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      const counts = await mod.countMeasurementsByStatus();

      expect(counts).toEqual({ pending: 2, failed: 1, successful: 3 });
    });

    it("returns zeros when the table is empty", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const counts = await mod.countMeasurementsByStatus();
      expect(counts).toEqual({ pending: 0, failed: 0, successful: 0 });
    });

    it("logs and rejects when the underlying query throws", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      // Force the count query to throw by destroying the table mid-test.
      sqlite.prepare("DROP TABLE measurements").run();
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.countMeasurementsByStatus()).rejects.toThrow();
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to count measurements"),
      );

      consoleSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // countRecentMeasurementsByExperiment
  // ---------------------------------------------------------------------------

  describe("countRecentMeasurementsByExperiment", () => {
    function insertForExperiment(id: string, experimentName: string, timestamp: string) {
      sqlite
        .prepare(
          `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at, questions_text, has_comment, day_key)
           VALUES (?, 'successful', 'test/topic', ?, ?, 'protocol-1', ?, ?, NULL, 0, NULL)`,
        )
        .run(id, compressForStorage({ value: 42 }), experimentName, timestamp, Date.now());
    }

    it("counts measurements per experiment at or after the cutoff (single GROUP BY)", async () => {
      insertForExperiment("a1", "Alpha", "2026-03-02T10:00:00.000Z");
      insertForExperiment("a2", "Alpha", "2026-03-03T10:00:00.000Z");
      insertForExperiment("b1", "Beta", "2026-03-04T10:00:00.000Z");

      const mod = await import("~/shared/db/measurements-storage");
      const counts = await mod.countRecentMeasurementsByExperiment("2026-03-01T00:00:00.000Z");

      expect(counts).toEqual({ Alpha: 2, Beta: 1 });
    });

    it("excludes rows older than the cutoff (lexicographic ISO compare)", async () => {
      insertForExperiment("old", "Alpha", "2026-02-01T10:00:00.000Z");
      insertForExperiment("recent", "Alpha", "2026-03-10T10:00:00.000Z");

      const mod = await import("~/shared/db/measurements-storage");
      const counts = await mod.countRecentMeasurementsByExperiment("2026-03-01T00:00:00.000Z");

      expect(counts).toEqual({ Alpha: 1 });
    });

    it("returns an empty map when nothing falls within the window", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      const counts = await mod.countRecentMeasurementsByExperiment("2026-03-01T00:00:00.000Z");
      expect(counts).toEqual({});
    });

    it("returns an empty map and logs when the underlying query throws", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.prepare("DROP TABLE measurements").run();
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      const counts = await mod.countRecentMeasurementsByExperiment("2026-03-01T00:00:00.000Z");

      expect(counts).toEqual({});
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to count recent measurements by experiment"),
      );

      consoleSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // markAsSuccessful
  // ---------------------------------------------------------------------------

  describe("markAsSuccessful", () => {
    it("transitions a pending row to successful", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsSuccessful("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("successful");
    });

    it("does not create a duplicate row", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsSuccessful("m1");

      const rows = sqlite.prepare("SELECT * FROM measurements").all();
      expect(rows).toHaveLength(1);
    });

    it("does not affect other rows", async () => {
      insertRow("target", "pending");
      insertRow("other", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsSuccessful("target");

      const rows = sqlite.prepare("SELECT * FROM measurements ORDER BY id").all() as any[];
      expect(rows.find((r) => r.id === "target")?.status).toBe("successful");
      expect(rows.find((r) => r.id === "other")?.status).toBe("pending");
    });

    it("is a no-op on a row that is already successful", async () => {
      insertRow("m1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsSuccessful("m1");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("successful");
    });

    it("transitions a failed row directly to successful (manual retry)", async () => {
      insertRow("m1", "failed");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsSuccessful("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("successful");
    });

    it("transitions a pending row directly to successful (save-first flow)", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsSuccessful("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("successful");
    });

    it("rejects when the update fails, so the outbox can leave the row pending", async () => {
      insertRow("m1", "pending");
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.close();
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.markAsSuccessful("m1")).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // removeMeasurement
  // ---------------------------------------------------------------------------

  describe("removeMeasurement", () => {
    it("removes a failed row by key", async () => {
      insertRow("keep", "failed");
      insertRow("gone", "failed");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.removeMeasurement("gone");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe("keep");
    });

    it("removes a successful row by key", async () => {
      insertRow("keep", "successful");
      insertRow("gone", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.removeMeasurement("gone");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe("keep");
    });

    it("rejects when the delete fails, so the caller can report it", async () => {
      insertRow("gone", "failed");
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.close();

      await expect(mod.removeMeasurement("gone")).rejects.toThrow();
    });
  });

  describe("removeMeasurements", () => {
    it("removes every key of a workbook run in one statement", async () => {
      insertRow("r1", "pending");
      insertRow("r2", "failed");
      insertRow("other", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.removeMeasurements(["r1", "r2"], ["pending", "failed"]);

      const rows = sqlite.prepare("SELECT id FROM measurements").all() as { id: string }[];
      expect(rows.map((r) => r.id)).toEqual(["other"]);
    });

    it("keeps a reading whose status is no longer the one that was asked about", async () => {
      insertRow("uploaded", "successful");
      insertRow("failed-since", "failed");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.removeMeasurements(["uploaded", "failed-since"], ["successful"]);

      const rows = sqlite.prepare("SELECT id FROM measurements").all() as { id: string }[];
      expect(rows.map((r) => r.id)).toEqual(["failed-since"]);
    });

    it("is a no-op for an empty key list", async () => {
      insertRow("keep", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.removeMeasurements([], ["pending"]);

      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM measurements").get()).toEqual({ n: 1 });
    });

    it("rejects when the delete fails, so the caller can report it", async () => {
      insertRow("r1", "pending");
      const mod = await import("~/shared/db/measurements-storage");
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());
      // A closed handle is the cheapest way to make the statement throw.
      sqlite.close();

      await expect(mod.removeMeasurements(["r1"], ["pending"])).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // getMeasurementIdsByRunId
  // ---------------------------------------------------------------------------

  describe("getMeasurementIdsByRunId", () => {
    function insertRunRow(id: string, status: "pending" | "failed" | "successful", runId: string) {
      sqlite
        .prepare(
          `INSERT INTO measurements
           (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at, questions_text, has_comment, day_key, workbook_run_id)
           VALUES (?, ?, 'test/topic', ?, 'Test Experiment', 'protocol-1', '2026-03-02T10:00:00.000Z', 0, '[]', 0, '2026-03-02', ?)`,
        )
        .run(id, status, compressForStorage({ value: 42 }), runId);
    }

    it("returns every member id of the run, across all statuses", async () => {
      insertRunRow("r1", "pending", "run-1");
      insertRunRow("r2", "failed", "run-1");
      insertRunRow("r3", "successful", "run-1");
      insertRunRow("other", "pending", "run-2");
      insertRow("loose", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      const ids = await mod.getMeasurementIdsByRunId("run-1");

      expect(ids.sort()).toEqual(["r1", "r2", "r3"]);
    });

    it("narrows to the requested statuses (upload only wants unsynced)", async () => {
      insertRunRow("r1", "pending", "run-1");
      insertRunRow("r2", "failed", "run-1");
      insertRunRow("r3", "successful", "run-1");

      const mod = await import("~/shared/db/measurements-storage");
      const ids = await mod.getMeasurementIdsByRunId("run-1", ["pending", "failed"]);

      expect(ids.sort()).toEqual(["r1", "r2"]);
    });

    it("returns an empty list for an unknown run", async () => {
      insertRunRow("r1", "pending", "run-1");

      const mod = await import("~/shared/db/measurements-storage");
      expect(await mod.getMeasurementIdsByRunId("nope")).toEqual([]);
    });

    it("returns an empty list for the empty run id, the no-run sentinel", async () => {
      // "" marks every non-run measurement; querying with it must not match them.
      insertRunRow("r1", "pending", "run-1");
      insertRunRow("loose", "pending", "");

      const mod = await import("~/shared/db/measurements-storage");
      expect(await mod.getMeasurementIdsByRunId("")).toEqual([]);
    });

    it("rejects when the query fails, so the caller doesn't act on nothing", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.prepare("DROP TABLE measurements").run();
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.getMeasurementIdsByRunId("run-1")).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // getMeasurementIds
  // ---------------------------------------------------------------------------

  describe("getMeasurementIds", () => {
    it("returns the ids of every row in the requested statuses", async () => {
      insertRow("p1", "pending");
      insertRow("f1", "failed");
      insertRow("s1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      const ids = await mod.getMeasurementIds(["pending", "failed"]);

      expect(ids.sort()).toEqual(["f1", "p1"]);
    });

    it("returns ids without decoding payloads", async () => {
      sqlite
        .prepare(
          `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at, questions_text, has_comment, day_key)
           VALUES ('undecodable', 'pending', 'test/topic', 'not a payload', 'Test Experiment', 'protocol-1', '2026-03-02T10:00:00.000Z', 0, NULL, 0, NULL)`,
        )
        .run();

      const mod = await import("~/shared/db/measurements-storage");

      expect(await mod.getMeasurementIds(["pending"])).toEqual(["undecodable"]);
    });

    it("returns an empty list when no status is requested", async () => {
      insertRow("p1", "pending");

      const mod = await import("~/shared/db/measurements-storage");

      expect(await mod.getMeasurementIds([])).toEqual([]);
    });

    it("rejects when the query fails, so the caller doesn't act on nothing", async () => {
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.prepare("DROP TABLE measurements").run();
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.getMeasurementIds(["pending"])).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // clearMeasurements
  // ---------------------------------------------------------------------------

  describe("clearMeasurements", () => {
    it("removes all failed rows but keeps successful ones", async () => {
      insertRow("f1", "failed");
      insertRow("f2", "failed");
      insertRow("s1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.clearMeasurements("failed");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe("s1");
    });

    it("removes all successful rows but keeps failed ones", async () => {
      insertRow("f1", "failed");
      insertRow("s1", "successful");
      insertRow("s2", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.clearMeasurements("successful");

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe("f1");
    });

    it("rejects when the delete fails, so the caller can report it", async () => {
      insertRow("s1", "successful");
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.close();
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.clearMeasurements("successful")).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // pruneExpiredMeasurements
  // ---------------------------------------------------------------------------

  describe("pruneExpiredMeasurements", () => {
    it("removes successful rows older than 7 days", async () => {
      const eightDaysAgoMs = Date.now() - 8 * 24 * 60 * 60 * 1000;
      const oneDayAgoMs = Date.now() - 1 * 24 * 60 * 60 * 1000;
      const eightDaysAgo = new Date(eightDaysAgoMs).toISOString();
      const oneDayAgo = new Date(oneDayAgoMs).toISOString();

      insertRow("old", "successful", { timestamp: eightDaysAgo, createdAt: eightDaysAgoMs });
      insertRow("recent", "successful", { timestamp: oneDayAgo, createdAt: oneDayAgoMs });

      const mod = await import("~/shared/db/measurements-storage");
      await mod.pruneExpiredMeasurements();

      const rows = sqlite.prepare("SELECT * FROM measurements").all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe("recent");
    });

    it("does not remove failed rows even if old", async () => {
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      insertRow("old-failed", "failed", {
        timestamp: eightDaysAgo,
        createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
      });

      const mod = await import("~/shared/db/measurements-storage");
      await mod.pruneExpiredMeasurements();

      const rows = sqlite.prepare("SELECT * FROM measurements").all();
      expect(rows).toHaveLength(1);
    });

    it("keeps successful rows within 7 days", async () => {
      const sixDaysAgoMs = Date.now() - 6 * 24 * 60 * 60 * 1000;
      const sixDaysAgo = new Date(sixDaysAgoMs).toISOString();
      insertRow("within-window", "successful", {
        timestamp: sixDaysAgo,
        createdAt: sixDaysAgoMs,
      });

      const mod = await import("~/shared/db/measurements-storage");
      await mod.pruneExpiredMeasurements();

      const rows = sqlite.prepare("SELECT * FROM measurements").all();
      expect(rows).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  // markAsFailed
  // ---------------------------------------------------------------------------

  describe("markAsFailed", () => {
    it("transitions a pending row to failed", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("failed");
    });

    it("leaves an already-failed row failed", async () => {
      insertRow("m1", "failed");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("failed");
    });

    it("stores the reason it was given", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("m1", "CredentialError");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.failure_reason).toBe("CredentialError");
    });

    it("replaces the reason when a failed row fails again for a new cause", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("m1", "Timeout");
      await mod.markAsFailed("m1", "CredentialError");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.failure_reason).toBe("CredentialError");
    });

    it("clears the reason when the row finally uploads", async () => {
      insertRow("m1", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("m1", "Timeout");
      await mod.markAsSuccessful("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("successful");
      expect(row.failure_reason).toBeNull();
    });

    it("is a no-op on a successful row", async () => {
      insertRow("m1", "successful");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("m1");

      const row = sqlite.prepare("SELECT * FROM measurements WHERE id = 'm1'").get() as any;
      expect(row.status).toBe("successful");
    });

    it("does not affect other rows", async () => {
      insertRow("target", "pending");
      insertRow("other", "pending");

      const mod = await import("~/shared/db/measurements-storage");
      await mod.markAsFailed("target");

      const rows = sqlite.prepare("SELECT id, status FROM measurements ORDER BY id").all() as any[];
      expect(rows.find((r) => r.id === "target")?.status).toBe("failed");
      expect(rows.find((r) => r.id === "other")?.status).toBe("pending");
    });

    it("rejects when the update fails, so the outbox can leave the row pending", async () => {
      insertRow("m1", "pending");
      const mod = await import("~/shared/db/measurements-storage");
      sqlite.close();
      const logSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());

      await expect(mod.markAsFailed("m1")).rejects.toThrow();
      logSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // legacy migration
  // ---------------------------------------------------------------------------

  describe("legacy migration", () => {
    it("migrates FAILED_UPLOAD_ keys as failed", async () => {
      vi.mocked(AsyncStorage.getAllKeys).mockResolvedValue(["FAILED_UPLOAD_legacy-f1"]);
      vi.mocked(AsyncStorage.multiGet).mockResolvedValue([
        ["FAILED_UPLOAD_legacy-f1", compressForStorage(mockMeasurement)],
      ]);

      const mod = await import("~/shared/db/measurements-storage");
      await mod.getMeasurements("failed");

      const rows = sqlite
        .prepare("SELECT * FROM measurements WHERE id = 'legacy-f1'")
        .all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("failed");
      expect(AsyncStorage.multiRemove).toHaveBeenCalledWith(["FAILED_UPLOAD_legacy-f1"]);
    });

    it("migrates SUCCESSFUL_UPLOAD_ keys as successful", async () => {
      vi.mocked(AsyncStorage.getAllKeys).mockResolvedValue(["SUCCESSFUL_UPLOAD_legacy-s1"]);
      vi.mocked(AsyncStorage.multiGet).mockResolvedValue([
        ["SUCCESSFUL_UPLOAD_legacy-s1", compressForStorage(mockMeasurement)],
      ]);

      const mod = await import("~/shared/db/measurements-storage");
      await mod.getMeasurements("successful");

      const rows = sqlite
        .prepare("SELECT * FROM measurements WHERE id = 'legacy-s1'")
        .all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("successful");
      expect(AsyncStorage.multiRemove).toHaveBeenCalledWith(["SUCCESSFUL_UPLOAD_legacy-s1"]);
    });

    it("migrates both prefixes in a single migration run with correct statuses", async () => {
      vi.mocked(AsyncStorage.getAllKeys).mockResolvedValue([
        "FAILED_UPLOAD_legacy-f1",
        "SUCCESSFUL_UPLOAD_legacy-s1",
        "UNRELATED_KEY",
      ]);
      vi.mocked(AsyncStorage.multiGet)
        .mockResolvedValueOnce([["FAILED_UPLOAD_legacy-f1", compressForStorage(mockMeasurement)]])
        .mockResolvedValueOnce([
          ["SUCCESSFUL_UPLOAD_legacy-s1", compressForStorage(mockMeasurement)],
        ]);

      const mod = await import("~/shared/db/measurements-storage");
      await mod.getMeasurements("failed"); // triggers migration

      const rows = sqlite.prepare("SELECT id, status FROM measurements ORDER BY id").all() as any[];
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === "legacy-f1")?.status).toBe("failed");
      expect(rows.find((r) => r.id === "legacy-s1")?.status).toBe("successful");
    });

    it("ignores keys that do not match any known prefix", async () => {
      vi.mocked(AsyncStorage.getAllKeys).mockResolvedValue(["UNRELATED_KEY", "OTHER_KEY"]);

      const mod = await import("~/shared/db/measurements-storage");
      await mod.getMeasurements("failed");

      const rows = sqlite.prepare("SELECT * FROM measurements").all();
      expect(rows).toHaveLength(0);
      expect(AsyncStorage.multiRemove).not.toHaveBeenCalled();
    });

    it("migrates a legacy entry with an invalid timestamp and auto-fills created_at", async () => {
      const invalidTimestampMeasurement = {
        ...mockMeasurement,
        metadata: { ...mockMeasurement.metadata, timestamp: "not-a-date" },
      };

      vi.mocked(AsyncStorage.getAllKeys).mockResolvedValue(["FAILED_UPLOAD_legacy-bad-ts"]);
      vi.mocked(AsyncStorage.multiGet).mockResolvedValue([
        ["FAILED_UPLOAD_legacy-bad-ts", compressForStorage(invalidTimestampMeasurement)],
      ]);

      const mod = await import("~/shared/db/measurements-storage");
      await mod.getMeasurements("failed");

      const rows = sqlite
        .prepare("SELECT * FROM measurements WHERE id = 'legacy-bad-ts'")
        .all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("failed");
      // created_at must not be null: the invalid timestamp is excluded from the
      // insert and Drizzle's $defaultFn fills in the current time instead.
      expect(rows[0].created_at).not.toBeNull();
      expect(AsyncStorage.multiRemove).toHaveBeenCalledWith(["FAILED_UPLOAD_legacy-bad-ts"]);
    });

    it("runs migration exactly once regardless of how many functions are called", async () => {
      vi.mocked(AsyncStorage.getAllKeys).mockResolvedValue(["FAILED_UPLOAD_once"]);
      vi.mocked(AsyncStorage.multiGet).mockResolvedValue([
        ["FAILED_UPLOAD_once", compressForStorage(mockMeasurement)],
      ]);

      const mod = await import("~/shared/db/measurements-storage");
      await mod.getMeasurements("failed");
      await mod.getMeasurements("successful");
      await mod.saveMeasurement(mockMeasurement, "failed");

      expect(AsyncStorage.getAllKeys).toHaveBeenCalledTimes(1);
    });
  });
});

// =============================================================================
// Migration upgrade path: seed a v0 DB, run 0001, verify data + CHECK constraint
// =============================================================================

describe("0001_add_pending_status migration — upgrade path", () => {
  const m0000Sql = readFileSync(
    resolve(__dirname, "../../../drizzle/0000_outgoing_firebird.sql"),
    "utf-8",
  );
  const m0001Sql = readFileSync(
    resolve(__dirname, "../../../drizzle/0001_add_pending_status.sql"),
    "utf-8",
  );

  function applyMigration(target: ReturnType<typeof Database>, sql: string) {
    target.exec(sql.replace(/-->\s*statement-breakpoint/g, ""));
  }

  function seedV0Rows(target: ReturnType<typeof Database>) {
    const stmt = target.prepare(
      `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    stmt.run("a", "failed", "topic/a", "{}", "Exp", "P", "2026-03-01T10:00:00Z", 1000);
    stmt.run("b", "uploading", "topic/b", "{}", "Exp", "P", "2026-03-01T11:00:00Z", 2000);
    stmt.run("c", "successful", "topic/c", "{}", "Exp", "P", "2026-03-01T12:00:00Z", 3000);
  }

  it("preserves every existing row with its original status", () => {
    const target = new Database(":memory:");
    applyMigration(target, m0000Sql);
    seedV0Rows(target);

    applyMigration(target, m0001Sql);

    const rows = target.prepare("SELECT id, status FROM measurements ORDER BY id").all() as {
      id: string;
      status: string;
    }[];
    expect(rows).toEqual([
      { id: "a", status: "failed" },
      { id: "b", status: "uploading" },
      { id: "c", status: "successful" },
    ]);
  });

  it("preserves every non-status column (topic, measurement_result, timestamps, etc.)", () => {
    const target = new Database(":memory:");
    applyMigration(target, m0000Sql);
    seedV0Rows(target);

    applyMigration(target, m0001Sql);

    const a = target.prepare("SELECT * FROM measurements WHERE id = 'a'").get() as any;
    expect(a).toMatchObject({
      id: "a",
      status: "failed",
      topic: "topic/a",
      measurement_result: "{}",
      experiment_name: "Exp",
      protocol_name: "P",
      timestamp: "2026-03-01T10:00:00Z",
      created_at: 1000,
    });
  });

  it("activates the CHECK constraint after migration (rejects unknown statuses)", () => {
    const target = new Database(":memory:");
    applyMigration(target, m0000Sql);
    seedV0Rows(target);

    // Pre-migration: SQLite has no CHECK so anything goes.
    expect(() =>
      target
        .prepare(
          `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at)
           VALUES ('pre', 'gibberish', 't', '{}', 'e', 'p', '2026-01-01', 0)`,
        )
        .run(),
    ).not.toThrow();
    target.prepare("DELETE FROM measurements WHERE id = 'pre'").run();

    applyMigration(target, m0001Sql);

    // Post-migration: same gibberish is rejected.
    expect(() =>
      target
        .prepare(
          `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at)
           VALUES ('post', 'gibberish', 't', '{}', 'e', 'p', '2026-01-01', 0)`,
        )
        .run(),
    ).toThrow(/CHECK constraint/i);
  });

  it("accepts the new 'pending' status after migration", () => {
    const target = new Database(":memory:");
    applyMigration(target, m0000Sql);
    seedV0Rows(target);
    applyMigration(target, m0001Sql);

    expect(() =>
      target
        .prepare(
          `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at)
           VALUES ('p1', 'pending', 't', '{}', 'e', 'p', '2026-01-01', 0)`,
        )
        .run(),
    ).not.toThrow();
    const row = target.prepare("SELECT status FROM measurements WHERE id = 'p1'").get() as any;
    expect(row.status).toBe("pending");
  });

  it("is safely re-runnable: data + constraint survive a second apply", () => {
    // Drizzle's mobile migrator tracks applied migrations and won't normally
    // re-run a tagged migration, but we still want the SQL itself to be
    // re-runnable without corrupting data — the recreate-then-rename pattern
    // is naturally idempotent because each apply rebuilds the table fresh
    // from the current rows.
    const target = new Database(":memory:");
    applyMigration(target, m0000Sql);
    seedV0Rows(target);
    applyMigration(target, m0001Sql);
    applyMigration(target, m0001Sql); // second run

    const rows = target.prepare("SELECT id, status FROM measurements ORDER BY id").all() as {
      id: string;
      status: string;
    }[];
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
    // Constraint still enforced after the second apply.
    expect(() =>
      target
        .prepare(
          `INSERT INTO measurements (id, status, topic, measurement_result, experiment_name, protocol_name, timestamp, created_at)
           VALUES ('post', 'gibberish', 't', '{}', 'e', 'p', '2026-01-01', 0)`,
        )
        .run(),
    ).toThrow(/CHECK constraint/i);
  });
});
