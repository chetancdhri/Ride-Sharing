package com.rideshare.pricing.places;

/**
 * A place in India.
 *
 * @param name    what to show in bold: a landmark, building, "12 MG Road", a locality
 * @param address the rest of the address: street, locality, city, state, PIN
 * @param kind    what OpenStreetMap says it is (e.g. "railway station", "city"), for an icon or hint
 * @param source  "osm" from the geocoder, "offline" from the built-in list of Indian cities
 */
public record Place(String name, String address, String city, String state, double lat, double lon,
                    String kind, String source) {
}
