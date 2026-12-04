package com.rideshare.pricing.domain;

import com.rideshare.pricing.config.PricingProperties;

/**
 * Pure surge math, kept free of I/O so it can be reasoned about and unit-tested in isolation.
 *
 * <pre>
 *   ratio = demand / max(supply, 1)
 *   raw   = 1.0                                    if demand &lt; minDemand or ratio &lt;= 1
 *         = min(max, 1 + sensitivity * (ratio-1))  otherwise
 *   next  = prev + smoothing * (raw - prev)         exponential moving average, stops price flapping
 *   shown = next rounded to 0.1 <b>towards raw</b>, never below 1.0
 * </pre>
 * Rounding towards the target matters: with plain half-up rounding, decay from 1.1 gives 1.05,
 * which rounds back to 1.1, and the zone stays surged forever.
 */
public final class SurgeCalculator {

    private final PricingProperties.Surge cfg;

    public SurgeCalculator(PricingProperties.Surge cfg) {
        this.cfg = cfg;
    }

    public double raw(long demand, long supply) {
        if (demand < cfg.minDemand()) {
            return 1.0;
        }
        double ratio = (double) demand / Math.max(supply, 1);
        if (ratio <= 1.0) {
            return 1.0;
        }
        return Math.min(cfg.maxMultiplier(), 1.0 + cfg.sensitivity() * (ratio - 1.0));
    }

    public double next(double previous, long demand, long supply) {
        double raw = raw(demand, supply);
        double smoothed = previous + cfg.smoothing() * (raw - previous);
        double tenths = smoothed * 10.0;
        double rounded = (raw >= previous ? Math.ceil(tenths - 1e-9) : Math.floor(tenths + 1e-9)) / 10.0;
        return Math.max(1.0, Math.min(cfg.maxMultiplier(), rounded));
    }
}
