package com.neuraspace.domain;

import java.time.Instant;
import java.util.List;

/**
 * Aggregate result of a time-windowed proximity screening run.
 */
public record ScreeningResult(
        String runCode,
        Instant computedAtUtc,
        int objectsEvaluated,
        double thresholdKm,
        int stepSeconds,
        String engineVersion,
        List<ConjunctionCandidate> candidates,
        String provenance) {
}
