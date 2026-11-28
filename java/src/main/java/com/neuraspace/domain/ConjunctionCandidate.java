package com.neuraspace.domain;

import java.time.Instant;

/**
 * Immutable Conjunction Candidate produced by ScreeningEngine with full result provenance.
 */
public record ConjunctionCandidate(
        String cdmCode,
        String primaryNoradId,
        String primaryName,
        String secondaryNoradId,
        String secondaryName,
        Instant tcaUtc,
        double missDistanceM,
        double relativeVelocityKmS,
        PositionVector relativePositionKm,
        double screeningScore,
        String riskLevel,
        String provenance) {
}
