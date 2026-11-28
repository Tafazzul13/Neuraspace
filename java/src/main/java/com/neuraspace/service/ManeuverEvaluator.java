package com.neuraspace.service;

import com.neuraspace.domain.Maneuver;
import com.neuraspace.domain.OrbitalElements;
import com.neuraspace.domain.OrbitalObject;
import com.neuraspace.domain.OrbitalState;
import com.neuraspace.domain.Satellite;
import java.time.Instant;
import org.springframework.stereotype.Service;

/**
 * Evaluates simulated collision avoidance burns by updating orbital elements and re-propagating through TCA.
 */
@Service
public class ManeuverEvaluator {
    private final OrbitPropagator propagator;

    public ManeuverEvaluator(OrbitPropagator propagator) {
        this.propagator = propagator;
    }

    public record ManeuverComparison(
            double originalMissM,
            double newMissM,
            double originalRelVelKmS,
            double newRelVelKmS,
            double deltaAltitudeKm,
            double fuelConsumedKg,
            String provenance) {
    }

    public ManeuverComparison simulateAndCompare(
            Satellite primary,
            OrbitalObject secondary,
            Maneuver maneuver,
            Instant tcaUtc) {
        if (!primary.isManeuverable()) {
            throw new IllegalStateException("Spacecraft " + primary.getName() + " lacks active propulsion.");
        }

        OrbitalState origPrimary = propagator.propagate(primary, tcaUtc);
        OrbitalState origSecondary = propagator.propagate(secondary, tcaUtc);
        double originalMissM = origPrimary.positionKm().distanceToKm(origSecondary.positionKm()) * 1000.0;
        double originalRelVelKmS = origPrimary.velocityKmS().relativeSpeedKmS(origSecondary.velocityKmS());

        double deltaAltKm = switch (maneuver.direction().toUpperCase()) {
            case "PROGRADE" -> maneuver.deltaVMps() * 1.8;
            case "RETROGRADE" -> -maneuver.deltaVMps() * 1.8;
            default -> maneuver.deltaVMps() * 0.25;
        };
        double phaseShiftDeg = (maneuver.deltaVMps() * maneuver.leadTimeHours() * 0.085);

        OrbitalElements shifted = primary.getElements().withDeltaAltitudeAndShift(deltaAltKm, phaseShiftDeg);
        Satellite simulatedSat = new Satellite(
                primary.getNoradId(),
                primary.getName(),
                shifted,
                primary.getRcsM2(),
                primary.getMassKg(),
                primary.getHardBodyRadiusM(),
                primary.getOperatorName(),
                primary.getPropellantKg(),
                225.0);

        OrbitalState newPrimary = propagator.propagate(simulatedSat, tcaUtc);
        double newMissM = newPrimary.positionKm().distanceToKm(origSecondary.positionKm()) * 1000.0;
        double newRelVelKmS = newPrimary.velocityKmS().relativeSpeedKmS(origSecondary.velocityKmS());
        double fuelKg = primary.estimateFuelForDeltaVMps(maneuver.deltaVMps());

        return new ManeuverComparison(
                originalMissM,
                newMissM,
                originalRelVelKmS,
                newRelVelKmS,
                deltaAltKm,
                fuelKg,
                "SIMULATED");
    }
}
