package com.rideshare.trip.privacy;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Who runs this Safar service, for the Terms, the Privacy Policy and the grievance contact that Indian law asks
 * for (IT Rules 2021, Digital Personal Data Protection Act 2023). Shown on /legal/ pages and in the apps.
 *
 * @param operator        legal name of the company or person running the service (LEGAL_OPERATOR)
 * @param address         registered address (LEGAL_ADDRESS)
 * @param supportEmail    where riders and partners write for help (SUPPORT_EMAIL)
 * @param grievanceName   the Grievance Officer (GRIEVANCE_OFFICER)
 * @param grievanceEmail  their email (GRIEVANCE_EMAIL); required in production
 * @param grievancePhone  optional phone (GRIEVANCE_PHONE)
 * @param jurisdiction    courts for disputes, e.g. "Pune, Maharashtra" (LEGAL_JURISDICTION)
 * @param retentionDays   how long rides are kept (TRIP_RETENTION_DAYS), quoted in the Privacy Policy
 */
@ConfigurationProperties(prefix = "legal")
public record LegalProperties(String operator, String address, String supportEmail, String grievanceName,
                              String grievanceEmail, String grievancePhone, String jurisdiction, int retentionDays) {

    /** Bump when the Terms or Privacy Policy change in substance: people are asked to accept again. */
    public static final String POLICY_VERSION = "2026-12-01";
    static final String DEFAULT_OPERATOR = "the operator of this Safar service";

    public LegalProperties {
        if (operator == null || operator.isBlank()) operator = DEFAULT_OPERATOR;
        if (retentionDays <= 0) retentionDays = 90;
    }

    public boolean complete() {
        return grievanceEmail != null && grievanceEmail.contains("@") && address != null && !address.isBlank()
                && !operator.equals(DEFAULT_OPERATOR);
    }
}
