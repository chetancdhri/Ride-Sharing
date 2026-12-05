package com.rideshare.pricing.places;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** Address search ("where to?"), the address of a pin, and the list of cities. India only. */
@RestController
@RequestMapping("/api/v1/places")
public class PlacesController {

    private final PlaceService places;

    public PlacesController(PlaceService places) {
        this.places = places;
    }

    @GetMapping
    public List<Place> search(@RequestParam String q, @RequestParam(required = false) Double lat,
                              @RequestParam(required = false) Double lon, @RequestParam(defaultValue = "6") int limit,
                              @RequestParam(required = false) String session) {
        return places.search(q, lat, lon, limit, session);
    }

    /** Where a search suggestion without coordinates (a Google suggestion) is. */
    @GetMapping("/details")
    public Place details(@RequestParam String id, @RequestParam(required = false) String session) {
        return places.details(id, session);
    }

    @GetMapping("/reverse")
    public Place reverse(@RequestParam double lat, @RequestParam double lon) {
        return places.reverse(lat, lon);
    }

    @GetMapping("/cities")
    public List<IndianCities.City> cities() {
        return places.cities();
    }
}
