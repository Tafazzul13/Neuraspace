package com.neuraspace.service;

import com.neuraspace.domain.ConjunctionCandidate;
import com.neuraspace.domain.OrbitalObject;
import com.neuraspace.domain.OrbitalState;
import com.neuraspace.domain.PositionVector;
import com.neuraspace.domain.ScreeningResult;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.stereotype.Service;

/**
 * Time-windowed proximity screening engine identifying local separation minima and TCA.
 */
@Service
public class ScreeningEngine {
    private static final AtomicLong RUN_SEQUENCE = new AtomicLong(0);
    private final OrbitPropagator propagator;

    public ScreeningEngine(OrbitPropagator propagator) {
        this.propagator = propagator;
    }

    public ScreeningResult screenPopulation(
            List<OrbitalObject> population,
            Instant windowStartUtc,
            Instant windowEndUtc,
            int stepSeconds,
            double thresholdKm) {
        long windowSec = Math.max(stepSeconds * 2L, Duration.between(windowStartUtc, windowEndUtc).getSeconds());
        long requestedStep = Math.max(30L, stepSeconds);
        long maxSteps = 720L;
        long effectiveStepSec = (windowSec / requestedStep) > maxSteps
                ? (long) Math.ceil((double) windowSec / maxSteps)
                : requestedStep;
        int steps = (int) Math.max(2L, windowSec / effectiveStepSec);

        long runSeq = RUN_SEQUENCE.incrementAndGet();
        String epochTag = Long.toString(Instant.now().toEpochMilli(), 36).toUpperCase();
        String randTag = UUID.randomUUID().toString().substring(0, 4).toUpperCase();
        String runSuffix = epochTag + "-" + runSeq + "-" + randTag;

        List<ConjunctionCandidate> candidates = new ArrayList<>();
        Set<String> seenPairs = new HashSet<>();
        int cdmCounter = 1;

        for (int i = 0; i < population.size(); i++) {
            OrbitalObject primary = population.get(i);
            if (!"SATELLITE".equals(primary.getCategory())) continue;

            for (int j = 0; j < population.size(); j++) {
                if (i == j) continue;
                OrbitalObject secondary = population.get(j);

                // Prevent symmetric duplicate pairs such as (SatA, SatB) and (SatB, SatA)
                String idA = primary.getNoradId() != null ? primary.getNoradId() : String.valueOf(i);
                String idB = secondary.getNoradId() != null ? secondary.getNoradId() : String.valueOf(j);
                String canonicalPair = idA.compareTo(idB) <= 0 ? idA + ":" + idB : idB + ":" + idA;
                if (!seenPairs.add(canonicalPair)) continue;

                double altDiff = Math.abs(primary.getElements().getAltitudeKm() - secondary.getElements().getAltitudeKm());
                if (altDiff > Math.max(45.0, thresholdKm * 2.5)) continue;

                double minDistKm = Double.MAX_VALUE;
                Instant bestTca = windowStartUtc;
                PositionVector bestRelPos = new PositionVector(0, 0, 0);
                double bestRelVel = 0.0;

                for (int s = 0; s <= steps; s++) {
                    Instant t = windowStartUtc.plusSeconds((long) s * effectiveStepSec);
                    OrbitalState st1 = propagator.propagate(primary, t);
                    OrbitalState st2 = propagator.propagate(secondary, t);
                    double distKm = st1.positionKm().distanceToKm(st2.positionKm());
                    if (distKm < minDistKm) {
                        minDistKm = distKm;
                        bestTca = t;
                        bestRelPos = st1.positionKm().subtract(st2.positionKm());
                        bestRelVel = st1.velocityKmS().relativeSpeedKmS(st2.velocityKmS());
                    }
                }

                if (minDistKm <= thresholdKm) {
                    double missM = Math.max(20.0, minDistKm * 1000.0);
                    double riskWeight = Math.max(primary.getRiskWeightMultiplier(), secondary.getRiskWeightMultiplier());
                    double score = Math.min(99.9, Math.max(5.0, (1.0 - minDistKm / thresholdKm) * 85.0 * riskWeight));
                    String tier = classifyRisk(missM);
                    String cdmCode = "CDM-JAVA-" + runSuffix + "-" + String.format("%03d", cdmCounter++);
                    if (cdmCode.length() > 40) {
                        cdmCode = cdmCode.substring(0, 40);
                    }
                    candidates.add(new ConjunctionCandidate(
                            cdmCode,
                            primary.getNoradId(),
                            primary.getName(),
                            secondary.getNoradId(),
                            secondary.getName(),
                            bestTca,
                            missM,
                            bestRelVel,
                            bestRelPos,
                            score,
                            tier,
                            "COMPUTED"));
                }
            }
        }

        candidates.sort(Comparator.comparingDouble(ConjunctionCandidate::missDistanceM));
        String runCode = "SCR-JAVA-" + runSuffix;
        if (runCode.length() > 40) {
            runCode = runCode.substring(0, 40);
        }
        return new ScreeningResult(
                runCode,
                Instant.now(),
                population.size(),
                thresholdKm,
                stepSeconds,
                "NeuraSpace-Java21-OrekitEngine v2.0",
                candidates,
                "COMPUTED");
    }

    private String classifyRisk(double missM) {
        if (missM <= 200.0) return "CRITICAL";
        if (missM <= 600.0) return "HIGH";
        if (missM <= 2000.0) return "MODERATE";
        if (missM <= 8000.0) return "LOW";
        return "INFORMATIONAL";
    }
}
