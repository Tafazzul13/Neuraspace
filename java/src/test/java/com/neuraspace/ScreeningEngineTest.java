package com.neuraspace;

import com.neuraspace.domain.DebrisObject;
import com.neuraspace.domain.Maneuver;
import com.neuraspace.domain.OrbitalElements;
import com.neuraspace.domain.OrbitalObject;
import com.neuraspace.domain.OrbitalState;
import com.neuraspace.domain.Satellite;
import com.neuraspace.domain.ScreeningResult;
import com.neuraspace.service.ManeuverEvaluator;
import com.neuraspace.service.OrekitKeplerPropagator;
import com.neuraspace.service.ScreeningEngine;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ScreeningEngineTest {
    private final OrekitKeplerPropagator propagator = new OrekitKeplerPropagator();
    private final ScreeningEngine screeningEngine = new ScreeningEngine(propagator);
    private final ManeuverEvaluator maneuverEvaluator = new ManeuverEvaluator(propagator);

    @Test
    void testPolymorphicCrossSectionAndManeuverability() {
        OrbitalElements el = new OrbitalElements(
                Instant.parse("2026-11-12T20:00:00Z"),
                550.0, 53.0, 0.0002, 42.0, 118.0, 25.0, "DEMO");
        OrbitalObject sat = new Satellite("44713", "EOS-08 (MICROSAT-2)", el, 4.8, 260.0, 4.2, "ISRO / URSC", 16.4, 225.0);
        OrbitalObject deb = new DebrisObject("40258", "PSLV-C16 DEB #419", el, 0.42, 48.0, 2.4, "PSLV Stage Fragment", 18.0, false);

        assertTrue(sat.isManeuverable());
        assertFalse(deb.isManeuverable());
        assertTrue(deb.computeEffectiveCrossSectionM2() > deb.getRcsM2());
        assertTrue(deb.getRiskWeightMultiplier() > sat.getRiskWeightMultiplier());
    }

    @Test
    void testPropagationAndScreeningCandidateDetection() {
        Instant epoch = Instant.parse("2026-11-12T20:00:00Z");
        Satellite sat = new Satellite(
                "25544", "BHARATIYA ANTARIKSH STATION",
                new OrbitalElements(epoch, 420.0, 51.64, 0.0007, 42.0, 118.0, 25.0, "DEMO"),
                402.0, 420000.0, 38.0, "ISRO HSFC", 1840.0, 225.0);
        DebrisObject deb = new DebrisObject(
                "31114", "MICROSAT-R DEB #074",
                new OrbitalElements(epoch, 420.1, 51.90, 0.0008, 42.02, 118.0, 25.04, "DEMO"),
                0.65, 62.0, 2.8, "Mission Shakti Fragment", 14.0, false);

        OrbitalState state = propagator.propagate(sat, epoch.plusSeconds(600));
        assertEquals("PROPAGATED", state.provenance());
        assertTrue(state.altitudeKm() > 400.0 && state.altitudeKm() < 440.0);

        ScreeningResult res = screeningEngine.screenPopulation(
                List.of(sat, deb),
                epoch,
                epoch.plusSeconds(7200),
                60,
                25.0);
        assertFalse(res.candidates().isEmpty());
        assertEquals("COMPUTED", res.provenance());
    }

    @Test
    void testSimulatedManeuverComparison() {
        Instant epoch = Instant.parse("2026-11-12T20:00:00Z");
        Satellite sat = new Satellite(
                "40697", "CARTOSAT-2F",
                new OrbitalElements(epoch, 786.0, 98.56, 0.0001, 240.0, 95.0, 310.0, "DEMO"),
                12.1, 1130.0, 5.4, "ISRO / NRSC", 88.5, 225.0);
        DebrisObject deb = new DebrisObject(
                "40258", "PSLV-C16 DEB #419",
                new OrbitalElements(epoch, 786.05, 98.55, 0.0002, 240.01, 95.0, 310.02, "DEMO"),
                0.42, 48.0, 2.4, "PSLV Stage Fragment", 12.0, false);

        Maneuver m = new Maneuver("PROGRADE", 0.5, 6.0, true);
        ManeuverEvaluator.ManeuverComparison cmp = maneuverEvaluator.simulateAndCompare(
                sat, deb, m, epoch.plusSeconds(3600));

        assertEquals("SIMULATED", cmp.provenance());
        assertTrue(cmp.newMissM() > cmp.originalMissM());
        assertTrue(cmp.fuelConsumedKg() > 0.0);
    }

    @Test
    void testSymmetricSatellitePairsAreNotDuplicated() {
        Instant epoch = Instant.parse("2026-11-12T20:00:00Z");
        Satellite satA = new Satellite(
                "25544", "BHARATIYA ANTARIKSH STATION",
                new OrbitalElements(epoch, 420.0, 51.64, 0.0007, 42.0, 118.0, 25.0, "DEMO"),
                402.0, 420000.0, 38.0, "ISRO HSFC", 1840.0, 225.0);
        Satellite satB = new Satellite(
                "48274", "GAGANYAAN-H1 ORBITAL",
                new OrbitalElements(epoch, 420.2, 51.66, 0.0007, 42.01, 118.0, 25.03, "DEMO"),
                165.0, 66000.0, 22.0, "ISRO HSFC", 920.0, 225.0);

        ScreeningResult res = screeningEngine.screenPopulation(
                List.of(satA, satB),
                epoch,
                epoch.plusSeconds(3600),
                60,
                25.0);

        assertEquals(1, res.candidates().size(), "Symmetric (SatA, SatB) and (SatB, SatA) must produce 1 candidate");
        assertEquals("25544", res.candidates().get(0).primaryNoradId());
        assertEquals("48274", res.candidates().get(0).secondaryNoradId());
    }

    @Test
    void testCdmAndRunCodesAreUniqueAcrossSeparateRuns() {
        Instant epoch = Instant.parse("2026-11-12T20:00:00Z");
        Satellite sat = new Satellite(
                "25544", "BHARATIYA ANTARIKSH STATION",
                new OrbitalElements(epoch, 420.0, 51.64, 0.0007, 42.0, 118.0, 25.0, "DEMO"),
                402.0, 420000.0, 38.0, "ISRO HSFC", 1840.0, 225.0);
        DebrisObject deb = new DebrisObject(
                "31114", "MICROSAT-R DEB #074",
                new OrbitalElements(epoch, 420.1, 51.90, 0.0008, 42.02, 118.0, 25.04, "DEMO"),
                0.65, 62.0, 2.8, "Mission Shakti Fragment", 14.0, false);

        ScreeningResult run1 = screeningEngine.screenPopulation(
                List.of(sat, deb), epoch, epoch.plusSeconds(3600), 60, 25.0);
        ScreeningResult run2 = screeningEngine.screenPopulation(
                List.of(sat, deb), epoch, epoch.plusSeconds(3600), 60, 25.0);

        assertFalse(run1.candidates().isEmpty());
        assertFalse(run2.candidates().isEmpty());
        assertNotEquals(run1.runCode(), run2.runCode());
        String cdm1 = run1.candidates().get(0).cdmCode();
        String cdm2 = run2.candidates().get(0).cdmCode();
        assertNotEquals(cdm1, cdm2);
        assertTrue(cdm1.length() <= 40);
        assertTrue(cdm2.length() <= 40);
    }

    @Test
    void testManeuverDomainContractValidation() {
        assertThrows(IllegalArgumentException.class, () -> new Maneuver("PROGRADE", 0.0, 2.0, true));
        assertThrows(IllegalArgumentException.class, () -> new Maneuver("PROGRADE", 55.0, 2.0, true));
        assertThrows(IllegalArgumentException.class, () -> new Maneuver("PROGRADE", 0.5, 0.1, true));
    }
}
