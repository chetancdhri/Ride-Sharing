package com.rideshare.pricing.places;

/**
 * A place in India.
 *
 * @param name    what to show in bold: a landmark, building, "12 MG Road", a locality
 * @param address the rest of the address: street, locality, city, state, PIN
 * @param kind    what OpenStreetMap says it is (e.g. "railway station", "city"), for an icon or hint
 * @param lat     null for a Google search suggestion: the app fetches /places/details?id= when one is picked
 * @param source  "google" (Google Maps), "osm" (OpenStreetMap geocoder) or "offline" (built-in list of Indian cities)
 * @param id      a Google place id ("google:..."), for /places/details; null otherwise
 */
public record Place(String name, String address, String city, String state, Double lat, Double lon,
                    String kind, String source, String id) {

    public Place(String name, String address, String city, String state, double lat, double lon, String kind, String source) {
        this(name, address, city, state, (Double) lat, (Double) lon, kind, source, null);
    }
}
