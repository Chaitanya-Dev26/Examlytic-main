import { Component } from 'react';
import { ErrorState } from './ui';

/**
 * Keeps one section's crash inside that section. Without it, an error while
 * drawing any part of a page blanks the whole admin (React unmounts the app).
 * It wraps the sections that show data sent by a student's browser (risk,
 * Attempt insights, Identity, answers, logs), so a crafted value there can
 * never hide the rest of the case from the reviewer. Give it a `key` per
 * attempt so a new attempt starts clean.
 */
export default class SectionBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[admin] "${this.props.label || 'A section'}" could not be shown`, error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <ErrorState
        compact
        style={this.props.style}
        error={{ message: `${this.props.label || 'This section'} couldn't be shown: some data in this attempt has an unexpected shape. The rest of the page still works.` }}
        onRetry={() => this.setState({ error: null })}
      />
    );
  }
}
