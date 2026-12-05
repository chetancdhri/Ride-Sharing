package com.rideshare.pricing.routing;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Road route between two points, for the apps' maps and the driver simulator. */
@RestController
@RequestMapping("/api/v1/routes")
public class RouteController {

    private final RouteService routes;

    public RouteController(RouteService routes) {
        this.routes = routes;
    }

    @GetMapping
    public Route route(@RequestParam double fromLat, @RequestParam double fromLon,
                       @RequestParam double toLat, @RequestParam double toLon) {
        return routes.route(fromLat, fromLon, toLat, toLon);
    }
}
