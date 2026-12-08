package com.rideshare.pricing.routing;

/** Turns OSRM's manoeuvre (type + modifier) into the app's manoeuvre names and spoken-style instructions. */
public final class Maneuvers {

    private Maneuvers() {
    }

    /** OSRM: type (turn, new name, depart, arrive, merge, on ramp, off ramp, fork, end of road, continue,
     *  roundabout, rotary, roundabout turn, notification) and modifier (left, slight left, sharp left, uturn, ...). */
    public static String osrmName(String type, String modifier) {
        String side = modifier == null ? "" : modifier.replace(' ', '-');
        String dir = side.contains("left") ? "left" : side.contains("right") ? "right" : "";
        return switch (type == null ? "" : type) {
            case "depart" -> "depart";
            case "arrive" -> "arrive";
            case "roundabout", "rotary", "roundabout turn", "exit roundabout", "exit rotary" -> dir.isEmpty() ? "roundabout-right" : "roundabout-" + dir;
            case "merge" -> dir.isEmpty() ? "merge" : "merge-" + dir;
            case "on ramp", "off ramp" -> dir.isEmpty() ? "ramp" : "ramp-" + dir;
            case "fork" -> dir.isEmpty() ? "fork" : "fork-" + dir;
            default -> switch (side) {
                case "uturn" -> "uturn";
                case "straight", "" -> "straight";
                default -> side.startsWith("slight") || side.startsWith("sharp") ? side : "turn-" + side;
            };
        };
    }

    public static String osrmInstruction(String type, String modifier, String road, Integer exit) {
        String onto = road == null || road.isBlank() ? "" : " onto " + road;
        String mod = modifier == null ? "" : modifier;
        return switch (type == null ? "" : type) {
            case "depart" -> road == null || road.isBlank() ? "Start driving" : "Head along " + road;
            case "arrive" -> "You have arrived";
            case "roundabout", "rotary", "roundabout turn" ->
                    exit != null && exit > 0 ? "At the roundabout, take the " + ordinal(exit) + " exit" + onto : "Enter the roundabout" + onto;
            case "exit roundabout", "exit rotary" -> "Exit the roundabout" + onto;
            case "merge" -> "Merge" + onto;
            case "on ramp" -> "Take the ramp" + (mod.contains("left") ? " on the left" : mod.contains("right") ? " on the right" : "") + onto;
            case "off ramp" -> "Take the exit" + (mod.contains("left") ? " on the left" : mod.contains("right") ? " on the right" : "") + onto;
            case "fork" -> "Keep " + (mod.contains("left") ? "left" : "right") + " at the fork" + onto;
            case "end of road" -> "Turn " + (mod.contains("left") ? "left" : "right") + " at the end of the road" + onto;
            case "new name", "continue" -> mod.equals("straight") || mod.isEmpty() ? "Continue" + onto : turn(mod) + onto;
            default -> mod.equals("straight") || mod.isEmpty() ? "Continue straight" + onto : turn(mod) + onto;
        };
    }

    private static String turn(String modifier) {
        return switch (modifier) {
            case "uturn" -> "Make a U-turn";
            case "slight left" -> "Bear left";
            case "slight right" -> "Bear right";
            case "sharp left" -> "Turn sharp left";
            case "sharp right" -> "Turn sharp right";
            case "left" -> "Turn left";
            case "right" -> "Turn right";
            default -> "Continue";
        };
    }

    /** Google Routes maneuver (TURN_LEFT, RAMP_RIGHT, ROUNDABOUT_LEFT, ...) as the app's names. */
    public static String googleName(String maneuver) {
        if (maneuver == null || maneuver.isBlank() || maneuver.equals("MANEUVER_UNSPECIFIED")) return "straight";
        String m = maneuver.toLowerCase().replace('_', '-');
        return switch (m) {
            case "turn-slight-left" -> "slight-left";
            case "turn-slight-right" -> "slight-right";
            case "turn-sharp-left" -> "sharp-left";
            case "turn-sharp-right" -> "sharp-right";
            case "uturn-left", "uturn-right" -> "uturn";
            case "depart", "straight", "merge", "name-change" -> m.equals("name-change") ? "straight" : m;
            default -> m;
        };
    }

    private static String ordinal(int n) {
        return switch (n) {
            case 1 -> "1st";
            case 2 -> "2nd";
            case 3 -> "3rd";
            default -> n + "th";
        };
    }
}
