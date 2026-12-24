# Sage Mode V6 Development

## Frozen research snapshots

Production:
644a287184cdd267bca09c45db8731ff818536d6

Shadow Clone:
cf28a4a10e558924a023eeb69f8b547d2245b90b

Original engine:
e4ab2295ec894fec5e4e3b661471125cf723e79b

## Preliminary data audit

Historical observations: 1802
Eligible observations: 1751
Excluded observations: 51
Production forecasts: 6757
Evaluated production forecasts: 4978
Shadow forecasts: 1924
Matched Shadow forecasts: 1420

Median report interval: 60 minutes.

## Feature extraction

- Three-hour observation window
- Minimum trend span: 30 minutes
- Maximum live report age: 90 minutes
- Bridge and lane isolation
- Historical difference
- Recent mean and variability
- Hourly rate of change
- Weekday morning classification
- Temporal leakage safeguards

## Verification

Original tests: 144
New feature tests: 27
Total passing tests: 171
Failures: 0

## Limitations

Feature tests do not establish forecast accuracy.
Training and evaluation datasets overlap.
CBP reports are not individual traveler wait times.
Historical baseline assumptions remain provisional.
Holiday observations may not represent school weeks.
Zaragoza general-lane coverage remains unavailable.
Feature parameters require empirical validation.

V6 remains experimental and is not deployed.
