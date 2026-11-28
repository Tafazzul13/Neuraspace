package com.neuraspace.domain;

/**
 * Represents a hypothetical simulated delta-V collision avoidance burn.
 */
public record Maneuver(
        String direction,
        double deltaVMps,
        double leadTimeHours,
        boolean isSimulated) {
    public Maneuver {
        if (deltaVMps <= 0.0 || deltaVMps > 50.0) {
            throw new IllegalArgumentException("Delta-V must be between 0 and 50 m/s");
        }
        if (leadTimeHours < 0.25) {
            throw new IllegalArgumentException("Lead time must be >= 0.25 hours");
        }
    }
}
