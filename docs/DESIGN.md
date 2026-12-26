# Sentinel design

How it works, why each decision was made, what the tests caught, and what
it can't do. Numbers are for a 48 kHz device, which almost every phone is.

## System

```
 SENSOR PHONE (on a shelf)                                   FAMILY PHONE
 ┌───────────────────────────────────────────────┐          ┌──────────────┐
 │ speaker ◄── looping transmit frame            │          │ family.html  │
 │              chirp 18-20 kHz + tone 21 kHz    │          │  rooms       │
 │                                               │          │  alerts      │
 │ mic ──► AudioWorklet ──► SentinelPipeline     │          │  timeline    │
 │   (all OS processing off)   │                 │          └──────▲───────┘
 │                             ├─ every 2048 samples: range profile│
 │                             │    └─ every 1 s: breathing, pauses│ SSE
 │                             └─ every 512 samples: Doppler hop   │
 │                                  └─ motion events → classifier  │
 │                                       └─ fall? → 20 s countdown │
 │                                                       │         │
 │  RelayClient: heartbeat every 30 s, events queued ────┼──► relay server
 │  and retried until acknowledged                       │    (Node, no deps)
 └───────────────────────────────────────────────┘          watchdog: offline
```

No audio ever leaves the sensor phone. The relay only sees heartbeats (room
state, breathing rate) and events (fall alert, pause, offline).

## Why two transmitted signals

| | Chirp (FMCW) 18–20 kHz | Tone (CW) 21 kHz |
|---|---|---|
| Measures | *How far away* each echo is | *How fast* things are moving |
| Used for | Breathing: millimeters at one distance | Falls: meters per second anywhere |
| Rate | one profile per 2048 samples = 23.4/s | one spectrum per 512 samples = 93.75/s |

A chirp alone can't measure falls. Range comes from correlating each
2048-sample frame against the chirp, and motion shows up as the *phase* of a
range bin changing between frames. Phase wraps every half wavelength
(9.03 mm at 19 kHz), so between two frames, anything moving faster than a
quarter wavelength per frame aliases:

    v_max = (λ/4) × frame rate = (18.05 mm / 4) × 23.4/s ≈ 0.106 m/s

Breathing moves the chest about 1 cm/s, well under that limit. A fall moves
at 1.5–3 m/s, about 20× over it. So falls need a second signal. A pure tone's
Doppler shift has no such limit: f_d = 2·v·f/c = **122 Hz per m/s**, measured
directly from a short FFT.

## Signal design

| Quantity | Value | From |
|---|---|---|
| Frame length | 2048 samples, 42.7 ms | power of two for the FFT; 7.3 m round trip |
| Range per lag | 3.57 mm | c / (2 fs) |
| Range resolution | ~8.6 cm (about 13 cm after weighting) | c / (2 × 2 kHz) |
| Range searched | 0.24 – 3.0 m, every 4th lag | config `ranging` |
| Breathing phase scale | 2π per 9.03 mm | c / (2 f_center) |
| Tone | exactly bin 896 = 21 000.0 Hz | snapped so it repeats every frame |
| Doppler bin | 23.4 Hz = 0.191 m/s | fs / 2048, converted |
| Doppler span | ±16 bins = ±3.06 m/s | config `max_speed_mps` |

**Why 18–21 kHz.** Hearing above about 16 kHz fades through adulthood, and
most people past middle age can't hear 18 kHz, so the people this is for
won't hear it. Phone
speakers fall off above about 20–21 kHz, which caps the top of the band.
Teenagers may faintly hear 18 kHz. Test it on a few people first; if it's audible,
move the chirp up in `config/sentinel.json`.

**Why the tone is snapped to a bin.** If the tone completes a whole number
of cycles in each 2048-sample window, then every *stationary* reflection is
too, and with a periodic Hann window its energy lands in exactly three FFT
bins, wherever the window starts. Those three bins are notched out, and
everything left is motion. `test_bin_exact_tone_confines_static_energy`
checks that static leakage outside the notch is below −60 dB.

**Why the chirp has a taper.** The frame loops, so the sweep jumps from
20 kHz back to 18 kHz every 42.7 ms. Without a taper that jump splatters
energy into the audible band as a click. A 10% Tukey taper keeps audible-band
energy below −60 dB (`test_energy_stays_out_of_the_audible_band`).

**Why the phone listens to itself.** The signal Sentinel *sends* has nothing
audible in it. A real speaker isn't perfectly linear, though, and its
distortion mixes the tone and the chirp into a product at
|21 kHz − 18…20 kHz| = 1–3 kHz, right where hearing is most sensitive. No
simulator predicts how big that is on a given phone, so the phone measures it
(`audibility.py`, `audibleLeakDb` in `diagnostics.ts`). Everything the speaker
adds repeats exactly every 2048 samples, like the signal itself, so averaging
about 140 consecutive frames keeps it and shrinks the room's own noise
(talking, a fan) 140-fold. If the repeating audible sound is louder than the
room's background *at the microphone*, Sentinel turns itself down 6 dB and
checks again, down to −18 dB. If turning down makes the sonar signal too
weak, it goes back up one step and stops: a sensor that can't hear a fall is
worse than a faint sound (`engine/autocheck.ts`). The microphone is a few
centimeters from the speaker, so a person across the room hears it about
30 dB quieter than the microphone does; the test is deliberately strict.

## Breathing

1. **Range profiles.** Circular cross-correlation of each frame with the chirp. The frame repeats, so frame boundaries don't matter. The correlation filter is *whitened and Hann-weighted* (see "what the tests caught").
2. **Direct-path alignment.** The strongest static return in the first 2 s is the speaker-to-mic path. Lags are rotated so it sits at zero.
3. **Find the person.** For each candidate range, compute the energy in the breathing band (6–40 /min) over the last 24 s. Rank ranges by *band energy × band fraction*, which doesn't depend on the device's gain. Switch ranges only when a new one is 1.5× better, so the trace doesn't jump between neighboring bins.
4. **Circle fit.** At the chosen range, the complex samples are a static reflection plus the moving chest: z = S + A·e^{jφ}. That traces an arc around S. An algebraic least-squares fit finds S, and the angle *around S* (not around zero) is the chest phase. It's converted to millimeters.
5. **Rate.** A zero-padded FFT of the detrended displacement, the peak in the band, then parabolic interpolation.
6. **Pauses.** The moving RMS over 4 s, against the median over the last 2 minutes. A pause is below 25% for ≥ 10 s, and ends above 50%.

We report **"breathing pauses," not apneas**. Sleep medicine scores an
apnea with airflow and oxygen sensors we don't have, and never from sound
alone. Sentinel does not diagnose sleep apnea.

## Falls

1. **Per-hop spectrum** around the tone, minus a per-bin noise floor. Bins more than 8 dB over the floor count as motion.
2. **Events.** Hysteresis on total motion energy: start above 6 dB, continue above 3 dB, merge gaps under 0.6 s, split at 8 s.
3. **Eleven features per event**, each with a physical meaning (`features.py`): peak and 90th-percentile speed, duration, rise time, stop time, energy, stillness afterward, direction, acceleration, and variability from the tone, plus **scene change** from the chirp: how much the room's static echoes differ between the second before the event and the end of the 4 s after it. A fall moves the biggest reflector in the room and leaves it somewhere new; a dog running past leaves the room as it was. It compares magnitudes, not phases, so breathing doesn't count, and if either window is missing it reports "changed" so missing data can never veto an alert.
4. **Classifier.** Standardized features into multinomial logistic regression over six classes. It has 72 parameters, small enough to train on a few hundred takes, run on an old phone, and inspect.
5. **Threshold** chosen to catch 95% of falls in cross-validation. A missed fall costs far more than a false alarm, and the 20 s "Did you fall?" countdown lets the person cancel a false alarm.
6. **Evaluation** holds out one *person* at a time. Shuffled k-fold would put near-identical takes from the same session in both train and test, and inflate the score.

On simulated data the model catches 95% of falls at 97.3% specificity. A
simple speed threshold manages 78% at 63%. **These are simulator numbers and
show only that the pipeline works.** The real numbers need
real-phone testing.

### Stress test

Cross-validation only tests the kinds of takes the model trained on.
`scripts/stress_test.py` runs the shipped model on harder simulated cases
it has not seen, each with a 95% confidence interval (`reports/stress.md`):

| Case | Alerts | Wanted |
|---|---|---|
| Standard fall | 92% | all |
| Slow fall (bracing all the way down) | 65% | all |
| Partial fall (stopped by knees, bed, wall) | 60% | all |
| Small dog running past a seated person | 3% | none |
| Sitting down | 0% | none |

The first run found that **a dog set off a fall alert in 27% of takes**: to
the Doppler features, a fast small dog looks like a fast fall. Two changes
fixed it: the scene-change feature, and pets in the training data (30% of
`other` takes). Slow and partial falls are left out of training on purpose,
so the stress test keeps measuring falls the model has never seen. They are
the weak spot, and the data protocol now asks for them.

## Room calibration

The presence threshold that separates "someone is here" from "empty room"
depends on the phone, the room, and where the phone sits. **Check phone →
Calibrate this room** measures both states for 35 seconds each and puts the
threshold halfway between them in dB. Only the last five readings of each
measurement count, because the breathing window is 24 s long and the early
readings still contain whatever was there before. If the two states are less
than 6 dB apart the calibration is refused and the previous threshold kept: a
bad calibration must never replace a good one (`web/test/calibration.test.ts`).

## Breathing accuracy

"The trace looks like breathing" is not a measurement. The **breathing
accuracy test** has the person breathe along with an on-screen pacer at a
known rate (8, 12, 16, or 20 per minute) for 60 seconds. The pacer is the
ground truth. `validate_breathing.py` skips the first 10 s, while people fall
into rhythm, estimates the rate over one 24 s window, and reports mean
absolute error and bias. In simulation the error is under 0.5 breaths per
minute; the real number comes from your recordings.

## Alerts that nobody answers

A fall alert that nobody acknowledges within 5 minutes
(`alerts.escalate_after_s`) produces one `unanswered` event. Family phones
ring again, and the banner says to call 911 if they can't reach the person.
It escalates exactly once, and never after an acknowledgement or an "I'm
okay" (`server/test/app.test.mjs`).

## Alerts with the family page closed

A family member won't keep a web page open all night, so the relay also
sends **Web Push** notifications (`server/push.mjs`). These are the same
lock-screen notifications native apps use, delivered by the phone's own push
service (Google's, Apple's, Mozilla's, or Microsoft's). They are free and need
no account with any of them. That is why we chose them over SMS: US carriers
now require paid business registration before an app can text people.

Three standards, all written with Node's built-in crypto and no libraries:

- **RFC 8291 encryption.** The push service carries only ciphertext. The relay derives a one-time key from the phone's public key, so only that phone can read "Possible fall: Grandma's room." The test checks our key derivation against the worked example in the RFC, byte for byte, and decrypts what we send using an independent implementation of the receiving side.
- **RFC 8292 (VAPID) signing.** Each request carries a short-lived ES256 token signed with the relay's key, so the push service knows every message came from the server the phone subscribed to. The key is created on first run and kept in `server/data/vapid.json` (not in git).
- **An allowlist of push services.** A subscription is just a URL the relay will POST to. Without a check, anyone with the household code could make the relay send requests to any address, including inside the home network. The relay delivers only to the four known push services, over https, on the default port.

Falls and unanswered alerts are sent as urgent and stay on screen until
tapped. "They're okay" replaces the fall notification instead of adding to
it. If a push service says a phone has unsubscribed (HTTP 404 or 410), the
relay forgets it. On iPhone this works only after "Add to Home Screen";
the family page says so.

## Morning summaries

Each room on the family page has a **Last night** card: a short note on how
the night went, the numbers behind it, and a CSV download of every reading.

The relay keeps the last 48 hours of heartbeats (presence and breathing rate,
every 30 seconds) in `server/data/vitals.jsonl` and computes the night itself
(`server/night.mjs`): hours watched and resting, typical breathing rate,
breathing pauses, fall alerts, and gaps where the sensor went quiet. Those
numbers are the whole story; the note only puts them into words.

There are two writers:

- **The basic summary** (`basicSummary` in `server/summary.mjs`), from a template, in English. Always available.
- **Claude**, Anthropic's large language model (`claude-opus-5-5`, through Anthropic's official SDK), which writes two or three sentences in English, Hindi, or Kannada. It is **off by default** twice over: the relay must be started with `SENTINEL_AI_SUMMARIES=1`, and the family must tick the box. What goes to the model is the dozen numbers above and the room's name. No audio, no raw readings. The instructions forbid inventing facts, diagnosing, or giving medical advice, and tell it to lead with anything that needs attention and to label a replay as practice. A note is reused for 10 minutes rather than regenerated on every refresh. If the model declines, errors, or isn't set up, the family gets the basic summary.

Replayed recordings are marked at every step (heartbeat, event, CSV row), so
a demo can never be mistaken for a real night. After a relay restart, the
sensors that reported in the last 48 hours come back as offline with their
history, so a phone that died overnight still has a "last night."

## Relay status

`/dashboard` shows whether the backend is doing its job: uptime, sensors
online, family phones connected, the share of push notifications delivered,
how long fall alerts take from the phone to the relay (median and 95th
percentile), and heartbeats and events per hour over the last day. It reads
`/api/health`, which needs no household code, so it reports **totals only**: a
test (`server/test/health.test.mjs`) plants household codes, room names,
sensor IDs, and a breathing rate, and fails if any of them appear. Alert
timing uses the phone's clock, so a phone set to the wrong time skews it; it
is clamped at zero, and replayed alerts don't count.

## Visual design

The interface follows the *style* of a typical student app, modeled on the
2025 TX-4 winner: rounded type (Fredoka), outlined cards, pill buttons, a
centered splash screen with "+" and dot doodles, and a flat clip-art logo.
The colors are Sentinel's own: cream background, teal (`#14948a`) for the
brand, and a sunny-yellow accent (`#f2b705`) for the doodles and the logo's
heart badge. The exceptions are deliberate: the fall countdown is full-screen
red, because it may be read by someone who is hurt, and "Dim screen" goes
fully black, because the phone sits in a bedroom at night.

## What the tests caught

Each of these was a real bug, found because a test compared the code against
known ground truth instead of eyeballing a plot.

1. **Direct-path sidelobes buried nearby echoes.** A plain matched filter has −13 dB sinc sidelobes, and the direct path is 20–40 dB louder than any echo. Fix: whiten by the chirp spectrum and apply a Hann weight across the band. Sidelobes are now −42 dB at 30 cm and −52 dB at 36 cm.
2. **An empty room read as a breathing person.** The circle fit accepted a blob of noise as an arc. The angle around a noise blob is a random walk, and that scored as confident 6 /min breathing. Fix: the points must lie on a ring, and a circle must fit better than a line. Separately, a *presence SNR* (chosen range vs. the median range) puts empty rooms at ~2 dB and occupied ones at ~50 dB in simulation.
3. **Drift posed as breathing.** The rate confidence ignored energy below the band. Fix: normalize by everything from just above DC.
4. **Pauses were reported 4 s late.** A 4 s moving RMS needs most of its window to go quiet before it drops below 25%. Fix: back-date the onset by W·(1 − 0.25²), which was derived and then verified in the test.
5. **The motion detector fired in an empty room.** Summing max(P − F, 0) over all bins has a positive bias, because noise power is exponentially distributed. Fix: count only bins above the 8 dB threshold, where a noise bin fires about 0.2% of the time (constant-false-alarm-rate detection).
6. **Speeds read 0.3–0.4 m/s high.** "Highest bin over threshold" catches window leakage from a strong echo. Fix: the power-weighted median speed, accurate to about 0.07 m/s in tests.
7. **False motion every 42.7 ms.** Analysis windows that straddle the chirp's loop seam see slightly more energy near the tone. The background is *periodic with the chirp*, so a single floor averages the phases and the seam phases trigger. Fix: one noise floor per hop phase (4 phases).
8. **Breathing pauses were silently discarded.** The pause detector only counted a pause while the rate was confident, but a pause is what destroys rate confidence. Fix: validity means "present and not moving," and motion during a pause *ends* it instead of discarding it.
9. **A security test that couldn't fail.** The path-traversal test passed because the test server served no files at all. It now serves a real directory with a secret next to it.
10. **A dog looked like a fall.** See the stress test above.
11. **A threshold that looked better than it was.** Trained on 50 falls per class, the model's "95% sensitivity" threshold caught only 88% of fresh simulated falls. The threshold is the 5th-percentile fall probability, and with 50 falls that is decided by two or three takes. Doubling the training set brought fresh-data sensitivity to 92%, and the stress report now prints confidence intervals so nobody reads 92% of 60 as exact.

## Python and TypeScript stay in lockstep

The algorithms live twice: Python for research and training, TypeScript for
the phone. `python/scripts/export_fixtures.py` writes golden outputs from
simulated audio, and `web/test/parity.test.ts` requires the TypeScript to
match them to about 1e-9 at every stage: transmit frame, range profile, band
energies, circle fit, displacement, rate, pause events, Doppler recurrence,
event spans, features, and model probabilities. If you change an algorithm,
change both, regenerate the fixtures, and the tests tell you whether they
still agree.

## Limitations

Say these out loud in the submission. Judges trust a team that knows where
its system breaks.

- **No real-world validation yet.** Every number above is from a simulator until the team records real data.
- **Young people falling onto a mat are not older adults falling.** Real falls by older adults are often slower, sideways, or partial. Fall-detection research has the same problem.
- **Doppler sees only radial motion.** A fall straight across the phone's line of sight shows little speed. Mounting the phone high and angled down helps; a second sensor would help more.
- **One room, one person.** Two people moving at once can confuse it. Pets are handled in simulation (3% false alerts) but not yet tested with a real pet.
- **Slow and partial falls are caught less often** (65% and 60% in the stress test). Real recordings of them are the first thing to collect.
- **Pets can hear 18–21 kHz.** Dogs and cats hear far higher than people. Watch how a pet reacts before using Sentinel in its room.
- **A web page can be suspended.** It must stay open and in the foreground with the screen on (dimmed is fine). A native app would use background audio. The heartbeat and offline alert exist because this *will* fail sometimes, and silent failure is the worst kind.
- **The household code is a shared secret, not authentication.** A deployed product needs real accounts, TLS with a real certificate, and encrypted storage.
- **Not a medical device.** It can miss a fall. It does not diagnose anything.

## What a 2.0 would do

A native app with background audio, so the phone can lock. Two sensors per
room to cover tangential falls. A model trained on data from older adults,
collected with a care facility under proper consent. SMS for family members
without smartphones. A real security model.
