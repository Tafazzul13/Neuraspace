package com.neuraspace;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Spring Boot entry point for the NeuraSpace Orbital Computation Microservice.
 * Exposes REST endpoints for Orekit-compatible propagation, time-window screening,
 * and simulated collision-avoidance maneuver evaluation.
 */
@SpringBootApplication
public class NeuraSpaceApplication {
    public static void main(String[] args) {
        SpringApplication.run(NeuraSpaceApplication.class, args);
    }
}
