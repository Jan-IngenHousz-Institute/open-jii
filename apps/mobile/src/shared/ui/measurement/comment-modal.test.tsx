import { render, screen, fireEvent, act } from "@testing-library/react-native";
import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { SheetProps } from "~/shared/ui/sheet";

import { CommentModal } from "./comment-modal";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        "recentMeasurements:commentModal.title": "Add comment",
        "recentMeasurements:commentModal.answersLabel": "Answers: ",
        "recentMeasurements:commentModal.experimentLabel": "Experiment: ",
        "recentMeasurements:commentModal.measurementDoneLabel": "Measurement done: ",
        "recentMeasurements:commentModal.placeholder": "Enter your comment here...",
        "recentMeasurements:commentModal.saveButton": "Save comment",
        "recentMeasurements:list.noQuestionsAnswered": "No questions answered",
        "common:cancel": "Cancel",
      };
      return map[key] ?? key;
    },
  }),
}));

vi.mock("@gorhom/bottom-sheet", () => ({ BottomSheetTextInput: TextInput }));

vi.mock("~/shared/ui/sheet", () => ({
  Sheet: ({ children, title, onClose }: SheetProps) => (
    <View>
      <Text>{title}</Text>
      <Pressable accessibilityLabel="close" onPress={onClose} />
      {children}
    </View>
  ),
}));

const defaultProps = {
  visible: true,
  initialText: "Existing note",
  onSave: vi.fn(),
  onCancel: vi.fn(),
  experimentName: "Photosynthesis",
  questions: [
    { question_label: "q1", question_text: "Light?", question_answer: "Sunny" },
    { question_label: "q2", question_text: "Temp?", question_answer: "23C" },
  ],
  timestamp: "2026-04-20T10:00:00.000Z",
};

describe("CommentModal", () => {
  it("renders the existing comment context", () => {
    render(<CommentModal {...defaultProps} />);

    expect(screen.getByText("Add comment")).toBeTruthy();
    expect(screen.getByPlaceholderText("Enter your comment here...").props.defaultValue).toBe(
      "Existing note",
    );
    expect(screen.getByText("Sunny | 23C")).toBeTruthy();
    expect(screen.getByText("Photosynthesis")).toBeTruthy();
    expect(screen.getByText(/Measurement done:/)).toBeTruthy();
  });

  it("calls onSave with the edited comment", async () => {
    const onSave = vi.fn();
    render(<CommentModal {...defaultProps} onSave={onSave} />);

    fireEvent.changeText(screen.getByPlaceholderText("Enter your comment here..."), "Updated note");
    fireEvent.press(screen.getByText("Save comment"));
    // handleSave defers onSave through a microtask so a synchronous throw is
    // caught too; flush it before asserting.
    await act(() => Promise.resolve());

    expect(onSave).toHaveBeenCalledWith("Updated note");
  });

  it("keeps the comment input uncontrolled so the native cursor is preserved", () => {
    render(<CommentModal {...defaultProps} initialText="Existing note" />);

    const input = screen.getByPlaceholderText("Enter your comment here...");
    expect(input.props.value).toBeUndefined();
    expect(input.props.defaultValue).toBe("Existing note");

    fireEvent.changeText(input, "Existing notes");
    const inputAfterEdit = screen.getByPlaceholderText("Enter your comment here...");
    expect(inputAfterEdit.props.value).toBeUndefined();
    expect(inputAfterEdit.props.defaultValue).toBe("Existing note");
  });

  it("saves the latest text after correcting an existing comment", async () => {
    const onSave = vi.fn();
    render(<CommentModal {...defaultProps} initialText="" onSave={onSave} />);

    const input = screen.getByPlaceholderText("Enter your comment here...");
    fireEvent.changeText(input, "50% of the plot covered by another plot");
    fireEvent.changeText(input, "25% of the plot covered by another plot");
    fireEvent.press(screen.getByText("Save comment"));
    await act(() => Promise.resolve());

    expect(onSave).toHaveBeenCalledWith("25% of the plot covered by another plot");
  });

  it("discards an unsaved draft when reopened with the same initial text", async () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <CommentModal {...defaultProps} initialText="Original" onSave={onSave} visible />,
    );

    fireEvent.changeText(screen.getByPlaceholderText("Enter your comment here..."), "Stale draft");
    rerender(
      <CommentModal {...defaultProps} initialText="Original" onSave={onSave} visible={false} />,
    );
    rerender(<CommentModal {...defaultProps} initialText="Original" onSave={onSave} visible />);

    fireEvent.press(screen.getByText("Save comment"));
    await act(() => Promise.resolve());

    expect(onSave).toHaveBeenCalledWith("Original");
  });

  it("resets the input when the initial text changes while visible", () => {
    const { rerender } = render(<CommentModal {...defaultProps} initialText="First note" />);

    fireEvent.changeText(screen.getByPlaceholderText("Enter your comment here..."), "Draft");
    rerender(<CommentModal {...defaultProps} initialText="Second note" />);

    expect(screen.getByPlaceholderText("Enter your comment here...").props.defaultValue).toBe(
      "Second note",
    );
  });

  it("renders empty answers and hides optional metadata when absent", () => {
    render(<CommentModal {...defaultProps} experimentName="" questions={[]} timestamp="" />);

    expect(screen.getByText("No questions answered")).toBeTruthy();
    expect(screen.queryByText(/Experiment:/)).toBeNull();
    expect(screen.queryByText(/Measurement done:/)).toBeNull();
  });

  it("calls onCancel when the sheet closes", () => {
    const onCancel = vi.fn();
    render(<CommentModal {...defaultProps} onCancel={onCancel} />);

    fireEvent.press(screen.getByLabelText("close"));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
