import * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { createLogger } from "~/shared/observability/logger";
import { Text } from "~/shared/ui/text";

const log = createLogger("error-boundary");

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
  info: React.ErrorInfo | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // The boundary catches the error, so nothing else reports it; the Error keeps its real stack.
    log.error("render error", {
      err: error,
      stack: error.stack,
      componentStack: info.componentStack,
    });
    this.setState({ info });
  }

  reset = () => this.setState({ error: null, info: null });

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;

    return (
      <View className="bg-background flex-1 p-6">
        <Text className="text-destructive mb-2 text-xl font-semibold">Something broke</Text>
        <Text className="text-muted-foreground mb-4 text-sm">{error.message}</Text>
        {/* Raw JS / component stacks are a privacy leak in production builds
            (they can expose source paths and internals to end users). Show
            them only in development; the full stack is always logged via
            componentDidCatch regardless. */}
        {__DEV__ ? (
          <ScrollView className="bg-muted mb-4 max-h-96 rounded-lg p-3">
            <Text className="text-foreground text-xs" selectable>
              {error.stack}
            </Text>
            {info?.componentStack ? (
              <Text className="text-foreground mt-3 text-xs" selectable>
                {info.componentStack}
              </Text>
            ) : null}
          </ScrollView>
        ) : null}
        <Pressable className="bg-primary rounded-lg px-6 py-3" onPress={this.reset}>
          <Text className="text-primary-foreground text-center font-semibold">Try again</Text>
        </Pressable>
      </View>
    );
  }
}

let installed = false;

/**
 * Catches errors that ErrorBoundary cannot: uncaught JS exceptions outside
 * the React tree (async callbacks, event listeners, native bridge calls)
 * and unhandled promise rejections. Logs full stack so a stray
 * `.length of undefined` shows where it originates.
 */
export function installGlobalErrorHandlers() {
  if (installed) return;
  installed = true;

  const errorUtils = (
    global as unknown as {
      ErrorUtils?: {
        getGlobalHandler: () => (error: Error, isFatal?: boolean) => void;
        setGlobalHandler: (handler: (error: Error, isFatal?: boolean) => void) => void;
      };
    }
  ).ErrorUtils;

  if (errorUtils) {
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error, isFatal) => {
      log.error("global error", {
        isFatal,
        message: error?.message,
        stack: error?.stack,
        // PostHog's own uncaught-exception capture reports it; the log line keeps the context.
        report: false,
      });
      previous(error, isFatal);
    });
  }

  const hermes = (
    global as unknown as {
      HermesInternal?: {
        enablePromiseRejectionTracker?: (opts: {
          allRejections: boolean;
          onUnhandled: (id: number, error: unknown) => void;
          onHandled: (id: number) => void;
        }) => void;
      };
    }
  ).HermesInternal;

  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (id, error) => {
      const e = error as { message?: string; stack?: string } | undefined;
      log.error("unhandled rejection", {
        id,
        message: e?.message ?? String(error),
        stack: e?.stack,
        // PostHog's own unhandled-rejection capture reports it.
        report: false,
      });
    },
    onHandled: (id) => {
      log.warn("unhandled rejection later handled", { id });
    },
  });
}
