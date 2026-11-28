import type { ConjunctionEvent } from '../types/orbital';

export function getCriticalConjunctionKey(
  conjunction: Pick<ConjunctionEvent, 'id' | 'cdmCode'>,
): string {
  return conjunction.cdmCode || `id:${conjunction.id}`;
}

export function getActiveCriticalConjunctions(
  conjunctions: readonly ConjunctionEvent[],
): ConjunctionEvent[] {
  return conjunctions.filter(
    (c) => c.riskLevel === 'CRITICAL' && !c.mitigated,
  );
}

export function detectNewCriticalConjunctions(
  acknowledgedKeys: ReadonlySet<string>,
  conjunctions: readonly ConjunctionEvent[],
): ConjunctionEvent[] {
  return getActiveCriticalConjunctions(conjunctions)
    .filter((c) => !acknowledgedKeys.has(getCriticalConjunctionKey(c)))
    .sort((a, b) => {
      const aTime = Date.parse(a.computedAtUtc);
      const bTime = Date.parse(b.computedAtUtc);
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && bTime !== aTime) {
        return bTime - aTime;
      }
      return b.screeningScore - a.screeningScore;
    });
}
