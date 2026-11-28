package com.neuraspace.domain;

/**
 * Immutable 3D Cartesian position vector in Earth-Centered Inertial (ECI) frame (km).
 */
public record PositionVector(double xKm, double yKm, double zKm) {
    public double magnitudeKm() {
        return Math.sqrt(xKm * xKm + yKm * yKm + zKm * zKm);
    }

    public double distanceToKm(PositionVector other) {
        double dx = this.xKm - other.xKm;
        double dy = this.yKm - other.yKm;
        double dz = this.zKm - other.zKm;
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    public PositionVector subtract(PositionVector other) {
        return new PositionVector(xKm - other.xKm, yKm - other.yKm, zKm - other.zKm);
    }
}
