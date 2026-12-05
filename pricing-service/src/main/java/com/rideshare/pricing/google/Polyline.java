package com.rideshare.pricing.google;

import java.util.ArrayList;
import java.util.List;

/** Decodes Google's encoded polyline format (precision 5) into [lat, lon] pairs. */
public final class Polyline {

    private Polyline() {
    }

    public static List<double[]> decode(String encoded) {
        List<double[]> points = new ArrayList<>();
        int index = 0, lat = 0, lon = 0;
        while (index < encoded.length()) {
            int[] r = next(encoded, index);
            lat += r[0];
            r = next(encoded, index = r[1]);
            lon += r[0];
            index = r[1];
            points.add(new double[]{lat / 1e5, lon / 1e5});
        }
        return points;
    }

    private static int[] next(String s, int index) {
        int result = 0, shift = 0, b;
        do {
            if (index >= s.length()) throw new IllegalArgumentException("Truncated polyline");
            b = s.charAt(index++) - 63;
            result |= (b & 0x1f) << shift;
            shift += 5;
        } while (b >= 0x20);
        return new int[]{(result & 1) != 0 ? ~(result >> 1) : result >> 1, index};
    }
}
