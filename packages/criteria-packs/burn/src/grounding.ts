// Inlined ABA criteria grounding text. Source: data/aba-criteria/aba_referral_criteria.md
// Kept inline here so the package is self-contained and deployable to Lambda
// without filesystem reads.
export const ABA_CRITERIA_GROUNDING = `American Burn Association — burn-center referral criteria (paraphrased):

1. Partial-thickness burns > 10% TBSA.
2. Burns involving face, hands, feet, genitalia, perineum, or major joints.
3. Full-thickness (third-degree) burns in any age group.
4. Electrical burns (including lightning).
5. Chemical burns.
6. Suspected or confirmed inhalation injury.
7. Preexisting medical disorders complicating management.
8. Concomitant trauma when burn injury dominates risk.
9. Burned children at hospitals without pediatric qualification.
10. Patients requiring special social / emotional / rehabilitative intervention.

Operational preferences:
- Pediatric (<18y): prefer pediatric-verified burn center.
- Inhalation: pair ABA verification with Level 1 trauma.
- Chemical / electrical: ABA verification dominant.
- Concomitant major trauma: stabilize at Level 1 trauma first when trauma dominates.

TBSA severity bands used by the engine:
- <10%, no high-risk features: courtesy-rank nearest ABA center.
- 10-20%: standard transfer.
- 20-40%: high-priority, weight transport time heavily.
- >40%: critical, consider air transport where weather permits.`;
