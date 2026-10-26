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

**You two carry the video.** **A** and **B** are the two of you; decide who's
who. Rows marked **on camera** are you talking straight to the lens. The demos
and figures cut in while you keep talking, so judges see your faces at the
start, whenever a new idea begins, and at the end. The lines are split so you
each talk for about the same time.

**Rule for the whole video:** every claim on screen has to be true. If a
number came from the simulator, say "in simulation." If it came from your
recordings, say "in our tests." If a shot is a replay, say so. Lines in
**[brackets]** are yours: say them only as written once they're true, and
have the evidence ready (the recordings, the families' testimonials).

| Time | Who | Picture | Words |
|---|---|---|---|
| 0:00 | **A, on camera** | A, chest-up, talking to the lens. | *"[Both of us] were born in Bangalore. Our grandparents still live there, halfway around the world."* |
| 0:06 | A, voice-over | Cut to a phone on a dresser in a dark bedroom. | *"If one of them fell at night, we might not know until morning."* |
| 0:12 | **Both, on camera** | The two of you side by side. | A: *"I'm [Name One]."* B: *"And I'm [Name Two]. We're from [school], and this is Sentinel."* |
| 0:17 | **B, on camera** | The title card (`cards.html?card=title&names=…&school=…`) for two seconds as B starts talking, then B holding up a spare phone. | **One sentence:** *"Sentinel turns a spare phone into a fall and breathing sensor that uses sound too high for people to hear, so there's nothing to wear and no camera in the room."* |
| 0:27 | **A, on camera**, then voice-over | A for the first few words, then an older adult (with permission) in a chair, then a family on a video call. | **Audience:** *"It's for older adults who live alone, and the families who worry about them, whether they're across town in North Texas or across the world, like ours."* |
| 0:38 | **B, on camera**, then voice-over | B with the phone for the first sentence, then screen-record `docs/video/diagram.html` (press 1), then figure `01-sonar-range-profile.png`. | *"The phone works like sonar. It plays a chirp above 18 kilohertz and listens for the echoes, precisely enough to see a chest move a few millimeters with each breath."* |
| 0:52 | B, voice-over; A in the shot | **Real demo:** A lies down across the room and the breathing trace appears. A holds their breath and the line goes flat. | *"That's a real breathing signal from across the room. When they hold their breath, the line goes flat, and Sentinel notices."* |
| 1:05 | A, voice-over; both in the shot | **Real demo, one continuous take:** A falls onto a crash mat; "Did you fall?" counts down; the family phone in B's hand lights up on its lock screen. | *"When it thinks someone fell, it asks first. If nobody answers in twenty seconds, the family's phones get an alert, even with the app closed."* |
| 1:17 | **B, on camera** | B holds the family phone up to the lens: the Last night card, switched to Kannada. | *"And every morning the family gets a short note about the night, in English, Hindi, or Kannada."* |
| 1:28 | **A, on camera**, then voice-over | A at the laptop for the first sentence, then figures `03-doppler-fall.png`, `04-neural-network.png`, and `05-training-curves.png`. | **Tools:** *"A second tone measures speed through the Doppler effect. We trained a convolutional neural network on that signal in PyTorch, and it runs right on the phone in TypeScript, with a logistic regression model as backup."* |
| 1:45 | **B, on camera**, then voice-over | B for the first sentence, then the tools card (`cards.html?card=tools`). | *"The signal processing is Python with NumPy and SciPy. Alerts go through a Node.js server with encrypted push notifications, and Claude, a large language model, writes the morning notes from a few of the night's numbers, never audio."* |
| 2:10 | **B, on camera**, then voice-over | B for the first words, then figure `08-stress-test.png` under the slow-fall sentence and `09-dog-false-alarms.png` under the dog sentence. | **Honest numbers:** *"In simulation, the neural network caught every slow fall, where our first model caught sixty-five percent. False alarms from a dog running past dropped from twenty-seven percent to zero. [In our own recorded tests, Sentinel caught X of Y falls.]"* |
| 2:25 | **A, on camera** | A, then clips from the families who tried it (with permission), then back to A for the last sentence. Keep the testimonial under 4 seconds. | *"We tested Sentinel with [5] families in Bangalore and [about 15] in Frisco. [One short testimonial.] Next, we're reaching out to nursing homes."* |
| 2:38 | A, then B, voice-over | **The 0:06 shot again**, same framing: the dark bedroom, the phone on the dresser. Then the lock-screen alert from the 1:05 take. | A: *"If one of our grandparents fell tonight, we wouldn't have to wait until morning."* B: *"With Sentinel, we'd know in under a minute."* |
| 2:47 | **Both, on camera** | Morning light: the family phone's Last night card from a real night ("Nothing needed attention.") for one silent beat, then the two of you side by side, then `cards.html?card=end&names=…&school=…&repo=…` for three seconds. | A: *"No camera in the room. Nothing to wear."* B: *"Just a spare phone, keeping watch over the people we love."* |

With the end card that comes to about 2:58. If your cut runs over 3:00,
shorten the demo pauses, not the ending.

**Before you film the 2:10 line:** if you haven't recorded real falls yet,
cut the bracketed sentence and keep "In simulation." Never say a real-world
accuracy you can't show.

**Captions** for every line are in `docs/video/captions.srt`. YouTube accepts
the file as-is.

**Shots to get right:** film the fall and the family phone in **one
continuous take**, so nobody can think it's staged. Show the room lights on
first, so judges can see the phone isn't touching anyone.

**Filming yourselves:**
- Prop a phone at eye level, landscape, about an arm and a half away, framed
  chest-up. Use the same spot and the same clothes for every on-camera row so
  they cut together. For the "both" rows, sit close enough that you both fit.
- Face a window. Never sit with it behind you.
- Sound matters more than picture. Pick a quiet room, turn off fans, and keep
  the phone close. Record the voice-over rows separately, in a closet or under
  a blanket, with the same phone.
- Turn Sentinel off for the talking-head shots. If you can hear its tone, so
  can the mic.
- Learn one row at a time and say it the way you'd actually say it. Keep every
  claim and number exactly as written. Look into the lens, not at the screen.
- Pause for a second before and after each line, and do two or three takes.
  In CapCut or iMovie, lay down the on-camera takes first, then put the demos
  and figures over the voice-over parts.

**The ending answers the opening.** Film 0:06 and 2:38 from the same spot,
same angle, lights off, so the last shot visibly pays off the first. "Under a
minute" is the 20-second countdown plus push delivery; check that your 1:05
take really is under a minute before you say it. The 2:47 morning shot needs
a real night: leave Sentinel running tonight and film the family page when you
wake up. If you can't, use the demo replay (its card says "Last 12 hours") and
say on screen that it's a replay.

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
simulations. We have 149 automated tests, including tests that check our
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
before. That brought it down to 3%, and the neural network we trained after
that brought it to zero in simulation.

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
