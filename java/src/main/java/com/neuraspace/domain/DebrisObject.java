package com.neuraspace.domain;

/**
 * Uncontrolled orbital debris or derelict fragment with tumble-augmented radar cross-section.
 */
public class DebrisObject extends OrbitalObject {
    private final String originEvent;
    private final double tumbleRateDegPerSec;
    private final boolean isRocketBody;

    public DebrisObject(
            String noradId,
            String name,
            OrbitalElements elements,
            double rcsM2,
            double massKg,
            double hardBodyRadiusM,
            String originEvent,
            double tumbleRateDegPerSec,
            boolean isRocketBody) {
        super(noradId, name, elements, rcsM2, massKg, hardBodyRadiusM);
        this.originEvent = originEvent;
        this.tumbleRateDegPerSec = tumbleRateDegPerSec;
        this.isRocketBody = isRocketBody;
    }

    @Override
    public String getCategory() {
        return isRocketBody ? "ROCKET_BODY" : "DEBRIS";
    }

    @Override
    public double computeEffectiveCrossSectionM2() {
        double tumbleMultiplier = 1.0 + Math.min(0.65, tumbleRateDegPerSec / 45.0);
        return getRcsM2() * tumbleMultiplier;
    }

    @Override
    public double getRiskWeightMultiplier() {
        return isRocketBody ? 1.65 : 1.35;
    }

    @Override
    public boolean isManeuverable() {
        return false;
    }

    public String getOriginEvent() { return originEvent; }
    public double getTumbleRateDegPerSec() { return tumbleRateDegPerSec; }
}
