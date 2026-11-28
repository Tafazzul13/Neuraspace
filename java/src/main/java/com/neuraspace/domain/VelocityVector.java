package com.neuraspace.domain;

/**
 * Immutable 3D Cartesian velocity vector in Earth-Centered Inertial (ECI) frame (km/s).
 */
public record VelocityVector(double vxKmS, double vyKmS, double vzKmS) {
    public double speedKmS() {
        return Math.sqrt(vxKmS * vxKmS + vyKmS * vyKmS + vzKmS * vzKmS);
    }

    public double relativeSpeedKmS(VelocityVector other) {
        double dvx = this.vxKmS - other.vxKmS;
        double dvy = this.vyKmS - other.vyKmS;
        double dvz = this.vzKmS - other.vzKmS;
        return Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz);
    }
}
