/**
 * Authoritative Settlement Classification Model for LedgerGuard
 *
 * Establishes the authoritative financial operations classification reconciling:
 * - Settled operations (terminal success)
 * - Settlement anomalies / discrepancies (terminal failure)
 * - In-flight operations (pending invariant & cryptographic verification)
 *
 * Core Accounting Invariants:
 * 1. Completed Operations = Settled (24,819) + Anomalies (142) = 24,961
 * 2. Total Ingested Operations = Completed (24,961) + In-Flight Pending (18) = 24,979
 * 3. Finalized Success Rate = (24,819 / 24,961) * 100 = 99.4311% -> 99.43%
 * 4. Finalized Anomaly Rate = (142 / 24,961) * 100 = 0.5689% -> 0.57%
 * 5. Sum of Completed Rates: 99.43% + 0.57% = 100.00%
 * 6. Ingested Lifecycle Shares (out of 24,979 total ingested):
 *    - Settled Share: (24,819 / 24,979) * 100 = 99.36%
 *    - In-Flight Share: (18 / 24,979) * 100 = 0.07%
 *    - Anomaly Share: (142 / 24,979) * 100 = 0.57%
 *    - Sum of Ingested Shares: 99.36% + 0.07% + 0.57% = 100.00%
 */

export interface SettlementStats {
  /** Successfully settled operations committed to tenant ledgers */
  settled: number;
  /** Operations rejected due to balance discrepancy or auth failure */
  anomalies: number;
  /** Operations in-flight, acquiring lock or awaiting invariant verification */
  pending: number;
  /** Completed / finalized operations with terminal state (settled + anomalies) */
  completedTotal: number;
  /** Lifetime operations ingested into the engine (completed + pending) */
  ingestedTotal: number;
  /** Finalized execution success rate (settled / completedTotal) */
  completedSuccessRate: number;
  /** Finalized anomaly / rejection rate (anomalies / completedTotal) */
  completedAnomalyRate: number;
  /** Ingested operations lifecycle settled percentage */
  ingestedSettledPct: number;
  /** Ingested operations lifecycle in-flight pending percentage */
  ingestedPendingPct: number;
  /** Ingested operations lifecycle anomaly percentage */
  ingestedAnomalyPct: number;
}

export function calculateSettlementClassification(
  settled: number,
  anomalies: number,
  pending: number
): SettlementStats {
  const completedTotal = settled + anomalies;
  const ingestedTotal = completedTotal + pending;

  const completedSuccessRate =
    completedTotal > 0 ? Number(((settled / completedTotal) * 100).toFixed(2)) : 0;

  const completedAnomalyRate =
    completedTotal > 0 ? Number(((anomalies / completedTotal) * 100).toFixed(2)) : 0;

  const ingestedSettledPct =
    ingestedTotal > 0 ? Number(((settled / ingestedTotal) * 100).toFixed(2)) : 0;

  const ingestedPendingPct =
    ingestedTotal > 0 ? Number(((pending / ingestedTotal) * 100).toFixed(2)) : 0;

  const ingestedAnomalyPct =
    ingestedTotal > 0 ? Number(((anomalies / ingestedTotal) * 100).toFixed(2)) : 0;

  return {
    settled,
    anomalies,
    pending,
    completedTotal,
    ingestedTotal,
    completedSuccessRate,
    completedAnomalyRate,
    ingestedSettledPct,
    ingestedPendingPct,
    ingestedAnomalyPct,
  };
}
