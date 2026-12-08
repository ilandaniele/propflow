export const INSURANCE_COVERAGE_TYPES = ['fire', 'earthquake', 'all_risk', 'liability', 'other'] as const;
export type InsuranceCoverageType = (typeof INSURANCE_COVERAGE_TYPES)[number];
