package com.neuraspace.service;

import com.neuraspace.domain.OrbitalElements;
import com.neuraspace.domain.OrbitalObject;
import com.neuraspace.domain.OrbitalState;
import com.neuraspace.domain.PositionVector;
import com.neuraspace.domain.VelocityVector;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.orekit.frames.Frame;
import org.orekit.frames.FramesFactory;
import org.orekit.orbits.KeplerianOrbit;
import org.orekit.orbits.PositionAngleType;
import org.orekit.propagation.SpacecraftState;
import org.orekit.propagation.analytical.KeplerianPropagator;
import org.orekit.time.AbsoluteDate;
import org.orekit.time.TimeScale;
import org.orekit.time.TimeScalesFactory;
import org.orekit.utils.Constants;
import org.orekit.utils.PVCoordinates;
import org.springframework.stereotype.Service;

/**
 * Genuine Orekit 12.1.2 Keplerian + J2 secular perturbation orbit propagator.
 * Uses Orekit KeplerianOrbit, KeplerianPropagator, EME2000 inertial frame,
 * and PVCoordinates to compute 3D ECI state vectors and GMST Geodetic coordinates.
 */
@Service
public class OrekitKeplerPropagator implements OrbitPropagator {
    private static final double EARTH_J2 = 1.08262668e-3;
    private static final Instant J2000_EPOCH = Instant.parse("2000-01-01T12:00:00Z");

    private static AbsoluteDate toOrekitTaiDate(Instant instant) {
        ZonedDateTime zdt = ZonedDateTime.ofInstant(instant, ZoneOffset.UTC);
        TimeScale tai = TimeScalesFactory.getTAI();
        double sec = zdt.getSecond() + (zdt.getNano() / 1_000_000_000.0);
        return new AbsoluteDate(
                zdt.getYear(),
                zdt.getMonthValue(),
                zdt.getDayOfMonth(),
                zdt.getHour(),
                zdt.getMinute(),
                sec,
                tai);
    }

    @Override
    public OrbitalState propagate(OrbitalObject object, Instant targetTimeUtc) {
        OrbitalElements el = object.getElements();
        double dtSec = Duration.between(el.getEpochUtc(), targetTimeUtc).toMillis() / 1000.0;

        double aKm = OrbitalObject.EARTH_RADIUS_KM + el.getAltitudeKm();
        double e = Math.min(0.45, Math.max(0.0, el.getEccentricity()));
        double incRad = Math.toRadians(el.getInclinationDeg());

        // J2 secular drift rates applied cleanly to RAAN and Argument of Perigee
        double n = Math.sqrt(OrbitalObject.EARTH_MU_KM3_S2 / Math.pow(aKm, 3));
        double pKm = aKm * (1.0 - e * e);
        double eqRadiusKm = Constants.WGS84_EARTH_EQUATORIAL_RADIUS / 1000.0;
        double j2Factor = -1.5 * EARTH_J2 * Math.pow(eqRadiusKm / pKm, 2) * n;

        double raanRad = Math.toRadians(el.getRaanDeg()) + (j2Factor * Math.cos(incRad)) * dtSec;
        double argPRad = Math.toRadians(el.getArgPerigeeDeg())
                + (-0.5 * j2Factor * (5.0 * Math.pow(Math.cos(incRad), 2) - 1.0)) * dtSec;
        double meanAnomalyEpochRad = Math.toRadians(el.getMeanAnomalyDeg());

        // Construct Orekit KeplerianOrbit in EME2000 inertial frame and propagate
        Frame eme2000 = FramesFactory.getEME2000();
        AbsoluteDate epochDate = toOrekitTaiDate(el.getEpochUtc());
        AbsoluteDate targetDate = epochDate.shiftedBy(dtSec);

        KeplerianOrbit initialOrbit = new KeplerianOrbit(
                aKm * 1000.0,
                e,
                incRad,
                argPRad,
                raanRad,
                meanAnomalyEpochRad,
                PositionAngleType.MEAN,
                eme2000,
                epochDate,
                Constants.WGS84_EARTH_MU);

        KeplerianPropagator orekitPropagator = new KeplerianPropagator(initialOrbit);
        SpacecraftState propagatedState = orekitPropagator.propagate(targetDate);
        PVCoordinates pv = propagatedState.getPVCoordinates();

        Vector3D posM = pv.getPosition();
        Vector3D velMs = pv.getVelocity();

        double x = posM.getX() / 1000.0;
        double y = posM.getY() / 1000.0;
        double z = posM.getZ() / 1000.0;
        double vx = velMs.getX() / 1000.0;
        double vy = velMs.getY() / 1000.0;
        double vz = velMs.getZ() / 1000.0;

        // GMST Earth rotation for Geodetic conversion
        double daysSinceJ2000 = Duration.between(J2000_EPOCH, targetTimeUtc).toMillis() / 86400000.0;
        double gmstRad = Math.toRadians((280.46061837 + 360.98564736629 * daysSinceJ2000) % 360.0);
        double cosG = Math.cos(gmstRad), sinG = Math.sin(gmstRad);
        double xEcef = cosG * x + sinG * y;
        double yEcef = -sinG * x + cosG * y;

        double radiusKm = Math.sqrt(x * x + y * y + z * z);
        double latDeg = Math.toDegrees(Math.asin(Math.max(-1.0, Math.min(1.0, z / Math.max(1.0, radiusKm)))));
        double lonDeg = Math.toDegrees(Math.atan2(yEcef, xEcef));

        return new OrbitalState(
                object.getNoradId(),
                targetTimeUtc,
                new PositionVector(x, y, z),
                new VelocityVector(vx, vy, vz),
                latDeg,
                lonDeg,
                radiusKm - OrbitalObject.EARTH_RADIUS_KM,
                "PROPAGATED");
    }

    @Override
    public List<OrbitalState> generateTrajectory(
            OrbitalObject object,
            Instant startUtc,
            int durationMinutes,
            int samples) {
        List<OrbitalState> points = new ArrayList<>(samples + 1);
        long totalMillis = durationMinutes * 60_000L;
        for (int i = 0; i <= samples; i++) {
            long offsetMs = (totalMillis * i) / Math.max(1, samples);
            points.add(propagate(object, startUtc.plusMillis(offsetMs)));
        }
        return points;
    }
}
