package com.neuraspace.domain;

/**
 * Abstract base class representing any Earth-orbiting tracked object in NeuraSpace.
 * Demonstrates abstraction, encapsulation, and shared orbital mechanics invariants.
 */
public abstract class OrbitalObject {
    public static final double EARTH_RADIUS_KM = 6371.0;
    public static final double EARTH_MU_KM3_S2 = 398600.4418;

    private final String noradId;
    private final String name;
    private OrbitalElements elements;
    private final double rcsM2;
    private final double massKg;
    private final double hardBodyRadiusM;

    protected OrbitalObject(
            String noradId,
            String name,
            OrbitalElements elements,
            double rcsM2,
            double massKg,
            double hardBodyRadiusM) {
        this.noradId = noradId;
        this.name = name;
        this.elements = elements;
        this.rcsM2 = rcsM2;
        this.massKg = massKg;
        this.hardBodyRadiusM = hardBodyRadiusM;
    }

    public final double computeOrbitalSpeedKmS() {
        double rKm = EARTH_RADIUS_KM + elements.getAltitudeKm();
        return Math.sqrt(EARTH_MU_KM3_S2 / rKm);
    }

    public final double computeOrbitalPeriodMin() {
        double aKm = EARTH_RADIUS_KM + elements.getAltitudeKm();
        return (2.0 * Math.PI * Math.sqrt(Math.pow(aKm, 3) / EARTH_MU_KM3_S2)) / 60.0;
    }

    public abstract String getCategory();
    public abstract double computeEffectiveCrossSectionM2();
    public abstract double getRiskWeightMultiplier();
    public abstract boolean isManeuverable();

    public String getNoradId() { return noradId; }
    public String getName() { return name; }
    public OrbitalElements getElements() { return elements; }
    public void setElements(OrbitalElements elements) { this.elements = elements; }
    public double getRcsM2() { return rcsM2; }
    public double getMassKg() { return massKg; }
    public double getHardBodyRadiusM() { return hardBodyRadiusM; }
}
