import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  hasUnresolvedSnapshotCode,
  stripSnapshotCode,
} from "~/features/measurement-flow/domain/flow-snapshots";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { useFlowAnswersStore } from "./use-flow-answers-store";
import { useFlowSnapshotsStore } from "./use-flow-snapshots-store";
import { useMeasurementFlowStore } from "./use-measurement-flow-store";

// Characterization of the AsyncStorage wire format of the persisted flow
// stores (measurement flow v3, answers v1, snapshots v1). A silent shape change
// wipes a field researcher's paused flow on rehydrate. Measurement v3
// deliberately discards older flows (v1: no workbookRunId; v2: code inside
// flowNodes, no snapshots store); update fixtures only deliberately.

const MEASUREMENT_KEY = "measurement-flow-storage";
const ANSWERS_KEY = "flow-answers-storage";

// A pre-fix v0 envelope for each store: rehydrating it must reset to defaults.
const MEASUREMENT_V0 = `{ "state": { "experimentId": "old-exp", "iterationCount": 5 }, "version": 0 }`;
const ANSWERS_V0 = `{ "state": { "answersHistory": [{ "plot": "old" }], "autoincrementSettings": { "plot": true }, "rememberAnswerSettings": {} }, "version": 0 }`;

// Current v3 envelope for a paused mid-flow session, parked on the measurement node.
// Every value differs from the store default so a key dropped from partialize
// fails its per-field assert instead of silently matching the default.
const MEASUREMENT_FIXTURE = `{
  "state": {
    "experimentId": "exp-42",
    "experimentLabel": "Greenhouse Trial B",
    "workbookVersionId": "version-17",
    "workbookId": "workbook-17",
    "workbookRunId": "run-17",
    "protocolId": "proto-7",
    "currentStep": 1,
    "flowNodes": [
      {
        "id": "node-q1",
        "name": "plant_id",
        "type": "question",
        "content": { "kind": "text", "text": "Plant ID?", "required": true, "placeholder": "P-000" },
        "isStart": true,
        "position": { "x": 0, "y": 0 }
      },
      {
        "id": "node-i1",
        "name": "clip_leaf",
        "type": "instruction",
        "content": { "text": "Clip the leaf into the sensor head." },
        "isStart": false,
        "position": { "x": 0, "y": 120 }
      },
      {
        "id": "node-m1",
        "name": "spad_reading",
        "type": "measurement",
        "content": { "params": { "averages": 3 }, "protocolId": "proto-7" },
        "isStart": false,
        "position": { "x": 0, "y": 240 }
      },
      {
        "id": "node-a1",
        "name": "spad_macro",
        "type": "analysis",
        "content": { "params": { "threshold": 40 }, "macroId": "macro-9" },
        "isStart": false,
        "position": { "x": 0, "y": 360 }
      }
    ],
    "currentFlowStep": 2,
    "iterationCount": 3,
    "isFlowFinished": true,
    "isQuestionsSubmitPending": true,
    "scanResult": { "device_name": "MultispeQ v2.0", "spad": [41.2, 39.8] },
    "scanResults": [
      {
        "device": { "id": "1002", "name": "MultispeQ #1002" },
        "result": { "device_name": "MultispeQ v2.0", "spad": [41.2, 39.8] }
      }
    ],
    "producerCellId": "node-m1",
    "cellOutputs": { "node-a1": { "spad_avg": 40.5 } },
    "isFromOverview": true,
    "overviewReturnStep": 2,
    "cells": [{ "id": "cell-b1", "type": "branch", "name": "N branch" }],
    "edges": [{ "id": "edge-1", "source": "node-q1", "target": "node-m1" }],
    "lastMatchedPath": { "label": "High N", "color": "#22c55e" },
    "branchVisitCounts": { "node-b1": 2 },
    "branchReturnStack": [{ "landing": 3, "step": 1 }],
    "passedNodeIds": ["node-q1", "node-b1", "node-m1"],
    "dispatches": { "2": { "branchTurn": 1, "consumedNodeIds": ["node-m2"] } }
  },
  "version": 3
}`;

// v0 envelope after two completed answer iterations with per-question
// autoincrement/remember toggles.
const ANSWERS_FIXTURE = `{
  "state": {
    "answersHistory": [
      { "plant_id": "P-001", "leaf_count": "4" },
      { "plant_id": "P-002", "leaf_count": "6" }
    ],
    "autoincrementSettings": { "plant_id": true, "leaf_count": false },
    "rememberAnswerSettings": { "leaf_count": true, "plant_id": false }
  },
  "version": 1
}`;

const MEASUREMENT_STATE = (JSON.parse(MEASUREMENT_FIXTURE) as { state: Record<string, unknown> })
  .state;
const MEASUREMENT_V1_WITHOUT_RUN = `{ "state": { "experimentId": "exp-v1", "currentFlowStep": 3, "scanResult": { "sample": [{ "phi2": 0.8 }] } }, "version": 1 }`;

// Dropped from the persisted slice (uploads now resolve it from the exact
// producer measurement node). The fixture keeps it so we prove legacy
// payloads still rehydrate; the app neither reads nor re-writes it.
const LEGACY_ONLY_KEYS = ["protocolId"];
const EXPECTED_WRITTEN_STATE = Object.fromEntries(
  Object.entries(MEASUREMENT_STATE).filter(([key]) => !LEGACY_ONLY_KEYS.includes(key)),
);
const ANSWERS_STATE = (JSON.parse(ANSWERS_FIXTURE) as { state: Record<string, unknown> }).state;

async function readEnvelope(key: string): Promise<Record<string, unknown>> {
  // persist's write-back lands a microtask after setState; poll until it does.
  const raw = await vi.waitFor(async () => {
    const value = await AsyncStorage.getItem(key);
    if (value === null) throw new Error("persist write-back has not landed yet");
    return value;
  });
  return JSON.parse(raw) as Record<string, unknown>;
}

describe("measurement-flow-storage v3 wire format", () => {
  beforeAll(async () => {
    await AsyncStorage.setItem(MEASUREMENT_KEY, MEASUREMENT_FIXTURE);
    await useMeasurementFlowStore.persist.rehydrate();
  });

  it.each(Object.keys(EXPECTED_WRITTEN_STATE))("rehydrates persisted field %s", (key) => {
    const state = useMeasurementFlowStore.getState() as unknown as Record<string, unknown>;
    expect(state[key]).toEqual(MEASUREMENT_STATE[key]);
  });

  it("tolerates legacy payloads carrying the removed protocolId key", () => {
    // Rehydration of the fixture above (which includes protocolId) must not
    // throw or disturb the managed fields; the key is simply ignored.
    const state = useMeasurementFlowStore.getState() as unknown as Record<string, unknown>;
    expect(state.experimentId).toBe("exp-42");
  });

  it("round-trips the envelope unchanged through partialize", async () => {
    await AsyncStorage.removeItem(MEASUREMENT_KEY);
    useMeasurementFlowStore.setState({}); // identity write still runs partialize + setItem
    const envelope = await readEnvelope(MEASUREMENT_KEY);
    expect(Object.keys(envelope).sort()).toEqual(["state", "version"]);
    expect(envelope.version).toBe(3);
    expect(envelope.state).toEqual(EXPECTED_WRITTEN_STATE);
  });

  it("persists exactly the known field set", () => {
    const { partialize } = useMeasurementFlowStore.persist.getOptions();
    if (!partialize) throw new Error("store no longer configures partialize");
    const persisted = partialize(useMeasurementFlowStore.getState()) as Record<string, unknown>;
    // Adding a persisted field must update this list AND the fixture above.
    expect(Object.keys(persisted).sort()).toEqual([
      "branchReturnStack",
      "branchVisitCounts",
      "cellOutputs",
      "cells",
      "currentFlowStep",
      "currentStep",
      "dispatches",
      "edges",
      "experimentId",
      "experimentLabel",
      "flowNodes",
      "isFlowFinished",
      "isFromOverview",
      "isQuestionsSubmitPending",
      "iterationCount",
      "lastMatchedPath",
      "overviewReturnStep",
      "passedNodeIds",
      "producerCellId",
      "scanResult",
      "scanResults",
      "workbookId",
      "workbookRunId",
      "workbookVersionId",
    ]);
  });
});

// Nodes as hydrateFlowNodes leaves them in memory (code attached) and as
// partialize writes them to disk (code stripped).
const HYDRATED_NODES = [
  {
    id: "node-m1",
    name: "spad_reading",
    type: "measurement",
    content: {
      params: { averages: 3 },
      protocolId: "proto-7",
      protocol: { code: [{ pulses: [1, 2] }], name: "SPAD", family: "multispeq" },
    },
    isStart: false,
  },
  {
    id: "node-a1",
    name: "spad_macro",
    type: "analysis",
    content: {
      params: { threshold: 40 },
      macroId: "macro-9",
      macro: {
        id: "macro-9",
        name: "SPAD macro",
        filename: "macro-9.py",
        language: "python",
        code: "print(1)",
      },
    },
    isStart: false,
  },
] as unknown as FlowNode[];
const STRIPPED_NODES = stripSnapshotCode(HYDRATED_NODES);

describe("measurement-flow-storage strips snapshot code from flowNodes", () => {
  async function persistedFlowNodes(): Promise<Record<string, any>[]> {
    await AsyncStorage.removeItem(MEASUREMENT_KEY);
    useMeasurementFlowStore.setState({}); // identity write still runs partialize + setItem
    const envelope = await readEnvelope(MEASUREMENT_KEY);
    return (envelope.state as { flowNodes: Record<string, any>[] }).flowNodes;
  }

  it("writes protocol/macro without a code key", async () => {
    useMeasurementFlowStore.setState({ flowNodes: HYDRATED_NODES });

    const [measurement, analysis] = await persistedFlowNodes();

    expect(measurement.content.protocol).toStrictEqual({ name: "SPAD", family: "multispeq" });
    expect(analysis.content.macro).toStrictEqual({
      id: "macro-9",
      name: "SPAD macro",
      filename: "macro-9.py",
      language: "python",
    });
    // Absent, not null: null would round-trip as "resolved, empty".
    expect("code" in measurement.content.protocol).toBe(false);
    expect("code" in analysis.content.macro).toBe(false);
    expect(measurement.content).toMatchObject({
      params: { averages: 3 },
      protocolId: "proto-7",
    });
    expect(analysis.content).toMatchObject({ params: { threshold: 40 }, macroId: "macro-9" });
  });

  it("keeps the code in memory after setFlowGraph; only the storage copy is stripped", async () => {
    useMeasurementFlowStore
      .getState()
      .setFlowGraph(HYDRATED_NODES, [], [], "version-17", "workbook-17");

    const inMemory = useMeasurementFlowStore.getState().flowNodes;
    expect(inMemory[0].content.protocol.code).toEqual([{ pulses: [1, 2] }]);
    expect(inMemory[1].content.macro.code).toBe("print(1)");

    const [measurement] = await persistedFlowNodes();
    expect(measurement.content.protocol.code).toBeUndefined();
  });

  it("rehydrates a v3 payload with stripped nodes as unresolved, ready for the snapshots store", async () => {
    const stripped = JSON.stringify({
      state: { ...MEASUREMENT_STATE, flowNodes: STRIPPED_NODES },
      version: 3,
    });
    await AsyncStorage.setItem(MEASUREMENT_KEY, stripped);
    await useMeasurementFlowStore.persist.rehydrate();

    const { flowNodes } = useMeasurementFlowStore.getState();
    expect(flowNodes[0].content.protocol.code).toBeUndefined();
    expect(hasUnresolvedSnapshotCode(flowNodes)).toBe(true);
  });
});

describe("measurement-flow-storage migration to v3", () => {
  it("drops an active v1 flow and returns to experiment selection", async () => {
    await AsyncStorage.setItem(MEASUREMENT_KEY, MEASUREMENT_V1_WITHOUT_RUN);
    await useMeasurementFlowStore.persist.rehydrate();

    const state = useMeasurementFlowStore.getState();
    expect(state.experimentId).toBeUndefined();
    expect(state.workbookRunId).toBeUndefined();
    expect(state.scanResult).toBeUndefined();
    expect(state.currentFlowStep).toBe(0);
    expect(state.flowNodes).toEqual([]);

    const envelope = await readEnvelope(MEASUREMENT_KEY);
    expect(envelope.version).toBe(3);
    expect(envelope.state).toMatchObject({
      currentFlowStep: 0,
      flowNodes: [],
      iterationCount: 0,
    });
  });

  // A v2 flow kept its code inside flowNodes and has no snapshots store entry.
  // Its first write on this build would strip that code with nothing to
  // re-hydrate from, so the upgrade drops it rather than stranding the user at
  // "Can't resume this flow" after their next step.
  it("drops an active v2 flow that still carries code inside flowNodes", async () => {
    const v2WithCode = JSON.stringify({
      state: { ...MEASUREMENT_STATE, flowNodes: HYDRATED_NODES },
      version: 2,
    });
    await AsyncStorage.setItem(MEASUREMENT_KEY, v2WithCode);
    await useMeasurementFlowStore.persist.rehydrate();

    const state = useMeasurementFlowStore.getState();
    expect(state.experimentId).toBeUndefined();
    expect(state.flowNodes).toEqual([]);

    const envelope = await readEnvelope(MEASUREMENT_KEY);
    expect(envelope.version).toBe(3);
    expect(envelope.state).toMatchObject({ currentFlowStep: 0, flowNodes: [] });
  });
});

describe("flow-answers-storage v1 wire format", () => {
  beforeAll(async () => {
    await AsyncStorage.setItem(ANSWERS_KEY, ANSWERS_FIXTURE);
    await useFlowAnswersStore.persist.rehydrate();
  });

  it.each(Object.keys(ANSWERS_STATE))("rehydrates persisted field %s", (key) => {
    const state = useFlowAnswersStore.getState() as unknown as Record<string, unknown>;
    expect(state[key]).toEqual(ANSWERS_STATE[key]);
  });

  it("round-trips the envelope unchanged through partialize", async () => {
    await AsyncStorage.removeItem(ANSWERS_KEY);
    useFlowAnswersStore.setState({}); // identity write still runs partialize + setItem
    const envelope = await readEnvelope(ANSWERS_KEY);
    expect(Object.keys(envelope).sort()).toEqual(["state", "version"]);
    expect(envelope.version).toBe(1);
    expect(envelope.state).toEqual(ANSWERS_STATE);
  });

  it("persists exactly the known field set", () => {
    const { partialize } = useFlowAnswersStore.persist.getOptions();
    if (!partialize) throw new Error("store no longer configures partialize");
    const persisted = partialize(useFlowAnswersStore.getState()) as Record<string, unknown>;
    // Adding a persisted field must update this list AND the fixture above.
    expect(Object.keys(persisted).sort()).toEqual([
      "answersHistory",
      "autoincrementSettings",
      "rememberAnswerSettings",
    ]);
  });
});

// The flow's protocol/macro code, written once per flow so resume never needs
// the workbook-version query cache. A shape change here silently breaks
// offline resume for a paused flow.
describe("measurement-flow-snapshots-storage v1 wire format", () => {
  const SNAPSHOTS_KEY = "measurement-flow-snapshots-storage";
  const SNAPSHOTS_FIXTURE = `{
    "state": {
      "workbookVersionId": "version-17",
      "entitySnapshots": {
        "protocols": { "proto-7": { "code": [{ "pulses": [1, 2] }], "family": "multispeq" } },
        "macros": { "macro-9": { "code": "print(1)", "language": "python" } }
      }
    },
    "version": 1
  }`;
  const SNAPSHOTS_STATE = (JSON.parse(SNAPSHOTS_FIXTURE) as { state: Record<string, unknown> })
    .state;

  beforeAll(async () => {
    await AsyncStorage.setItem(SNAPSHOTS_KEY, SNAPSHOTS_FIXTURE);
    await useFlowSnapshotsStore.persist.rehydrate();
  });

  it.each(Object.keys(SNAPSHOTS_STATE))("rehydrates persisted field %s", (key) => {
    const state = useFlowSnapshotsStore.getState() as unknown as Record<string, unknown>;
    expect(state[key]).toEqual(SNAPSHOTS_STATE[key]);
  });

  it("round-trips the envelope unchanged through partialize", async () => {
    await AsyncStorage.removeItem(SNAPSHOTS_KEY);
    useFlowSnapshotsStore.setState({}); // identity write still runs partialize + setItem
    const envelope = await readEnvelope(SNAPSHOTS_KEY);
    expect(Object.keys(envelope).sort()).toEqual(["state", "version"]);
    expect(envelope.version).toBe(1);
    expect(envelope.state).toEqual(SNAPSHOTS_STATE);
  });

  it("persists exactly the known field set", () => {
    const { partialize } = useFlowSnapshotsStore.persist.getOptions();
    if (!partialize) throw new Error("store no longer configures partialize");
    const persisted = partialize(useFlowSnapshotsStore.getState()) as Record<string, unknown>;
    expect(Object.keys(persisted).sort()).toEqual(["entitySnapshots", "workbookVersionId"]);
  });

  it("clear() empties both fields", async () => {
    useFlowSnapshotsStore.getState().clear();
    const state = useFlowSnapshotsStore.getState();
    expect(state.workbookVersionId).toBeUndefined();
    expect(state.entitySnapshots).toBeUndefined();
    const envelope = await readEnvelope(SNAPSHOTS_KEY);
    expect(envelope.state).toEqual({});
  });
});

// Version upgrades deliberately discard flows persisted by pre-fix builds
// (they can hold a mis-seeded plot or a stale "Experiment" name). These run
// last: rehydrating a v0 payload resets the singleton stores to defaults.
describe("flow stores discard pre-fix v0 payloads on upgrade", () => {
  it("resets the measurement flow store to initial state", async () => {
    await AsyncStorage.setItem(MEASUREMENT_KEY, MEASUREMENT_V0);
    await useMeasurementFlowStore.persist.rehydrate();
    const state = useMeasurementFlowStore.getState();
    expect(state.experimentId).toBeUndefined();
    expect(state.iterationCount).toBe(0);
    expect(state.flowNodes).toEqual([]);
  });

  it("clears the answer history", async () => {
    await AsyncStorage.setItem(ANSWERS_KEY, ANSWERS_V0);
    await useFlowAnswersStore.persist.rehydrate();
    const state = useFlowAnswersStore.getState();
    expect(state.answersHistory).toEqual([]);
    expect(state.autoincrementSettings).toEqual({});
    expect(state.rememberAnswerSettings).toEqual({});
  });
});

describe("a flow that the version before passedNodeIds paused", () => {
  // Exactly what that version saved for: measure at a, answer q, macro m, branch b, pause at z.
  const PAUSED_AT_Z = `{
    "state": {
      "experimentId": "exp-1",
      "experimentLabel": "Trial",
      "workbookVersionId": "v1",
      "workbookId": "w1",
      "workbookRunId": "run-1",
      "currentStep": 0,
      "flowNodes": [
        { "id": "a", "name": "a", "type": "measurement", "content": { "params": {}, "protocolId": "p1", "protocol": { "name": "Short" } }, "isStart": true },
        { "id": "q", "name": "q", "type": "question", "content": { "kind": "text", "text": "Plot?", "required": true }, "isStart": false },
        { "id": "m", "name": "m", "type": "analysis", "content": { "params": {}, "macroId": "k1", "macro": { "id": "k1", "name": "k", "filename": "k.py", "language": "python" } }, "isStart": false },
        { "id": "b", "name": "b", "type": "branch", "content": {}, "isStart": false },
        { "id": "z", "name": "z", "type": "measurement", "content": { "params": {}, "protocolId": "p2" }, "isStart": false }
      ],
      "currentFlowStep": 4,
      "iterationCount": 0,
      "isFlowFinished": false,
      "isQuestionsSubmitPending": false,
      "scanResult": { "phi2": 0.7 },
      "scanResults": [{ "device": { "id": "d0", "name": "MultispeQ" }, "result": { "phi2": 0.7 } }],
      "producerCellId": "a",
      "cellOutputs": { "m": { "ratio": 1.2 } },
      "isFromOverview": false,
      "cells": [],
      "edges": [],
      "branchVisitCounts": { "b": 1 },
      "branchReturnStack": [{ "landing": 4, "step": 2 }]
    },
    "version": 3
  }`;

  const store = () => useMeasurementFlowStore.getState();
  const resume = async (changes: Record<string, unknown> = {}) => {
    // A cold start cannot inherit a return position from a previous test.
    useMeasurementFlowStore.setState(useMeasurementFlowStore.getInitialState(), true);
    const { state } = JSON.parse(PAUSED_AT_Z) as { state: Record<string, unknown> };
    const saved = JSON.stringify({ state: { ...state, ...changes }, version: 3 });
    await AsyncStorage.setItem(MEASUREMENT_KEY, saved);
    await useMeasurementFlowStore.persist.rehydrate();
  };
  // The step that changing the answer to q leads back to.
  const changeAnswer = () => {
    store().navigateToQuestionFromOverview(store().flowNodes.findIndex((n) => n.id === "q"));
    store().returnToOverview();
    return store().flowNodes[store().currentFlowStep].id;
  };
  const TYPES: Record<string, string> = { q: "question", m: "analysis", b: "branch" };
  const nodes = (...ids: string[]) =>
    ids.map((id) => ({ id, name: id, type: TYPES[id[0]] ?? "measurement", content: {} }));

  it("goes back to the measurement that fed the macro, without the old results", async () => {
    await resume();
    expect(changeAnswer()).toBe("a");
    expect(store()).toMatchObject({ cellOutputs: {}, branchVisitCounts: {}, passedNodeIds: [] });
    expect(store().scanResult).toBeUndefined();
  });

  it("recovers a macro when the update interrupted an edit from the overview", async () => {
    await resume({
      isFromOverview: true,
      currentFlowStep: 1,
      overviewReturnStep: 4,
      branchReturnStack: [],
    });
    store().returnToOverview();
    expect(store().currentFlowStep).toBe(0);
    expect(store().cellOutputs).toEqual({});
    expect(store().branchVisitCounts).toEqual({});
  });

  it("replans both devices when a legacy edit erased the jump to their round", async () => {
    await resume({
      flowNodes: nodes("b1", "a", "x", "q", "m", "b", "z"),
      isFromOverview: true,
      currentFlowStep: 3,
      overviewReturnStep: 6,
      branchVisitCounts: { b1: 1, b: 1 },
      branchReturnStack: [],
      scanResults: [
        { device: { id: "d0" }, protocolId: "a", result: { phi2: 0.7 } },
        { device: { id: "d1" }, protocolId: "x", result: { phi2: 0.8 } },
      ],
    });
    store().returnToOverview();
    expect(store().currentFlowStep).toBe(0);
    expect(store().cellOutputs).toEqual({});
    expect(store().scanResults).toBeUndefined();
  });

  it("clears stale results when an old edit has no saved return position", async () => {
    await resume({
      isFromOverview: true,
      currentFlowStep: 1,
      flowNodes: nodes("a", "q", "m", "z"),
      branchVisitCounts: {},
      branchReturnStack: [],
    });
    store().returnToOverview();
    expect(store()).toMatchObject({ currentFlowStep: 0, passedNodeIds: [] });
    expect(store().cellOutputs).toEqual({});
    expect(store().scanResult).toBeUndefined();
  });

  it("goes back to the branch when it skipped the macro", async () => {
    await resume({
      flowNodes: nodes("a", "q", "b", "m", "z"),
      cellOutputs: {},
      branchReturnStack: [{ landing: 4, step: 1 }],
    });
    expect(changeAnswer()).toBe("b");
    expect(store().scanResult).toEqual({ phi2: 0.7 });
  });

  it("goes back to the first measurement that used the answer", async () => {
    await resume({
      flowNodes: nodes("q", "a", "a2", "z"),
      currentFlowStep: 3,
      producerCellId: "a2",
      branchVisitCounts: {},
      branchReturnStack: [],
    });
    expect(changeAnswer()).toBe("a");
  });

  // b led to y. Returning to y itself, or to x, could run a protocol that is not meant here.
  it.each([
    ["with the jump of the branch", [{ landing: 2, step: -1 }]],
    ["without it", []],
  ])("lets the branch choose the protocol again, %s", async (_, branchReturnStack) => {
    await resume({
      flowNodes: nodes("b", "x", "y", "q", "m", "a", "z"),
      currentFlowStep: 6,
      branchReturnStack,
    });
    expect(changeAnswer()).toBe("b");
  });

  it("replays the branch instead of broadcasting a protocol skipped in a device round", async () => {
    // At a, two devices already ran a and x. The old version saved no record of that skip.
    await resume({
      flowNodes: nodes("b", "a", "q", "x", "y", "z"),
      currentFlowStep: 5,
      producerCellId: "y",
      cellOutputs: {},
      branchReturnStack: [{ landing: 1, step: -1 }],
    });
    expect(changeAnswer()).toBe("b");
    expect(store().scanResult).toBeUndefined();
  });

  it.each([{ b: 2 }, { b: 1, b2: 1 }])(
    "replays a loop when the order of its scans was never saved (%j)",
    async (branchVisitCounts) => {
      await resume({
        flowNodes: nodes("b", "a", "q", "x", "m", "z", "b2"),
        currentFlowStep: 5,
        producerCellId: "x",
        branchVisitCounts,
        branchReturnStack: [],
      });
      expect(changeAnswer()).toBe("b");
      expect(store().cellOutputs).toEqual({});
    },
  );

  it("keeps a list that was saved, also an empty one", async () => {
    await resume({ passedNodeIds: [] });
    expect(store().passedNodeIds).toEqual([]);
    expect(changeAnswer()).toBe("z");
  });
});
