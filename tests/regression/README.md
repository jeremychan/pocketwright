Every fixed accuracy bug must produce a regression test where feasible.

Format: `.gb` + `.json` expectation, plus minimal TS reproducer in `cases/*.ts` that drives core directly without ROM.

Ongoing: seed this dir as bugs are discovered. Never fix without regression.
