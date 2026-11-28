package com.neuraspace.domain;

import java.time.Instant;

/**
 * Encapsulates validated Keplerian / OMM orbital elements with epoch and source provenance.
 */
public final class OrbitalElements {
    private final Instant epochUtc;
    private final double altitudeKm;
    private final double inclinationDeg;
    private final double eccentricity;
    private final double raanDeg;
    private final double argPerigeeDeg;
    private final double meanAnomalyDeg;
    private final String provenance;

    public OrbitalElements(
            Instant epochUtc,
            double altitudeKm,
            double inclinationDeg,
            double eccentricity,
            double raanDeg,
            double argPerigeeDeg,
            double meanAnomalyDeg,
            String provenance) {
        if (altitudeKm < 120.0) {
            throw new IllegalArgumentException("Orbital altitude must be >= 120 km");
        }
        if (eccentricity < 0.0 || eccentricity >= 1.0) {
            throw new IllegalArgumentException("Eccentricity must lie in [0, 1)");
        }
        this.epochUtc = epochUtc;
        this.altitudeKm = altitudeKm;
        this.inclinationDeg = inclinationDeg;
        this.eccentricity = eccentricity;
        this.raanDeg = raanDeg;
        this.argPerigeeDeg = argPerigeeDeg;
        this.meanAnomalyDeg = meanAnomalyDeg;
        this.provenance = provenance;
    }

    public OrbitalElements withDeltaAltitudeAndShift(double deltaAltitudeKm, double deltaMeanAnomalyDeg) {
        return new OrbitalElements(
                epochUtc,
                Math.max(140.0, altitudeKm + deltaAltitudeKm),
                inclinationDeg,
                eccentricity,
                raanDeg,
                argPerigeeDeg,
                (meanAnomalyDeg + deltaMeanAnomalyDeg) % 360.0,
                "SIMULATED");
    }

    public Instant getEpochUtc() { return epochUtc; }
    public double getAltitudeKm() { return altitudeKm; }
    public double getInclinationDeg() { return inclinationDeg; }
    public double getEccentricity() { return eccentricity; }
    public double getRaanDeg() { return raanDeg; }
    public double getArgPerigeeDeg() { return argPerigeeDeg; }
    public double getMeanAnomalyDeg() { return meanAnomalyDeg; }
    public String getProvenance() { return provenance; }
}
