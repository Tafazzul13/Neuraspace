package com.neuraspace.domain;

import java.time.Instant;

/**
 * Propagated 6-DOF Cartesian + Geodetic state snapshot at a specific UTC timestamp.
 */
public record OrbitalState(
        String noradId,
        Instant timestampUtc,
        PositionVector positionKm,
        VelocityVector velocityKmS,
        double latitudeDeg,
        double longitudeDeg,
        double altitudeKm,
        String provenance) {
}
