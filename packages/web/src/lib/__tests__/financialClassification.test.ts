import { describe, it, expect } from 'vitest';
import { calculateSettlementClassification } from '../financialClassification';

describe('Settlement Classification & Invariant Calculations', () => {
  it('correctly reconciles demo financial operations dataset', () => {
    const stats = calculateSettlementClassification(24819, 142, 18);

    // 1. Completed operations
    expect(stats.completedTotal).toBe(24961);
    expect(stats.settled + stats.anomalies).toBe(24961);

    // 2. Total lifetime ingested operations
    expect(stats.ingestedTotal).toBe(24979);
    expect(stats.completedTotal + stats.pending).toBe(24979);

    // 3. Completed rates (terminal states)
    expect(stats.completedSuccessRate).toBe(99.43);
    expect(stats.completedAnomalyRate).toBe(0.57);
    expect(stats.completedSuccessRate + stats.completedAnomalyRate).toBe(100.00);

    // 4. Ingested lifecycle distribution
    expect(stats.ingestedSettledPct).toBe(99.36);
    expect(stats.ingestedPendingPct).toBe(0.07);
    expect(stats.ingestedAnomalyPct).toBe(0.57);
    expect(
      Number(
        (stats.ingestedSettledPct + stats.ingestedPendingPct + stats.ingestedAnomalyPct).toFixed(2)
      )
    ).toBe(100.00);
  });

  it('handles edge case of zero in-flight pending operations', () => {
    const stats = calculateSettlementClassification(1000, 10, 0);
    expect(stats.completedTotal).toBe(1010);
    expect(stats.ingestedTotal).toBe(1010);
    expect(stats.completedSuccessRate).toBe(99.01);
    expect(stats.completedAnomalyRate).toBe(0.99);
  });

  it('handles 100% success with zero anomalies', () => {
    const stats = calculateSettlementClassification(5000, 0, 10);
    expect(stats.completedTotal).toBe(5000);
    expect(stats.ingestedTotal).toBe(5010);
    expect(stats.completedSuccessRate).toBe(100.00);
    expect(stats.completedAnomalyRate).toBe(0.00);
  });
});
