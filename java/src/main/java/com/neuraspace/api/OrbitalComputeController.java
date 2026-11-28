package com.neuraspace.api;

import com.neuraspace.domain.DebrisObject;
import com.neuraspace.domain.Maneuver;
import com.neuraspace.domain.OrbitalElements;
import com.neuraspace.domain.OrbitalObject;
import com.neuraspace.domain.OrbitalState;
import com.neuraspace.domain.Satellite;
import com.neuraspace.domain.ScreeningResult;
import com.neuraspace.service.ManeuverEvaluator;
import com.neuraspace.service.OrbitPropagator;
import com.neuraspace.service.ScreeningEngine;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST Controller exposing NeuraSpace OOPS-Java computational capabilities.
 */
@RestController
@RequestMapping("/api/java")
public class OrbitalComputeController {
    private final OrbitPropagator propagator;
    private final ScreeningEngine screeningEngine;
    private final ManeuverEvaluator maneuverEvaluator;

    public OrbitalComputeController(
            OrbitPropagator propagator,
            ScreeningEngine screeningEngine,
            ManeuverEvaluator maneuverEvaluator) {
        this.propagator = propagator;
        this.screeningEngine = screeningEngine;
        this.maneuverEvaluator = maneuverEvaluator;
    }

    public record ObjectDto(
            String noradId,
            String name,
            String category,
            Instant epochUtc,
            double altitudeKm,
            double inclinationDeg,
            double eccentricity,
            double raanDeg,
            double argPerigeeDeg,
            double meanAnomalyDeg,
            double rcsM2,
            double massKg,
            double hardBodyRadiusM,
            String operatorName,
            double propellantKg,
            String provenance) {
        public OrbitalObject toDomain() {
            OrbitalElements el = new OrbitalElements(
                    epochUtc != null ? epochUtc : Instant.now(),
                    altitudeKm,
                    inclinationDeg,
                    eccentricity,
                    raanDeg,
                    argPerigeeDeg,
                    meanAnomalyDeg,
                    provenance != null ? provenance : "SOURCE");
            if ("SATELLITE".equalsIgnoreCase(category)) {
                return new Satellite(
                        noradId,
                        name,
                        el,
                        rcsM2,
                        massKg,
                        hardBodyRadiusM,
                        operatorName != null ? operatorName : "Tracked Operator",
                        propellantKg,
                        225.0);
            }
            boolean isRocketBody = "ROCKET_BODY".equalsIgnoreCase(category);
            return new DebrisObject(
                    noradId,
                    name,
                    el,
                    rcsM2,
                    massKg,
                    hardBodyRadiusM,
                    "Cataloged Fragment",
                    12.0,
                    isRocketBody);
        }
    }

    public record PropagateRequest(ObjectDto object, Instant targetTimeUtc, Integer durationMinutes, Integer samples) {}

    public record ScreenRequest(
            List<ObjectDto> population,
            Instant windowStartUtc,
            Instant windowEndUtc,
            int stepSeconds,
            double thresholdKm) {}

    public record ManeuverRequest(
            ObjectDto primary,
            ObjectDto secondary,
            String direction,
            double deltaVMps,
            double leadTimeHours,
            Instant tcaUtc) {}

    @GetMapping("/health")
    public ResponseEntity<Map<String, Object>> health() {
        return ResponseEntity.ok(Map.of(
                "service", "neuraspace-java-compute",
                "status", "UP",
                "runtime", "Java " + Runtime.version(),
                "orekitVersion", "12.1.2",
                "propagator", propagator.getClass().getSimpleName(),
                "timestampUtc", Instant.now().toString()));
    }

    @GetMapping("/polymorphism-demo")
    public ResponseEntity<List<Map<String, Object>>> polymorphismDemo() {
        OrbitalElements sampleEl = new OrbitalElements(
                Instant.now(), 550.0, 53.0, 0.0005, 42.0, 118.0, 25.0, "COMPUTED");
        List<OrbitalObject> objects = List.of(
                new Satellite("44713", "EOS-08 (MICROSAT-2)", sampleEl, 12.1, 260.0, 4.2, "ISRO / URSC", 16.4, 225.0),
                new DebrisObject("40258", "PSLV-C16 DEB #419", sampleEl, 0.42, 48.0, 2.4, "PSLV Stage Fragment", 18.0, false),
                new DebrisObject("16908", "PSLV-C37 R/B (PS4)", sampleEl, 24.6, 8900.0, 6.8, "ISRO Spent Upper Stage", 6.0, true));
        List<Map<String, Object>> results = objects.stream()
                .map(obj -> Map.<String, Object>of(
                        "runtimeClass", obj.getClass().getSimpleName(),
                        "category", obj.getCategory(),
                        "noradId", obj.getNoradId(),
                        "name", obj.getName(),
                        "baseRcsM2", obj.getRcsM2(),
                        "effectiveCrossSectionM2", obj.computeEffectiveCrossSectionM2(),
                        "riskWeightMultiplier", obj.getRiskWeightMultiplier(),
                        "maneuverable", obj.isManeuverable()))
                .toList();
        return ResponseEntity.ok(results);
    }

    @PostMapping("/propagate")
    public ResponseEntity<Map<String, Object>> propagate(@RequestBody PropagateRequest req) {
        OrbitalObject obj = req.object().toDomain();
        Instant target = req.targetTimeUtc() != null ? req.targetTimeUtc() : Instant.now();
        OrbitalState state = propagator.propagate(obj, target);
        int dur = req.durationMinutes() != null ? req.durationMinutes() : 90;
        int pts = req.samples() != null ? req.samples() : 60;
        List<OrbitalState> trajectory = propagator.generateTrajectory(obj, target, dur, pts);
        return ResponseEntity.ok(Map.of(
                "state", state,
                "trajectory", trajectory,
                "effectiveCrossSectionM2", obj.computeEffectiveCrossSectionM2(),
                "riskWeight", obj.getRiskWeightMultiplier(),
                "maneuverable", obj.isManeuverable()));
    }

    @PostMapping("/screen")
    public ResponseEntity<ScreeningResult> screen(@RequestBody ScreenRequest req) {
        List<OrbitalObject> domainObjects = req.population().stream()
                .map(ObjectDto::toDomain)
                .toList();
        ScreeningResult result = screeningEngine.screenPopulation(
                domainObjects,
                req.windowStartUtc() != null ? req.windowStartUtc() : Instant.now(),
                req.windowEndUtc() != null ? req.windowEndUtc() : Instant.now().plusSeconds(86400),
                Math.max(30, req.stepSeconds()),
                Math.max(0.5, req.thresholdKm()));
        return ResponseEntity.ok(result);
    }

    @PostMapping("/maneuver")
    public ResponseEntity<ManeuverEvaluator.ManeuverComparison> evaluateManeuver(@RequestBody ManeuverRequest req) {
        OrbitalObject primaryObj = req.primary().toDomain();
        if (!(primaryObj instanceof Satellite sat)) {
            throw new IllegalArgumentException("Primary object must be an active maneuverable Satellite.");
        }
        OrbitalObject secondaryObj = req.secondary().toDomain();
        Maneuver maneuver = new Maneuver(
                req.direction(),
                req.deltaVMps(),
                req.leadTimeHours(),
                true);
        ManeuverEvaluator.ManeuverComparison comparison = maneuverEvaluator.simulateAndCompare(
                sat,
                secondaryObj,
                maneuver,
                req.tcaUtc() != null ? req.tcaUtc() : Instant.now().plusSeconds(7200));
        return ResponseEntity.ok(comparison);
    }
}
