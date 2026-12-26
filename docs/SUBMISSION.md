# Submission materials

Complete answers for the CAC form, written in your voice as a solo entrant.
Before you submit, read every sentence out loud and change anything that isn't
true or doesn't sound like you. The only blanks left are your name and the
numbers from your own tests, which don't exist until you run them.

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

## Video script (about 2:55, one person)

Built like Relink, the 2025 winner in CA-16: **a true story and a statistic
as the hook, three key technologies with the real code and real numbers, the
people it's been tested with, and a one-line message that calls back to the
opening.** CAC allows 1 to 3 minutes. With the end card this runs about 2:55,
so time a full read-through first. If you're over, cut in this order: row 06,
"tested to match the Python version" in row 11, then the dog sentence in row 12.

**It's just you.** Rows marked **on camera** are you talking to the lens.
Everything else is your voice over a demo, a figure, or a code card, so you're
on screen at the start, whenever a new idea begins, and at the end.

**Every graphic is already made.** Run this once with your details, and
`docs/video/stills/` fills with 1920×1080 images (title, the CDC statistic,
the three technologies, end, the demo backgrounds, the reenactment label, the
code cards, and `people.png` once there are photos in `footage/people/`). The figures are in `docs/video/figures/`.

```bash
make stills NAME="Your Name" SCHOOL="Your High School" REPO=github.com/you/sentinel
```

**The code cards are your real code.** `make stills` copies each excerpt
straight out of the source file (the line numbers are the real ones), so if
the code changes, run it again. Each card comes in two versions: `code-cnn-0.png`
shows every line, `code-cnn.png` dims all but the lines you're talking about.
Dissolve from the first to the second. 

**Rule for the whole video:** every claim on screen has to be true. If a
number came from the simulator, say "in simulation." If it came from your
recordings, say "in my tests." If a shot is a replay, say so. Lines in
**[brackets]** are yours: say them only as written once they're true, and
have the evidence ready (the recordings, the families' testimonials).

| # | Time | Shot | Words |
|---|---|---|---|
| 01 | 0:00 | `dresser.mov`: black for one beat, then the dark bedroom. Voice-over. | **Hook:** *"One night, my grandpa fell in his room."* |
| 02 | 0:04 | **On camera**, close-up. | *"He was staying with us for a few weeks. My whole family was home, and none of us knew until the morning."* |
| 03 | 0:13 | `stat-cdc.png`. Voice-over. | **Problem:** *"Every year, one in four Americans over sixty-five falls, according to the CDC."* |
| 04 | 0:19 | **On camera**, then `title.png` for two seconds. | **Name:** *"I'm [Your Name], from [school], and that night is why I started Sentinel."* |
| 05 | 0:24 | **On camera** (hold up a spare phone if you have one). | **Purpose + audience:** *"Sentinel turns a spare phone into a fall and breathing sensor for older adults living alone, using sound too high to hear. No camera, nothing to wear, no button to press."* |
| 06 | 0:37 | `three.png`. Voice-over. | *"Three technologies make it work."* |
| 07 | 0:40 | `diagram.png`, then figure `01-sonar-range-profile.png`. Voice-over. | **Tech 1:** *"First, sonar. Like a bat, the phone plays a chirp from 18 to 20 kilohertz, over twenty times a second, and times every echo out to three meters."* |
| 08 | 0:51 | **On camera** for the first sentence, then `code-chirp-0.png` dissolving to `code-chirp.png`. | **Tools:** *"Here's the code, in Python with NumPy and SciPy. Each sound wave is about two centimeters long, so tracking the echo's phase reveals a chest rising just millimeters."* |
| 09 | 1:02 | **Demo 1:** `footage/demo1.mov`, the phone filming Sentinel running on the Mac beside the bed (from 2:22, "Resting" with the breathing wave), full frame. Voice-over. The take shows no breath hold, so the sentence about flagging one is cut from the edit. | *"That's me, across the room. The wave is my breathing."* |
| 10 | 1:15 | `code-cnn-0.png` dissolving to `code-cnn.png`. Voice-over. | **Tech 2:** *"Second, a neural network. A steady 21 kilohertz tone shifts pitch when anything moves: the Doppler effect. A one-dimensional convolutional network with over ten thousand weights, trained in PyTorch on 579 simulated recordings, reads that shift to spot a fall."* |
| 11 | 1:31 | `code-phone-0.png` dissolving to `code-phone.png`. Voice-over. | *"The same network, rewritten in TypeScript, runs right on the phone, tested to match the Python version, so the audio never leaves the room."* |
| 12 | 1:40 | Figures `08-stress-test.png`, then `09-dog-false-alarms.png`. Voice-over. | **Honest numbers:** *"In simulation, it caught every slow fall, where a simpler model caught sixty-five percent, and false alarms from a dog running past dropped from twenty-seven percent to zero. [In my own recorded tests, Sentinel caught X of Y falls.]"* |
| 13 | 1:51 | **Demo 2, the reenactment:** the Mac recording with `label-reenactment.png` in the corner the whole time, the phone's countdown on `demo-fall.png` (speed the wait up 4× and put "4×" on screen), then the alert. Voice-over. | **Tech 3:** *"Third, the alerts. Here's that night again, this time with Sentinel. It asks first, with a twenty-second countdown. Nobody taps, so a Node.js server sends an encrypted push alert to the family's phones, even with the app closed."* |
| 14 | 2:08 | **On camera**, then the phone's "Did you fall?" screen from Demo 2 on `demo-design.png`. | **Design:** *"I kept the design simple on purpose: if my grandpa can't understand it at two in the morning, it doesn't work. One question, giant letters, and tap anywhere for "I'm okay.""* |
| 15 | 2:21 | **On camera**, then `people.png` (the families who tested it, with permission) or one family's clip under 4 seconds. | **Impact:** *"I tested Sentinel with [5] families in Bangalore and [about 15] here in Frisco. [One short testimonial.] Next, I'm reaching out to nursing homes across North Texas."* |
| 16 | 2:32 | **`dresser.mov` again**, same framing, then the alert from Demo 2. Voice-over. | *"When my grandpa fell, we found out in the morning. With Sentinel, we'd have known in under a minute."* |
| 17 | 2:40 | **On camera**, then `end.png` for three seconds. | **Message:** *"Fourteen million older Americans fall every year. No family should have to find out in the morning. Sentinel: just a spare phone, keeping watch over the people we love."* |

**The statistics** (rows 03 and 17) are from the CDC: more than 14 million
adults 65 and older, about 1 in 4, report a fall each year, and falls are the
leading cause of injury in that age group
(https://www.cdc.gov/falls/data-research/index.html).

**The story is only what happened.** Your grandpa fell in his room one night
while staying with your family, and nobody knew until morning. Don't add
details on camera (how long he was on the floor, whether he was hurt) unless
they're true. Row 13 recreates that night, so it carries a "Reenactment" label
the whole time it's on screen.

**Before you film row 12:** if you haven't recorded real falls yet,
cut the bracketed sentence and keep "In simulation." Never say a real-world
accuracy you can't show.

**Captions** for every line are in `docs/video/captions.srt`. YouTube accepts
the file as-is. Fill in your name and school.

## Filming it alone

You need your phone (the sensor), your Mac (the family's device and your
recorder), a stack of books, and a mattress or couch cushions on the floor.

1. **Say every line to the camera** (all 17 rows, about 20 minutes), even the
   voice-over ones: in the edit, the demo or code card covers your face while
   your voice keeps going, so there's nothing to record separately and the
   sound always matches. Prop the phone on books at eye level, landscape, an
   arm and a half away, framed chest-up. Face a window, in a quiet room with
   fans off. Paste `docs/video/teleprompter.txt` into a teleprompter app that
   records with the front camera, so the words scroll right under the lens,
   and stop and start the recording at each CLIP marker. Do two or three takes of each row, pausing a
   second before and after, in your own words but with every claim and number
   unchanged. Keep the best take of each row and name it by the row's number:
   `01.mov`, `02.mov`, … `17.mov` (the teleprompter shows each name). Sentinel stays off for these.
2. **The dresser shot** (1 minute). Any phone on a dresser in a dark bedroom,
   lights off, filmed for 15 seconds with no talking. Use the Mac's camera
   (Photo Booth, Video) if your phone is the one on the dresser. Save it as
   `dresser.mov`; it opens the video (row 01) and comes back near the end (row 16).
3. **Start Sentinel for the demos.** In Terminal: `make tunnel`. It prints an
   `https://….trycloudflare.com` address.
   - Phone: open that address, set the room and a household code, tap
     **Start watching**, then run **Check phone**.
   - Mac, in Chrome: open the address plus `/family`, enter the same code,
     tap **Turn on phone alerts**, then close the tab. Allow Chrome
     notifications (System Settings → Notifications → Google Chrome) and turn
     Focus off.
4. **Demo 1, breathing** (2 minutes). Phone on the nightstand; start its
   screen recording with the mic off. Lie in bed facing it, about a meter
   away. Breathe normally for 15 seconds, hold your breath for 15, then
   breathe again. Stop the recording.
5. **Demo 2, the fall: the reenactment of that night** (one continuous take). Put the Mac on a chair facing
   the mattress, with the sensor phone on a dresser in view. On the Mac:
   QuickTime → File → New Movie Recording, then View → Float on Top, and drag
   it to a corner. Press Cmd-Shift-5 and record the entire screen. Start the
   phone's screen recording too. Walk in, kneel, and drop onto the mattress
   (don't fall for real), then lie still. The phone asks "Did you fall?" and
   counts down 20 seconds, then the alert pops up on the Mac. Stop both
   recordings. If it won't trigger after a few tries, run `make scenario` in a
   second Terminal tab, open the address plus `/?replay=/samples/scenario.wav`,
   and leave its "This recording is simulated" notice on screen.
**The ending answers the opening.** The same `dresser.mov` shot opens and
closes the video, so the last shot visibly pays off the first. "Under a
minute" is the 20-second countdown plus push delivery; check that your Demo 2
take really is under a minute before you say it.

**Finished cut (Oct 26).** `footage/Sentinel-CAC-2026.mp4`, 2:59.2, 1080p30.
The neural-network section is Ishaan Thakur's recording (`footage/IMG_9412`
to `IMG_9424`), introduced with his name box, with the same figures and
animations timed to his words. He also voices the "How the app works" tour
(`IMG_9434`); to fit it, Avin's aside about Bangalore was cut from the globe
section (the globe pin still says where he was born and that his grandparents
live there). Ishaan's name is on the title and end cards.
It was rendered from the recorded take without Resolve: the night of the fall
told with stock footage, the CDC statistic over fall photos, the three
technologies as diagrams, seven of the nine figures from `docs/video/figures/`
shown as numbered, captioned figures where the narration states each result
(the ROC curve is left out because the script never talks about it, and the
network diagram is animated instead), the code as it looks in VS Code and the
terminal, the codebase, the second fall from
`IMG_7956` (red screen, then getting up), the countdown from the screen
recording, the alert flow, an app tour, the globe, and the end card.
Captions are burned into the video. `docs/video/captions.srt` is timed to the
same cut, but YouTube captions are not needed on top of the burned-in ones.

The night-of-the-fall clips are free stock footage from Pexels (videos 8860233,
8526604 and 8860229); they are not grandpa. Pexels does not require credit. The fall photos are stock images found
online; swap them for licensed or your own photos if you can (the watermarked
Adobe Stock image is already left out). The render scripts are in
`footage/render-src/`.

**Editing.** DaVinci Resolve. Put everything in a `footage/` folder in this
project: the row clips (`01.mov` … `17.mov`), `dresser.mov`, the recordings
`demo1-phone.mp4`, `demo2-mac.mov`, and `demo2-phone.mp4`, and photos of the
families who tested Sentinel in `footage/people/` (only with their permission). The row clips go down in order on the bottom track, and the demos,
figures, and code cards go above them over the voice-over parts. That
assembly can be done for you in Resolve; then you trim and export.

## The six questions

### 1. What is the title of your app?
Sentinel

### 2. Explain the app's purpose.
Sentinel turns a spare smartphone into a camera-free fall and breathing
monitor for older adults who live alone. The phone plays sound too high for
people to hear and listens to the echoes. From those echoes it tracks
breathing from across the room, notices when breathing pauses, and detects
falls. When it thinks someone fell, it asks "Did you fall?" and gives them 20
seconds to tap "I'm okay." The screen is simple on purpose: one question in
giant letters, the whole screen is the "I'm okay" button, and there's a
larger-text mode. If they don't, it alerts their family's phones, and
if nobody in the family responds within five minutes, it alerts them again.
Every morning, the family can read a short note about the night in English,
Hindi, or Kannada. There is nothing to wear and no camera, and no audio or
images ever leave the room.

### 3. What inspired you to create this app?
Sentinel started with my grandpa. He was staying with my family for a few
weeks, and one night he fell in his room. All of us were home, and none of us
knew until the morning. If that can happen with the whole family in the same
house, it can happen to anyone's grandparent, and mine live in Bangalore,
halfway around the world.

Falls are the leading cause of injury death for Americans over 65, and the
standard solution is a pendant with a help button. A BMJ study of people over
90 found that 80% of those who fell couldn't get up on their own at least once,
and that call alarms went unused in most of the falls that left someone on the
floor for a long time. When I looked into it, I found the problem with
pendants is that people don't wear them. They take them off to shower, which
is where a lot of falls happen, they forget them, or they can't press the
button because they're hurt or unconscious. The other option, a camera in the
bedroom, is something almost nobody wants.

My district made it feel urgent. Texas's 4th District runs from Frisco out to
rural counties like Fannin, Lamar, and Red River, where many older people
live alone and family can be an hour away. I wanted something that costs
nothing, needs no new hardware, and doesn't depend on someone remembering to
wear it. Then I learned that a phone's speaker and microphone can work like
sonar, and every family has an old phone in a drawer. That's Sentinel.

### 4. What technical/coding difficulty did you face, and how did you address it?
The hardest problem I faced was that the motion detector kept reporting
movement in an empty room. Plots didn't show why. Tests that run the detector
on simulated rooms, where the right answer is known, did: the false detections
came exactly every 42.7 milliseconds, which is exactly how long the ultrasonic
chirp takes to repeat. That pointed to the cause. The chirp loops, and every
time an analysis window straddled the loop point it picked up a little extra
energy near the 21 kHz tone. The background noise wasn't constant. It
repeated with the chirp, so a single average noise floor was always wrong for
some windows. The fix was to keep four separate noise floors, one for each
position a window can have relative to the chirp, and the false detections
disappeared.

That taught me to test against known answers. The same approach caught a
worse bug: an empty room was being reported as a person breathing, because
the circle-fitting step accepted random noise as a breathing pattern. The fix
added two checks (the points have to form a ring, and a circle has to fit them
better than a straight line) plus a separate "is anyone there" measurement.
Now an empty room reads about 2 dB and a person about 50 dB in simulation.
Sentinel has 149 automated tests, including tests that check the phone app's
math matches the Python version to nine decimal places.

### 5. What did you learn while participating in the CAC? What was your biggest takeaway?
My biggest takeaway is that "it works" means much more than the algorithm
working. A fall detector is useless if the phone gets unplugged at 2 a.m. and
nobody knows, so Sentinel sends a heartbeat and raises an alert when a sensor
goes quiet. It's useless if an alert is sent while the Wi-Fi is down, so
alerts are saved and retried until they're delivered. And it's useless if
nobody in the family sees the alert, so it goes to their lock screen even with
the app closed, and escalates if nobody answers.

I also learned to be honest about numbers. It's easy to report how well a
model does on the data it trained on. Sentinel's models are tested by holding
out one person at a time, which is a lot less flattering and a lot more true.
A breathing accuracy test has you breathe along with a pacer at a known rate,
so the error is measured instead of guessed. And a stress test runs the model
on cases it never trained on. That's how a dog running past turned out to set
off a fall alert 27% of the time. Checking whether the room actually changed
fixed most of it: after a fall the person is somewhere new, but after a dog
runs through, the room looks the same as before. That brought it down to 3%,
and the neural network brought it to zero in simulation.

### 6. What would you change about your app if you were to create a 2.0 version?
I would build a native app, so the phone can keep sensing with its screen
locked; a web page has to stay open. I'd use two sensors per room, because
one phone mostly sees motion toward or away from it and can miss a fall
straight across its view. I'd train the fall model on data from older
adults, collected with a care facility and proper consent, since my test
falls were a teenager dropping onto a mat and real falls are different. Slow
and partial falls are the weakest case in testing, and that's where I'd
collect data first. I'd add text messages for relatives without
smartphones, and replace the shared household code with real accounts.
