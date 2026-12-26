# Sentinel

**An old phone on a shelf that watches over someone, using sound no one can hear.**

Sentinel turns a spare smartphone into a camera-free fall and breathing
sensor. The phone plays inaudible sound (18–21 kHz) and listens to the
echoes. From those echoes it tracks breathing from across the room, flags
breathing pauses, and detects falls. When it thinks someone fell, it asks
"Did you fall?" and gives them 20 seconds to cancel; if they don't, it
alerts their family's phones. No audio or images leave the room.

Built for the 2026 Congressional App Challenge (Texas District 4) by
Avin Agrawal and Ishaan Thakur, Reedy High School, Frisco, Texas.

**Demo video (3 min):** https://youtube.com/watch?v=SGVbIItC5PA

> **Status:** reference implementation. Every number below comes from a
> physics simulator. I've run it on my own phones in my own room, but I
> haven't measured accuracy on real phones yet. That is the next step.
>
> **Not a medical device.** It can miss a fall, and it doesn't diagnose sleep apnea.

## Why I built it

My grandpa was staying with my family for a few weeks, and one night he fell
in his room. The whole family was home, and nobody knew until the morning.
Falls are the leading cause of injury death for Americans over 65, and the
usual fix, a pendant with a help button, only works if someone is wearing it
and can press it. Sentinel needs no camera, nothing to wear, and no new
hardware, just an old phone that most families already have in a drawer.

## My role

- Came up with the idea after my grandpa's fall, and set the rules the app had
  to follow: no camera, nothing to wear, and no new hardware.
- Decided how it should feel for an older person: one question in giant
  letters, the whole screen as the "I'm okay" button, and alerts that reach
  family even with the app closed.
- Tested it in my own room on my own devices, including breathing in front of
  it, holding my breath, and reenacting falls, and retested after every fix.
- Filmed and directed the demo video and checked every number in it against
  the test results. Ishaan presented the neural network and the app walkthrough.

## How it works

| | |
|---|---|
| ![Breathing measured in millimeters](docs/video/figures/02-breathing-millimeters.png) | ![A fall in the Doppler speed](docs/video/figures/03-doppler-fall.png) |
| **Breathing:** an 18–20 kHz chirp works like sonar and measures chest movement of a few millimeters from across the room. | **Falls:** a steady 21 kHz tone shifts pitch when anything moves (the Doppler effect), and a fall stands out. |
| ![Dog false alarms falling to zero](docs/video/figures/09-dog-false-alarms.png) | ![The neural network](docs/video/figures/04-neural-network.png) |
| **False alarms:** a dog running past set off 27% of alerts at first, then 3% with a scene-change check, then 0% with the neural network (simulation). | **Neural network:** a 1-D convolutional network trained in PyTorch, rewritten in TypeScript so it runs on the phone. |

- **Signal processing:** Python with NumPy and SciPy, ported to TypeScript and
  checked against the Python version to nine decimal places.
- **Alerts:** a Node.js relay with encrypted Web Push, so alerts reach family
  phones even when the page is closed, plus offline queueing and escalation.
- **Tests:** 149 automated tests across Python, the web app, and the server.

## Quick start

Requirements: Python 3.10+, Node 20+.

```sh
make setup      # Python venv + web dependencies
make test       # all three test suites
make demo       # build, simulate a night, start the relay
```

Then open:
- **Sensor**, replaying a simulated night: http://localhost:8080/?replay=/samples/scenario.wav
- **Family view**: http://localhost:8080/family (household code: whatever you set on the sensor)
- **Relay status**: http://localhost:8080/dashboard (uptime, sensors online, alert delivery, push; totals only)

## On real phones

Phones only allow the microphone on a secure (`https://`) page.

```sh
make cert       # self-signed certificate for this computer's Wi-Fi address
make relay      # prints the https://<your-ip>:8443 addresses
```

1. On the **sensor phone**, open `https://<your-ip>:8443/` and accept the certificate warning. Set the room and a household code, then tap **Start watching**.
2. Go to **Check phone** and run the check. Don't trust a phone that fails it.
3. On a **family phone**, open `https://<your-ip>:8443/family` and enter the same household code. Tap **Turn on phone alerts** so falls reach the phone even with the page closed (on iPhone, first Share → Add to Home Screen and open it from there).

### AI morning summaries (optional)

Off by default. To let the family page write summaries with Claude, start the
relay with summaries on and Anthropic credentials available
(`ANTHROPIC_API_KEY`, or a profile from `ant auth login`):

```bash
SENTINEL_AI_SUMMARIES=1 make relay
```

Then tick **Write the summary with AI** on the family page. Each summary is
one short request to `claude-opus-5-5` and costs about a cent. See
`docs/DESIGN.md`, "Morning summaries," for exactly what is sent.

## Repository

```
config/sentinel.json      signal parameters shared by Python and TypeScript
python/sentinel/          reference signal processing and training
  waveform.py             the transmitted chirp + tone
  simulate.py             physics simulator (exact fractional delays)
  ranging.py              range profiles, sidelobe-weighted correlation
  respiration.py          bin choice, circle fit, rate, pause detection
  doppler.py              motion from the tone's Doppler shift
  events.py, features.py  motion events and their 11 features
  model.py                classifier, leave-one-person-out evaluation
  synth.py, dataset.py    simulated activities; reading recorded takes
python/scripts/           feasibility, training, analysis, fixtures, stress test
python/examples/          small hands-on scripts (range and breathing by hand)
web/src/dsp/              TypeScript port, pinned to Python by parity tests
web/src/engine/           streaming pipeline (no browser APIs; tested in Node)
web/src/audio/            mic capture with processing off, wake lock, phone check
web/src/net/              relay client with offline queue, WAV, ZIP, IndexedDB
web/src/ui/               sensor and family screens
server/                   relay: heartbeats, events, SSE, offline watchdog, Web Push
docs/                     DESIGN, DATA_PROTOCOL, SUBMISSION
docs/video/               explainer animation, title/tools/end cards, captions
```

Read [`docs/DESIGN.md`](docs/DESIGN.md) for how it works and why, and for
the bugs the tests caught.

## Tests

| Suite | Count | What it checks |
|---|---|---|
| `python/tests` | 55 | DSP against simulator ground truth: range, phase-to-mm, breathing rate, pauses, Doppler speed, events, features (including scene change), model export, paced-breathing accuracy, audible-sound detection |
| `web/test` | 51 | FFT vs. naive DFT; parity with Python at every stage; the streaming pipeline end to end on simulated audio; the relay offline queue; WAV/ZIP formats; room calibration; the automatic phone check |
| `server/test` | 43 | heartbeats, de-duplication, households, offline/online, acknowledgements, SSE, restart persistence, static files, path traversal, unanswered-alert escalation; Web Push encryption against the RFC 8291 example, VAPID signatures, the push-service allowlist, delivery and unsubscribe; night statistics, the CSV export, and morning summaries with the model stubbed out; the status dashboard, including that it never reveals a household |

## Common tasks

```sh
make fixtures                 # after changing an algorithm: regenerate parity fixtures
cd python && ../.venv/bin/python scripts/stress_test.py   # shipped model vs. harder simulated cases
cd python && ../.venv/bin/python scripts/analyze.py ../data/real/P1_shelfA_fall_001.wav
cd python && ../.venv/bin/python scripts/train.py --data ../data/real --group-by person
```

## Third-party code

Runtime: **none** in the browser app. The relay has one **optional**
dependency, Anthropic's SDK (`@anthropic-ai/sdk`, MIT), used only for AI
morning summaries; without it, everything else works and the family page
shows the basic summary. Everything else in `web/src` and `server/` is project
code, plus browser and Node built-ins.

Development and research only:

| Package | Use | License |
|---|---|---|
| NumPy, SciPy | signal processing in the reference implementation | BSD-3 |
| scikit-learn | training the classifier (the exported model runs on our own code) | BSD-3 |
| PyTorch | training the neural network (the app runs it with our own TypeScript, `web/src/dsp/nn.ts`) | BSD-3 |
| Matplotlib | analysis plots | PSF-style |
| sounddevice | laptop audio for feasibility tests | MIT |
| pytest | Python tests | MIT |
| TypeScript, Vite, Vitest | build tooling and web tests | Apache-2.0 / MIT |
