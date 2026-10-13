# Sentinel classifier report

- Data: `../data/synthetic`  **(synthetic, not evidence of real-world performance)**
- Takes used: 579, takes with no detected event: 21
- Evaluation: leave-one-group-out (5 groups)

## Fall detection

| | Sentinel model | Rule: peak speed >= 1.5 m/s |
|---|---|---|
| Sensitivity (falls caught) | 95.0% | 78.0% |
| Specificity (non-falls ignored) | 97.3% | 63.3% |
| ROC AUC | 0.995 | |

Threshold P(fall) >= 0.323, chosen to catch 95% of falls in cross-validation.

## Confusion matrix (rows = true, columns = predicted)

| | fall | sit | stand | lie | walk | other |
|---|---|---|---|---|---|---|
| **fall** | 92 | 1 | 0 | 1 | 5 | 1 |
| **sit** | 0 | 62 | 13 | 23 | 0 | 0 |
| **stand** | 0 | 12 | 76 | 9 | 0 | 0 |
| **lie** | 0 | 15 | 13 | 66 | 0 | 0 |
| **walk** | 7 | 0 | 0 | 0 | 91 | 2 |
| **other** | 0 | 0 | 0 | 1 | 0 | 89 |

Overall accuracy: 82.2%

## Takes with no detected event

- lie: 6 (S3_sim_lie_015.wav, S4_sim_lie_033.wav, S4_sim_lie_073.wav, S4_sim_lie_081.wav, S5_sim_lie_029.wav...)
- other: 10 (S2_sim_pet_033.wav, S2_sim_pet_057.wav, S2_sim_pet_080.wav, S3_sim_other_090.wav, S3_sim_pet_034.wav...)
- sit: 2 (S1_sim_sit_026.wav, S5_sim_sit_041.wav)
- stand: 3 (S1_sim_stand_084.wav, S3_sim_stand_013.wav, S5_sim_stand_067.wav)

A missed fall here is a fall the system would never have alerted on. Count these against sensitivity when you report results.
