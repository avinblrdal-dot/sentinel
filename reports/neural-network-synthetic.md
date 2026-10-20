# Neural network vs. logistic regression

- Data: `../data/synthetic`  **(synthetic, not evidence of real-world performance)**
- Takes: 579. Evaluation: leave-one-group-out (5 groups), the same folds for every model.
- Network: 1-D convolutional, 10,630 weights, 80 epochs, trained with PyTorch.
- Every threshold is chosen to catch 95% of falls in cross-validation.

| Model | Falls caught | Non-falls ignored | ROC AUC | Accuracy (6 classes) |
|---|---|---|---|---|
| Logistic regression (11 features) | 95.0% | 97.3% | 0.995 | 82.2% |
| Neural network (raw Doppler) | 100.0% | 99.8% | 1.000 | 95.7% |
| Ensemble (average of both) | 99.0% | 99.8% | 1.000 | 95.3% |

The logistic regression sees 11 measurements chosen by hand; the network
sees about six seconds of the raw Doppler signal and learns its own.
Where the two disagree, averaging them (the ensemble) is usually
steadier than either alone. Scores within a point or two of each other
are within the noise of this many takes.

## Logistic regression (11 features): confusion matrix (rows = true, columns = predicted)

| | fall | sit | stand | lie | walk | other |
|---|---|---|---|---|---|---|
| **fall** | 92 | 1 | 0 | 1 | 5 | 1 |
| **sit** | 0 | 62 | 13 | 23 | 0 | 0 |
| **stand** | 0 | 12 | 76 | 9 | 0 | 0 |
| **lie** | 0 | 15 | 13 | 66 | 0 | 0 |
| **walk** | 7 | 0 | 0 | 0 | 91 | 2 |
| **other** | 0 | 0 | 0 | 1 | 0 | 89 |

## Neural network (raw Doppler): confusion matrix (rows = true, columns = predicted)

| | fall | sit | stand | lie | walk | other |
|---|---|---|---|---|---|---|
| **fall** | 100 | 0 | 0 | 0 | 0 | 0 |
| **sit** | 0 | 87 | 3 | 8 | 0 | 0 |
| **stand** | 0 | 6 | 88 | 3 | 0 | 0 |
| **lie** | 0 | 1 | 0 | 93 | 0 | 0 |
| **walk** | 1 | 1 | 0 | 0 | 97 | 1 |
| **other** | 0 | 0 | 1 | 0 | 0 | 89 |

## Ensemble (average of both): confusion matrix (rows = true, columns = predicted)

| | fall | sit | stand | lie | walk | other |
|---|---|---|---|---|---|---|
| **fall** | 100 | 0 | 0 | 0 | 0 | 0 |
| **sit** | 0 | 85 | 4 | 9 | 0 | 0 |
| **stand** | 0 | 7 | 88 | 2 | 0 | 0 |
| **lie** | 0 | 1 | 0 | 93 | 0 | 0 |
| **walk** | 1 | 1 | 0 | 0 | 97 | 1 |
| **other** | 0 | 0 | 1 | 0 | 0 | 89 |
