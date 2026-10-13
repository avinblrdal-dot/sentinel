# Recording training data safely

The fall model is only as honest as its data. Every rule here exists either
to keep someone from getting hurt or to keep the evaluation from lying.

## Safety (non-negotiable)

- **Falls happen only onto a gym crash mat** at least 20 cm thick. Never onto a bed, a couch, or a floor.
- **An adult supervises every fall session.** A teammate spots each fall.
- **Only people who want to fall do the falls.** Anyone can stop at any time.
- Remove glasses, phones, and anything in your pockets. Fall the way a stunt performer does: tuck your chin, and land on your side and forearms. Never catch yourself with locked arms.
- No falls if you have a recent injury, a concussion history, or a medical reason not to.
- Anyone under 18 who records needs a parent's permission.

## Privacy

- Takes are labeled with **person codes** (P1, P2, …), never names.
- A take is raw microphone audio. It includes room sound, so **do not talk** during takes. Delete any take that has speech in it.
- Do not record anyone who has not agreed to be recorded.

## Setup

- Phone on a shelf or dresser **1.2–1.8 m high**, angled slightly down toward the mat. Note the placement code (`shelfA`, `dresserB`, …).
- Volume at maximum. Plugged in. Run **Check phone** before every session.
- Clear the room of anything that moves on its own: fans, pets, curtains near a vent.

## A take

1. Choose the label and press **Record take**. The take lasts 9 seconds.
2. Stand or sit **still** until the **high chime** (2.5 s in).
3. Do the movement once.
4. Stay **still** until the **low chime**. For falls, stay down.

## What to record

| Class | What it is | Variations to cover |
|---|---|---|
| `fall` | Fall onto the mat from standing | Forward, backward, sideways; toward, away from, and across the phone; fast and slow; knees buckling first; **partial falls** that stop on the knees or against the bed (the stress test's weakest case) |
| `sit` | Sit down into a chair | Different chairs, fast and slow |
| `stand` | Stand up from a chair | Same chairs |
| `lie` | Lie down on a bed or the mat | Slowly, as at bedtime |
| `walk` | Walk past or toward the phone | Different distances and speeds |
| `other` | Things that might look like a fall | Waving arms, dropping a pillow, bending to pick something up, sitting down hard; **a pet running through** while the person sits still (one session only, with the pet; see below) |

`other` matters more than it looks. It's where false alarms come from. Pets are
the exception to "clear the room": if anyone on the team has a dog or cat, do
one `other` session where it runs past while the person stays seated. In
simulation, a dog set off a fall alert in 27% of takes until pets were part of
the training data (`reports/stress.md`).

**Targets:** at least 3 people × 2 placements × 6 classes × 12 takes. More
falls and more `other` are always better.

## After each session

1. **Export all (.zip)** on the phone. Unzip into `data/real/`.
2. Check counts: `ls data/real/*_fall_*.wav | wc -l`
3. Spot-check a few takes with `python scripts/analyze.py`.
4. Train: `python scripts/train.py --data ../data/real --group-by person`

## Reporting results honestly

- Report **leave-one-person-out** numbers. Never report accuracy on takes the model trained on.
- Takes with **no detected event** count as **missed** falls. `train.py` lists them.
- Report **specificity** alongside sensitivity: a model that calls everything a fall catches 100% of falls.
- Real falls by older adults are slower and different from young people falling onto a mat. **Say this in your submission.** It's the main limitation of this kind of data, and research groups face it too.
