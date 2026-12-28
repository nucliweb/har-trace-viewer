import { Component } from "react";
import type { ReactNode } from "react";
import { FlowVersionError } from "@htv/core";
import type { Messages } from "../i18n/en.js";
import { useMessages } from "../i18n/context.js";
import styles from "./ViewErrorBoundary.module.css";

interface Texts {
  title: string;
  message: string;
  startOver: string;
}

interface Props {
  texts: (error: unknown) => Texts;
  /** An error found before the view could render (a flow this version does not read). */
  error: Error | null;
  /** Leaves the failed view, back to the start screen. */
  onReset: () => void;
  children: ReactNode;
}

class Boundary extends Component<Props, { failed: boolean; thrown: unknown }> {
  state = { failed: false, thrown: undefined as unknown };

  static getDerivedStateFromError(thrown: unknown) {
    return { failed: true, thrown };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    const { texts, error, onReset, children } = this.props;
    if (!error && !this.state.failed) return children;
    const { title, message, startOver } = texts(error ?? this.state.thrown);
    return (
      <div className={styles.failure} role="alert">
        <h2 className={styles.title} tabIndex={-1} ref={(node) => node?.focus()}>
          {title}
        </h2>
        <p className={styles.message}>{message}</p>
        <button type="button" className={styles.action} onClick={onReset}>
          {startOver}
        </button>
      </div>
    );
  }
}

// A flow of a version this one does not read says which and what to do; anything else is a view
// that could not be drawn.
function failureTexts(error: unknown, t: Messages["errors"]): Texts {
  if (error instanceof FlowVersionError) {
    const message = t.flowVersion[error.code](error);
    return { title: t.flowTitle, message, startOver: t.startOver };
  }
  return { title: t.viewTitle, message: t.viewMessage, startOver: t.startOver };
}

/**
 * Keeps a view that throws while rendering from blanking the whole app: a message and a way
 * back to the start screen take its place. Given an `error`, it shows that one instead of the
 * view: a stored flow that could not be read.
 */
export function ViewErrorBoundary({
  error = null,
  onReset,
  children,
}: {
  error?: Error | null;
  onReset: () => void;
  children: ReactNode;
}) {
  const t = useMessages().errors;
  return (
    <Boundary texts={(failure) => failureTexts(failure, t)} error={error} onReset={onReset}>
      {children}
    </Boundary>
  );
}
