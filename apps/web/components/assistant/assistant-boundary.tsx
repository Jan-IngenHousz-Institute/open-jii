import * as React from "react";

/** What cannot load or draw shows its fallback and must not take what stands around it down. */
export class AssistantBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasFailed: boolean }
> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render() {
    return this.state.hasFailed ? this.props.fallback : this.props.children;
  }
}
