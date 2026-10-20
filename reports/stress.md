# Stress test (simulated)

Shipped models, trained on 579 simulated takes with training mix {'other': (('other', 0.7), ('pet', 0.3))}, tested on 60 new takes per case (a different random seed). Alert rule for each model: P(fall) over its own threshold (Logistic regression 0.32, Neural network 0.50, Ensemble 0.50) and post-event stillness >= 0.5.

| Case | Should alert? | Logistic regression | Neural network | Ensemble | No event detected |
|---|---|---|---|---|---|
| fall | yes | 92% (82%-96%) | 100% (94%-100%) | 100% (94%-100%) | 0 |
| slow_fall | yes | 65% (52%-76%) **weak** | 100% (94%-100%) | 98% (91%-100%) | 0 |
| partial_fall | yes | 60% (47%-71%) **weak** | 82% (70%-89%) **weak** | 77% (65%-86%) **weak** | 0 |
| pet | no | 3% (1%-11%) | 0% (0%-6%) | 0% (0%-6%) | 16 |
| other | no | 0% (0%-6%) | 0% (0%-6%) | 0% (0%-6%) | 0 |
| sit | no | 0% (0%-6%) | 0% (0%-6%) | 0% (0%-6%) | 2 |

Brackets are the 95% interval: where the true rate probably is, given only
this many takes. Slow and partial falls are left out of training on purpose,
so these rows measure how each model copes with falls it has never seen.
"No event detected" counts as no alert: for a fall that is a miss.

Weak spots are what to look hardest at in real recordings: record more of
them, and check them in `analyze.py`. Simulated results find weak spots;
they do not measure real-world performance.
