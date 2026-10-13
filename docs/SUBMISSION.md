# Submission materials

Complete answers for the CAC form, written in the team's voice. Before you
submit, read every sentence out loud and change anything that isn't true for
your team or doesn't sound like you. The only blanks left are your names and
the numbers from your own tests, which don't exist until you run them.

## Requirements checklist (from the 2026 rules)

- [ ] Video is **1–3 minutes**, on **YouTube or Vimeo**, set to **Public**
- [ ] Video says each participant's **name**
- [ ] Video says the **app's name**
- [ ] Video states the **purpose in one clear sentence**
- [ ] Video says the **target audience**
- [ ] Video names the **tools and languages** used
- [ ] Video **shows the app working**
- [ ] All six written questions answered
- [ ] Open-source libraries **documented** (see README, "Third-party code")
- [ ] Source code public and runnable, because judges can ask to see it

## Video script (about 2:40)

**Rule for the whole video:** every claim on screen has to be true. If a
number came from the simulator, say "in simulation." If it came from your
recordings, say "in our tests with N people." If a shot is a replay, say so.

| Time | Picture | Words |
|---|---|---|
| 0:00 | Black screen. A phone on a dresser in a dark bedroom. | *"Falls are the leading cause of injury death for Americans over 65. The usual fix is a pendant with a button. The problem is that people don't wear them, and you can't press a button if you're unconscious."* |
| 0:15 | `docs/video/cards.html?card=title&names=…&school=…` | *"We're [your names], from [your school]. This is Sentinel."* |
| 0:20 | Close on the phone. | **One sentence:** *"Sentinel turns a spare phone into a fall and breathing sensor that uses sound too high for people to hear, so there's nothing to wear and no camera in the room."* |
| 0:30 | An older adult (with permission), or a teammate, in a chair. | **Audience:** *"It's for older adults who live alone, and the families who worry about them. Especially in rural parts of our district, where help can be far away."* |
| 0:40 | Screen-record `docs/video/diagram.html` (press 1 for breathing). | *"The phone plays two signals above 18 kilohertz. One measures how far away things are, accurately enough to see a chest move a few millimeters. The other measures how fast things move, which catches falls."* |
| 1:00 | **Real demo:** someone lies down, and the breathing trace appears. They hold their breath, and the line goes flat and red. | *"That's a real breathing signal from across the room, with nothing touching them. When they hold their breath…"* |
| 1:20 | **Real demo:** a fall onto a crash mat. "Did you fall?" fills the screen with the countdown. | *"When it thinks someone fell, it asks first, so a person who's fine can cancel it…"* |
| 1:35 | The countdown runs out, and the family phone across the room lights up red. Someone taps "I'm handling it." | *"…and if nobody answers, the family gets an alert."* |
| 2:05 | `reports/classifier.md` on screen. | **Honest numbers:** *"In our tests with [N] people and [N] recorded falls, Sentinel caught [X]% of falls and correctly ignored [Y]% of everything else. Our falls were onto a mat by teenagers, and real falls are different. That's the next thing we'd test."* |
| 2:25 | The phone back on the dresser, the room dark, then `cards.html?card=end`. | *"No camera. Nothing to wear. And nothing it hears ever leaves the room."* |

**Captions** for every line are in `docs/video/captions.srt`. YouTube accepts
the file as-is.

**Shots to get right:** film the fall and the family phone in **one
continuous take**, so nobody can think it's staged. Show the room lights on
first, so judges can see the phone isn't touching anyone.

## The six questions

### 1. What is the title of your app?
Sentinel

### 2. Explain the app's purpose.
Sentinel turns a spare smartphone into a camera-free fall and breathing
monitor for older adults who live alone. The phone plays sound too high for
people to hear and listens to the echoes. From those echoes it tracks
breathing from across the room, notices when breathing pauses, and detects
falls. When it thinks someone fell, it asks "Did you fall?" and gives them 20
seconds to tap "I'm okay." If they don't, it alerts their family's phones, and
if nobody in the family responds within five minutes, it alerts them again.
There is nothing to wear and no camera, and no audio or images ever leave the
room.

### 3. What inspired you to create this app?
Falls are the leading cause of injury death for Americans over 65, and the
standard solution is a pendant with a help button. When we looked into it, we
found the problem with pendants is that people don't wear them. They take
them off to shower, which is where a lot of falls happen, they forget them,
or they can't press the button because they're hurt or unconscious. The
other option, a camera in the bedroom, is something almost nobody wants.

Our district made it feel urgent. Texas's 4th District runs from Frisco out to
rural counties like Fannin, Lamar, and Red River, where many older people
live alone and family can be an hour away. We wanted something that costs
nothing, needs no new hardware, and doesn't depend on someone remembering to
wear it. Then we learned that a phone's speaker and microphone can work like
sonar, and every family has an old phone in a drawer. That's Sentinel.

### 4. What technical/coding difficulty did you face, and how did you address it?
Our hardest problem was that the motion detector kept reporting movement in
an empty room. We couldn't see why by looking at plots, so we wrote tests
that run the detector on simulated rooms where we know the right answer. The
false detections came exactly every 42.7 milliseconds, which is exactly how
long our ultrasonic chirp takes to repeat. That told us the cause: the chirp
loops, and every time an analysis window straddled the loop point it picked
up a little extra energy near our 21 kHz tone. The background noise wasn't
constant. It repeated with the chirp, so our single average noise floor was
always wrong for some windows. We fixed it by keeping four separate noise
floors, one for each position a window can have relative to the chirp, and the
false detections disappeared.

That taught us to test against known answers. The same approach caught a
worse bug: an empty room was being reported as a person breathing, because
our circle-fitting step accepted random noise as a breathing pattern. We
added two checks (the points have to form a ring, and a circle has to fit them
better than a straight line) plus a separate "is anyone there" measurement.
Now an empty room reads about 2 dB and a person about 50 dB in our
simulations. We have 122 automated tests, including tests that check our
phone app's math matches our Python version to nine decimal places.

### 5. What did you learn while participating in the CAC? What was your biggest takeaway?
Our biggest takeaway is that "it works" means much more than the algorithm
working. A fall detector is useless if the phone gets unplugged at 2 a.m. and
nobody knows, so we added a heartbeat and an alert for when a sensor goes
quiet. It's useless if an alert is sent while the Wi-Fi is down, so alerts
are saved and retried until they're delivered. And it's useless if nobody in
the family sees the alert, so it goes to their lock screen even with the app
closed, and escalates if nobody answers.

We also learned to be honest about numbers. It's easy to report how well a
model does on the data it trained on. We tested ours by holding out one
person at a time, which is a lot less flattering and a lot more true. We
built a breathing accuracy test where you breathe along with a pacer at a
known rate, so we could measure our error instead of guessing it. And we
stress-tested the model on cases it never trained on. That's how we found a
dog running past set off a fall alert 27% of the time. We fixed it by
checking whether the room actually changed: after a fall the person is
somewhere new, but after a dog runs through, the room looks the same as
before. That brought it down to 3%.

### 6. What would you change about your app if you were to create a 2.0 version?
We would build a native app, so the phone can keep sensing with its screen
locked; a web page has to stay open. We'd use two sensors per room, because
one phone mostly sees motion toward or away from it and can miss a fall
straight across its view. We'd train the fall model on data from older
adults, collected with a care facility and proper consent, since our falls
were teenagers dropping onto a gym mat and real falls are different. Slow
and partial falls are our weakest case in testing, and that's where we'd
collect data first. We'd add text messages for relatives without
smartphones, and replace the shared household code with real accounts.
