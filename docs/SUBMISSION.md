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

## Video script (about 2:55)

Framed like the 2025 national highlight winner: **who it helps, what it
does, then how it's built.** CAC allows 1 to 3 minutes; this runs about 2:55,
so time it and trim the demo pauses if you go over.

**Rule for the whole video:** every claim on screen has to be true. If a
number came from the simulator, say "in simulation." If it came from your
recordings, say "in our tests." If a shot is a replay, say so. Lines in
**[brackets]** are yours: say them only as written once they're true, and
have the evidence ready (the recordings, the families' testimonials).

| Time | Picture | Words |
|---|---|---|
| 0:00 | Black screen, then a phone on a dresser in a dark bedroom. | *"[Both of us] were born in Bangalore. Our grandparents still live there, halfway around the world. If one of them fell at night, we might not know until morning."* |
| 0:12 | `docs/video/cards.html?card=title&names=…&school=…` | *"We're [names], from [school], and this is Sentinel."* |
| 0:17 | Close on the phone. | **One sentence:** *"Sentinel turns a spare phone into a fall and breathing sensor that uses sound too high for people to hear, so there's nothing to wear and no camera in the room."* |
| 0:27 | An older adult (with permission) in a chair; then a family on a video call. | **Audience:** *"It's for older adults who live alone, and the families who worry about them, whether they're across town in North Texas or across the world, like ours."* |
| 0:38 | Screen-record `docs/video/diagram.html` (press 1), then figure `01-sonar-range-profile.png`. | *"The phone works like sonar. It plays a chirp above 18 kilohertz and listens for the echoes, precisely enough to see a chest move a few millimeters with each breath."* |
| 0:52 | **Real demo:** someone lies down and the breathing trace appears. They hold their breath and the line goes flat. | *"That's a real breathing signal from across the room. When they hold their breath, the line goes flat, and Sentinel notices."* |
| 1:05 | **Real demo, one continuous take:** a fall onto a crash mat; "Did you fall?" counts down; a family phone lights up on its lock screen. Then the family page's Last night card, switched to Kannada. | *"When it thinks someone fell, it asks first. If nobody answers in twenty seconds, the family's phones get an alert, even with the app closed. And every morning the family gets a short note about the night, in English, Hindi, or Kannada."* |
| 1:28 | Figures `03-doppler-fall.png`, then `04-neural-network.png`. | **Tools:** *"A second tone measures speed through the Doppler effect. We trained a convolutional neural network on that signal in PyTorch, and it runs right on the phone in TypeScript, with a logistic regression model as backup."* |
| 1:45 | Figure `05-training-curves.png`, then the tools card (`cards.html?card=tools`), then the terminal running `make test`. | *"The signal processing is Python with NumPy and SciPy. Alerts go through a Node.js server with encrypted push notifications, and Claude, a large language model, writes the morning notes from a few of the night's numbers, never audio. A hundred and forty-nine automated tests check it all against known answers."* |
| 2:05 | Figures `08-stress-test.png`, then `09-dog-false-alarms.png`. | **Honest numbers:** *"In simulation, the neural network caught every slow fall, where our first model caught sixty-five percent. When a dog running past set off false alarms, we fixed that too: from twenty-seven percent to zero. [In our own recorded tests, Sentinel caught X of Y falls.]"* |
| 2:25 | Clips from the families who tried it (with permission). | *"We tested Sentinel with [5] families in Bangalore and [about 15] in Frisco. [One short testimonial.] Next, we're reaching out to nursing homes."* |

**Before you film the 2:05 line:** if you haven't recorded real falls yet,
cut the bracketed sentence and keep "In simulation." Never say a real-world
accuracy you can't show.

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
Every morning, the family can read a short note about the night in English,
Hindi, or Kannada. There is nothing to wear and no camera, and no audio or
images ever leave the room.

### 3. What inspired you to create this app?
[Both of us were born in Bangalore, and our grandparents still live there,
halfway around the world. If one of them fell at night, we might not know
until morning. That worry is where Sentinel started.]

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
