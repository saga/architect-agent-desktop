import { Component, type ReactNode } from "react";
import { Alert, Button } from "antd";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Short label shown in the fallback, e.g. the failing card/window name. */
  title?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Localizes render failures: a broken card/chart/window shows a recoverable
 * warning (with retry) instead of white-screening the whole Electron window.
 * Wrap the root window component and each agent-controlled card surface.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error("Render error boundary caught:", error);
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <Alert
        type="error"
        showIcon
        message={this.props.title ?? "此区域渲染失败"}
        description={this.state.error.message}
        action={<Button size="small" onClick={this.reset}>重试</Button>}
      />
    );
  }
}
