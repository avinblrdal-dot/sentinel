# Sentinel classifier report

- Data: `../data/synthetic`  **(synthetic, not evidence of real-world performance)**
- Takes used: 296, takes with no detected event: 4
- Evaluation: leave-one-group-out (5 groups)

## Fall detection

| | Sentinel model | Rule: peak speed >= 1.5 m/s |
|---|---|---|
| Sensitivity (falls caught) | 96.0% | 80.0% |
| Specificity (non-falls ignored) | 98.8% | 64.2% |
| ROC AUC | 0.999 | |

Threshold P(fall) >= 0.442, chosen to catch 95% of falls in cross-validation.

## Confusion matrix (rows = true, columns = predicted)

| | fall | sit | stand | lie | walk | other |
|---|---|---|---|---|---|---|
| **fall** | 47 | 0 | 0 | 0 | 3 | 0 |
| **sit** | 0 | 28 | 9 | 13 | 0 | 0 |
| **stand** | 0 | 9 | 35 | 4 | 0 | 0 |
| **lie** | 0 | 6 | 11 | 32 | 0 | 0 |
| **walk** | 3 | 0 | 0 | 1 | 41 | 5 |
| **other** | 1 | 2 | 0 | 1 | 1 | 44 |

Overall accuracy: 76.7%

## Takes with no detected event

- lie: 1 (S4_sim_lie_014.wav)
- other: 1 (S4_sim_other_049.wav)
- stand: 2 (S1_sim_stand_026.wav, S5_sim_stand_041.wav)

A missed fall here is a fall the system would never have alerted on. Count these against sensitivity when you report results.
