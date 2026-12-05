package com.rideshare.pricing.places;

import com.rideshare.common.geo.GeoUtils;

import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Major Indian cities (all state and UT capitals and the larger cities): the offline fallback when the
 * geocoder can't be reached, the city list the apps offer, and where the demo fleet is placed.
 */
public final class IndianCities {

    public record City(String name, String state, double lat, double lon) {
        public Place toPlace() {
            return new Place(name, state + ", India", name, state, lat, lon, "city", "offline");
        }
    }

    public static final List<City> ALL = List.of(
            new City("Mumbai", "Maharashtra", 19.0760, 72.8777),
            new City("Delhi", "Delhi", 28.6139, 77.2090),
            new City("Bengaluru", "Karnataka", 12.9716, 77.5946),
            new City("Hyderabad", "Telangana", 17.3850, 78.4867),
            new City("Chennai", "Tamil Nadu", 13.0827, 80.2707),
            new City("Kolkata", "West Bengal", 22.5726, 88.3639),
            new City("Pune", "Maharashtra", 18.5204, 73.8567),
            new City("Ahmedabad", "Gujarat", 23.0225, 72.5714),
            new City("Jaipur", "Rajasthan", 26.9124, 75.7873),
            new City("Lucknow", "Uttar Pradesh", 26.8467, 80.9462),
            new City("Surat", "Gujarat", 21.1702, 72.8311),
            new City("Kanpur", "Uttar Pradesh", 26.4499, 80.3319),
            new City("Nagpur", "Maharashtra", 21.1458, 79.0882),
            new City("Indore", "Madhya Pradesh", 22.7196, 75.8577),
            new City("Bhopal", "Madhya Pradesh", 23.2599, 77.4126),
            new City("Thane", "Maharashtra", 19.2183, 72.9781),
            new City("Navi Mumbai", "Maharashtra", 19.0330, 73.0297),
            new City("Visakhapatnam", "Andhra Pradesh", 17.6868, 83.2185),
            new City("Patna", "Bihar", 25.5941, 85.1376),
            new City("Vadodara", "Gujarat", 22.3072, 73.1812),
            new City("Ghaziabad", "Uttar Pradesh", 28.6692, 77.4538),
            new City("Noida", "Uttar Pradesh", 28.5355, 77.3910),
            new City("Gurugram", "Haryana", 28.4595, 77.0266),
            new City("Faridabad", "Haryana", 28.4089, 77.3178),
            new City("Ludhiana", "Punjab", 30.9010, 75.8573),
            new City("Amritsar", "Punjab", 31.6340, 74.8723),
            new City("Chandigarh", "Chandigarh", 30.7333, 76.7794),
            new City("Agra", "Uttar Pradesh", 27.1767, 78.0081),
            new City("Varanasi", "Uttar Pradesh", 25.3176, 82.9739),
            new City("Prayagraj", "Uttar Pradesh", 25.4358, 81.8463),
            new City("Meerut", "Uttar Pradesh", 28.9845, 77.7064),
            new City("Nashik", "Maharashtra", 19.9975, 73.7898),
            new City("Chhatrapati Sambhajinagar (Aurangabad)", "Maharashtra", 19.8762, 75.3433),
            new City("Solapur", "Maharashtra", 17.6599, 75.9064),
            new City("Kolhapur", "Maharashtra", 16.7050, 74.2433),
            new City("Rajkot", "Gujarat", 22.3039, 70.8022),
            new City("Jodhpur", "Rajasthan", 26.2389, 73.0243),
            new City("Udaipur", "Rajasthan", 24.5854, 73.7125),
            new City("Kota", "Rajasthan", 25.2138, 75.8648),
            new City("Gwalior", "Madhya Pradesh", 26.2183, 78.1828),
            new City("Jabalpur", "Madhya Pradesh", 23.1815, 79.9864),
            new City("Raipur", "Chhattisgarh", 21.2514, 81.6296),
            new City("Ranchi", "Jharkhand", 23.3441, 85.3096),
            new City("Jamshedpur", "Jharkhand", 22.8046, 86.2029),
            new City("Dhanbad", "Jharkhand", 23.7957, 86.4304),
            new City("Bhubaneswar", "Odisha", 20.2961, 85.8245),
            new City("Cuttack", "Odisha", 20.4625, 85.8830),
            new City("Guwahati", "Assam", 26.1445, 91.7362),
            new City("Siliguri", "West Bengal", 26.7271, 88.3953),
            new City("Dehradun", "Uttarakhand", 30.3165, 78.0322),
            new City("Shimla", "Himachal Pradesh", 31.1048, 77.1734),
            new City("Srinagar", "Jammu and Kashmir", 34.0837, 74.7973),
            new City("Jammu", "Jammu and Kashmir", 32.7266, 74.8570),
            new City("Leh", "Ladakh", 34.1526, 77.5771),
            new City("Coimbatore", "Tamil Nadu", 11.0168, 76.9558),
            new City("Madurai", "Tamil Nadu", 9.9252, 78.1198),
            new City("Tiruchirappalli", "Tamil Nadu", 10.7905, 78.7047),
            new City("Puducherry", "Puducherry", 11.9416, 79.8083),
            new City("Thiruvananthapuram", "Kerala", 8.5241, 76.9366),
            new City("Kochi", "Kerala", 9.9312, 76.2673),
            new City("Kozhikode", "Kerala", 11.2588, 75.7804),
            new City("Thrissur", "Kerala", 10.5276, 76.2144),
            new City("Mysuru", "Karnataka", 12.2958, 76.6394),
            new City("Mangaluru", "Karnataka", 12.9141, 74.8560),
            new City("Hubballi", "Karnataka", 15.3647, 75.1240),
            new City("Belagavi", "Karnataka", 15.8497, 74.4977),
            new City("Vijayawada", "Andhra Pradesh", 16.5062, 80.6480),
            new City("Tirupati", "Andhra Pradesh", 13.6288, 79.4192),
            new City("Warangal", "Telangana", 17.9689, 79.5941),
            new City("Panaji", "Goa", 15.4909, 73.8278),
            new City("Imphal", "Manipur", 24.8170, 93.9368),
            new City("Shillong", "Meghalaya", 25.5788, 91.8933),
            new City("Aizawl", "Mizoram", 23.7271, 92.7176),
            new City("Agartala", "Tripura", 23.8315, 91.2868),
            new City("Kohima", "Nagaland", 25.6751, 94.1086),
            new City("Itanagar", "Arunachal Pradesh", 27.0844, 93.6053),
            new City("Gangtok", "Sikkim", 27.3389, 88.6065),
            new City("Port Blair", "Andaman and Nicobar Islands", 11.6234, 92.7265)
    );

    private IndianCities() {
    }

    /** Cities whose name matches the query (prefix first), nearest to the bias point first. */
    public static List<City> search(String query, Double lat, Double lon, int limit) {
        String q = query.toLowerCase(Locale.ROOT).trim();
        Comparator<City> byDistance = Comparator.comparingDouble(c ->
                lat == null || lon == null ? 0 : GeoUtils.haversineKm(lat, lon, c.lat(), c.lon()));
        return ALL.stream()
                .filter(c -> c.name().toLowerCase(Locale.ROOT).contains(q) || c.state().toLowerCase(Locale.ROOT).startsWith(q))
                .sorted(Comparator.<City>comparingInt(c -> c.name().toLowerCase(Locale.ROOT).startsWith(q) ? 0 : 1)
                        .thenComparing(byDistance))
                .limit(limit)
                .toList();
    }

    public static City nearest(double lat, double lon) {
        return ALL.stream().min(Comparator.comparingDouble(c -> GeoUtils.haversineKm(lat, lon, c.lat(), c.lon()))).orElseThrow();
    }
}
