package com.rideshare.pricing.web;

import com.rideshare.pricing.domain.QuoteService;
import com.rideshare.pricing.domain.SurgeEngine;
import com.rideshare.proto.location.VehicleType;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/pricing")
public class PricingController {

    private final QuoteService quoteService;
    private final SurgeEngine surgeEngine;

    public PricingController(QuoteService quoteService, SurgeEngine surgeEngine) {
        this.quoteService = quoteService;
        this.surgeEngine = surgeEngine;
    }

    @GetMapping("/quote")
    public QuoteService.Quote quote(@RequestParam double pickupLat, @RequestParam double pickupLon,
                                    @RequestParam double dropoffLat, @RequestParam double dropoffLon,
                                    @RequestParam(defaultValue = "AUTO") VehicleType vehicleType) {
        return quoteService.quote(vehicleType, pickupLat, pickupLon, dropoffLat, dropoffLon);
    }

    /** Lets rider apps show "prices are higher than usual" before requesting a quote. */
    @GetMapping("/surge")
    public Map<String, Object> surge(@RequestParam double lat, @RequestParam double lon,
                                     @RequestParam(defaultValue = "AUTO") VehicleType vehicleType) {
        String zone = surgeEngine.zoneOf(vehicleType, lat, lon);
        return Map.of("zone", zone, "surgeMultiplier", surgeEngine.currentMultiplier(zone));
    }

    /** Active surge zones with their demand/supply, for the ops heatmap. */
    @GetMapping("/zones")
    public java.util.List<SurgeEngine.ZoneStats> zones() {
        return surgeEngine.zones();
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail badRequest(IllegalArgumentException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }
}
