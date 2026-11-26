import React from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { formatDateTime } from '@/lib/formatters';
import type { SystemEvent } from '@/types/domain';

interface SystemActivityFeedProps {
  events: SystemEvent[];
}

/**
 * SystemActivityFeed — Operational event stream for the Financial Operations dashboard.
 * Displays control plane telemetry with honest demo markers.
 */
export function SystemActivityFeed({ events }: SystemActivityFeedProps): React.JSX.Element {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle>Control Plane Activity</CardTitle>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--lg-border)] bg-[var(--lg-bg-elevated)] text-[var(--lg-text-muted)]">
            Live Stream
          </span>
        </div>
        <p className="text-xs text-[var(--lg-text-muted)] mt-0.5">
          Simulated control plane operational event log.
        </p>
      </CardHeader>

      <CardContent className="space-y-3 pt-0">
        {events.map((event) => (
          <div key={event.id} className="flex items-start gap-2.5 text-xs">
            <div
              className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                event.status === 'success'
                  ? 'bg-[var(--lg-success)]'
                  : event.status === 'warning'
                  ? 'bg-[var(--lg-warning)]'
                  : 'bg-[var(--lg-accent)]'
              }`}
              aria-hidden="true"
            />
            <div className="space-y-0.5 min-w-0">
              <p className="text-[var(--lg-text-secondary)] leading-relaxed text-xs">
                {event.message}
              </p>
              <p className="text-[10px] text-[var(--lg-text-muted)] font-mono">
                {formatDateTime(event.timestamp)}
              </p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
