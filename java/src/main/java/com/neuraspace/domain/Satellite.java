package com.neuraspace.domain;

/**
 * Active maneuverable spacecraft implementing Tsiolkovsky propellant budgeting.
 */
public class Satellite extends OrbitalObject {
    public static final double STANDARD_GRAVITY_MPS2 = 9.80665;
    private final String operatorName;
    private double propellantKg;
    private final double specificImpulseSec;

    public Satellite(
            String noradId,
            String name,
            OrbitalElements elements,
            double rcsM2,
            double massKg,
            double hardBodyRadiusM,
            String operatorName,
            double propellantKg,
            double specificImpulseSec) {
        super(noradId, name, elements, rcsM2, massKg, hardBodyRadiusM);
        this.operatorName = operatorName;
        this.propellantKg = Math.max(0.0, propellantKg);
        this.specificImpulseSec = Math.max(50.0, specificImpulseSec);
    }

    @Override
    public String getCategory() {
        return "SATELLITE";
    }

    @Override
    public double computeEffectiveCrossSectionM2() {
        return getRcsM2() * 1.15;
    }

    @Override
    public double getRiskWeightMultiplier() {
        return 1.0;
    }

    @Override
    public boolean isManeuverable() {
        return propellantKg > 0.3;
    }

    public double estimateFuelForDeltaVMps(double deltaVMps) {
        double exhaustVel = specificImpulseSec * STANDARD_GRAVITY_MPS2;
        return getMassKg() * (1.0 - Math.exp(-Math.max(0.0, deltaVMps) / exhaustVel));
    }

    public String getOperatorName() { return operatorName; }
    public double getPropellantKg() { return propellantKg; }
}
