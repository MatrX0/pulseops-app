import { useState } from 'react';
import { Button } from './button';
import { EmptyState } from './empty-state';

/**
 * Inline "something failed" block with a retry action. Used for load
 * failures (API unreachable, a deep link opened before data arrived) and by
 * the route error boundaries.
 */
export function ErrorState({
  title = 'Something went wrong',
  body,
  onRetry,
  retryLabel = 'Try again',
}: {
  title?: string;
  body: string;
  onRetry?: () => Promise<void> | void;
  retryLabel?: string;
}) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    if (onRetry === undefined) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };
  return (
    <EmptyState
      icon="alert-triangle"
      tone="degraded"
      title={title}
      body={body}
      action={
        onRetry === undefined ? undefined : (
          <Button label={retryLabel} icon="refresh-cw" size="sm" variant="secondary" loading={retrying} onPress={() => void retry()} />
        )
      }
    />
  );
}
