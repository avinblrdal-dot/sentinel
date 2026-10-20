# Figures

Drawn by `make figures` from Sentinel's own code and results. Every one is
**simulated data**, and says so on the figure. After you train on real
recordings, run `make train-nn` and `make figures` again and they redraw
from your data.

| File | Shows | Use it when the video says |
|---|---|---|
| `01-sonar-range-profile.png` | Echo strength at every distance over time: the dresser, the chair, the person, and the sound going straight from speaker to microphone | "The phone works like sonar" |
| `02-breathing-millimeters.png` | Chest movement in millimeters; Sentinel's measured rate matches the simulated person's; a breath hold goes flat | "precise enough to see a chest move a few millimeters" |
| `03-doppler-fall.png` | Speed toward and away from the phone over time; the fall stands out, then stillness | "a second tone measures speed" |
| `04-neural-network.png` | The network's layers, read from the weights file the app loads | "we trained a neural network" |
| `05-training-curves.png` | Error falling over 80 epochs, on the training people and on a held-out person | "trained in PyTorch" |
| `06-roc-curve.png` | Falls caught against false alarms, both models, with the app's thresholds marked | "catches falls without false alarms" |
| `07-confusion-matrices.png` | What each model thought every movement was | "it can tell a fall from sitting down" |
| `08-stress-test.png` | Both models on hard cases they never trained on | "we tried to break it" |
| `09-dog-false-alarms.png` | The dog false-alarm rate: 27% → 3% → 0% | "a dog running past" |

Say "in simulation" whenever one of these is on screen.
