import React from "react";
import { View } from "react-native";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { FlowNode } from "~/shared/measurements/flow-node";

import { AnalysisNode } from "../flow-nodes/analysis-node/analysis-node";
import { BranchNode } from "../flow-nodes/branch-node/branch-node";
import { CommandNode } from "../flow-nodes/command-node/command-node";
import { InstructionNode } from "../flow-nodes/instruction-node";
import { MeasurementNode } from "../flow-nodes/measurement-node/measurement-node";
import { QuestionNode } from "../flow-nodes/question-node/question-node";

interface ActiveStateProps {
  currentNode: FlowNode;
}

function renderNode(currentNode: FlowNode, isDispatchTarget: boolean) {
  switch (currentNode.type) {
    case "question":
      // One instance per question: its search text and a scanned code do not belong to the next.
      return <QuestionNode key={currentNode.id} node={currentNode} />;
    case "analysis":
      // One instance per step: what a step accepted, its comment and its dialogs belong to it.
      return (
        <AnalysisNode key={currentNode.id} content={currentNode.content} nodeId={currentNode.id} />
      );
    case "branch":
      return <BranchNode node={currentNode} />;
    case "instruction":
      return <InstructionNode content={currentNode.content} />;
    case "measurement":
      // A measurement node carries either a protocol reference or an inline
      // device command; the latter runs through the lightweight CommandNode,
      // except as a dispatch target, where the multi-device MeasurementNode
      // runs each device's own payload.
      if (currentNode.content?.command && !isDispatchTarget) {
        // One instance per command: the reply of one does not belong to the next.
        return (
          <CommandNode
            key={currentNode.id}
            content={currentNode.content.command}
            nodeId={currentNode.id}
          />
        );
      }
      return <MeasurementNode content={currentNode.content} nodeId={currentNode.id} />;
    default:
      return null;
  }
}

export function ActiveState({ currentNode }: ActiveStateProps) {
  const isDispatchTarget = useMeasurementFlowStore(
    (s) => s.devicePlan?.some((p) => p.targetCellId === currentNode.id) ?? false,
  );
  // Each node controls its own navigation/actions; no shared footer here.
  return <View className="flex-1">{renderNode(currentNode, isDispatchTarget)}</View>;
}
