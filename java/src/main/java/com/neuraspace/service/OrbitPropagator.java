package com.neuraspace.service;

import com.neuraspace.domain.OrbitalObject;
import com.neuraspace.domain.OrbitalState;
import java.time.Instant;
import java.util.List;

/**
 * Contract for orbital propagation services (e.g. Orekit SGP4 / Kepler-J2 numerical propagators).
 */
public interface OrbitPropagator {
    OrbitalState propagate(OrbitalObject object, Instant targetTimeUtc);
    List<OrbitalState> generateTrajectory(OrbitalObject object, Instant startUtc, int durationMinutes, int samples);
}
