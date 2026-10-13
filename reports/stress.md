# Stress test (simulated)

Shipped model (`../web/public/model.json`), trained on 579 simulated takes with training mix {'other': (('other', 0.7), ('pet', 0.3))}. Alert rule: P(fall) >= 0.32 and post-event stillness >= 0.5. 60 new takes per case.

| Case | Should alert? | Alerted | 95% interval | No event detected | Verdict |
|---|---|---|---|---|---|
| fall | yes | 92% | 82%-96% | 0 | ok |
| slow_fall | yes | 65% | 52%-76% | 0 | **weak spot** |
| partial_fall | yes | 60% | 47%-71% | 0 | **weak spot** |
| pet | no | 3% | 1%-11% | 16 | ok |
| other | no | 0% | 0%-6% | 0 | ok |
| sit | no | 0% | 0%-6% | 2 | ok |

The interval is where the true rate probably is, given only this many takes.
"No event detected" counts as no alert: for a fall that is a miss.

Weak spots are what to look hardest at in real recordings: record more of
them, and check them in `analyze.py`. Simulated results find weak spots;
they do not measure real-world performance.
