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

Framed like the 2025 winners: **who it helps, what it does, then how it's
built, with the real code on screen.** CAC allows 1 to 3 minutes; with the end
card this runs about 2:58, so time it and trim the demo pauses if you go over.

**It's just you.** Rows marked **on camera** are you talking to the lens.
Everything else is your voice over a demo, a figure, or a code card, so you're
on screen at the start, whenever a new idea begins, and at the end.

**Every graphic is already made.** Run this once with your details, and
`docs/video/stills/` fills with 1920×1080 images (title, tools, end, three
demo backgrounds, and the code cards). The figures are in `docs/video/figures/`.

```bash
make stills NAME="Your Name" SCHOOL="Your High School" REPO=github.com/you/sentinel
```

**The code cards are your real code.** `make stills` copies each excerpt
straight out of the source file (the line numbers are the real ones), so if
the code changes, run it again. Each card comes in two versions: `code-cnn-0.png`
shows every line, `code-cnn.png` dims all but the lines you're talking about.
Dissolve from the first to the second. Open one real file in Cursor for two
seconds somewhere in that stretch too, so judges see it's a real project.

**Rule for the whole video:** every claim on screen has to be true. If a
number came from the simulator, say "in simulation." If it came from your
recordings, say "in my tests." If a shot is a replay, say so. Lines in
**[brackets]** are yours: say them only as written once they're true, and
have the evidence ready (the recordings, the families' testimonials).

| Time | Shot | Words |
|---|---|---|
| 0:00 | **On camera.** | *"I was born in Bangalore. My grandparents still live there, halfway around the world."* |
| 0:06 | `dresser.mov`: a phone on a dresser in a dark bedroom. Voice-over. | *"If one of them fell at night, I might not know until morning."* |
| 0:12 | **On camera**, then `title.png` for two seconds. | *"I'm [Your Name], from [school], and this is Sentinel."* |
| 0:17 | **On camera** (hold up a spare phone if you have one). | **One sentence:** *"Sentinel turns a spare phone into a fall and breathing sensor that uses sound too high for people to hear, so there's nothing to wear and no camera in the room."* |
| 0:27 | **On camera**, then a photo of your grandparents (ask them first). | **Audience:** *"It's for older adults who live alone, and the families who worry about them, whether they're across town in North Texas or across the world, like mine."* |
| 0:38 | Screen recording of `docs/video/diagram.html` (press 1), then figure `01-sonar-range-profile.png`. Voice-over. | *"The phone works like sonar. It plays a chirp above 18 kilohertz and listens for the echoes, precisely enough to see a chest move a few millimeters with each breath."* |
| 0:51 | **Demo 1:** the phone's screen recording, placed in the dashed phone outline on `demo-breathing.png`. Voice-over. | *"That's me, lying in bed across the room. The wave is my breathing. When I hold my breath, the line goes flat, and Sentinel notices."* |
| 1:03 | **Demo 2:** the Mac recording (you drop onto the mattress, then the alert appears), with the phone's "Did you fall?" countdown on `demo-fall.png` in between. Speed the wait up 4× and put "4×" on screen. Voice-over. | *"When it thinks someone fell, it asks first. If nobody answers in twenty seconds, the family gets an alert, even with the app closed."* |
| 1:15 | **Demo 3:** the Mac recording of the family page: the Last night card. Voice-over. | With AI notes working: *"And every morning, the family gets a short note about the night, in English, Hindi, or Kannada."* Without: *"And every morning, the family gets a short note about the night."* |
| 1:25 | **On camera** for the first sentence, then `code-chirp-0.png` dissolving to `code-chirp.png`. | **Tools:** *"Here's the real code. The signal processing is Python, with NumPy and SciPy. This is the sound it plays: an 18-to-20 kilohertz chirp, plus a 21 kilohertz tone."* |
| 1:36 | `code-cnn-0.png` dissolving to `code-cnn.png`. Voice-over. | *"That tone's Doppler shift shows how fast someone is moving. A convolutional neural network, trained in PyTorch, reads it to tell falls from everything else."* |
| 1:46 | `code-phone-0.png` dissolving to `code-phone.png`. Voice-over. | *"The same network is rewritten in TypeScript, so it runs right on the phone."* |
| 1:52 | `code-claude.png`, then `tools.png`. Voice-over. | *"The server is Node.js. It sends encrypted push alerts and asks Claude, a large language model, to write the morning note from a few of the night's numbers, never audio."* |
| 2:14 | Figures `08-stress-test.png`, then `09-dog-false-alarms.png`. Voice-over. | **Honest numbers:** *"In simulation, the neural network caught every slow fall, where the first model caught sixty-five percent. False alarms from a dog running past dropped from twenty-seven percent to zero. [In my own recorded tests, Sentinel caught X of Y falls.]"* |
| 2:29 | **On camera.** Cut to a family's clip if you have one (with permission, under 4 seconds). | *"I tested Sentinel with [5] families in Bangalore and [about 15] in Frisco. [One short testimonial.] Next, I'm reaching out to nursing homes."* |
| 2:40 | **The 0:06 dresser shot again**, same framing, then the alert from Demo 2. Voice-over. | *"If my grandparents fell tonight, I wouldn't have to wait until morning. With Sentinel, I'd know in under a minute."* |
| 2:49 | **On camera**, then `end.png` for three seconds. | *"No camera in the room. Nothing to wear. Just a spare phone, keeping watch over the people we love."* |

**Before you film the 2:14 line:** if you haven't recorded real falls yet,
cut the bracketed sentence and keep "In simulation." Never say a real-world
accuracy you can't show.

**Before you film the 1:52 line:** it says Claude writes the morning note.
That's what the code does, but you've only seen it run with AI off. If you can,
start the relay with AI notes on (see the README) and check that a real note
appears. If you can't, keep the line (it describes the code on screen) and use
the "Without" version at 1:15.

**Captions** for every line are in `docs/video/captions.srt`. YouTube accepts
the file as-is. Fill in your name and school, and if you use the "Without"
line at 1:15, delete the languages from caption 9.

## Filming it alone

You need your phone (the sensor), your Mac (the family's device and your
recorder), a stack of books, and a mattress or couch cushions on the floor.

1. **Say every line to the camera** (all 18 rows, about 20 minutes), even the
   voice-over ones: in the edit, the demo or code card covers your face while
   your voice keeps going, so there's nothing to record separately and the
   sound always matches. Prop the phone on books at eye level, landscape, an
   arm and a half away, framed chest-up. Face a window, in a quiet room with
   fans off. Put the script in big text on the Mac right behind the phone so
   your eyes stay near the lens. Do two or three takes of each row, pausing a
   second before and after, in your own words but with every claim and number
   unchanged. Keep the best take of each row and name it by the row's time:
   `0000.mov`, `0006.mov`, … `0249.mov`. Sentinel stays off for these.
2. **The dresser shot** (1 minute). Any phone on a dresser in a dark bedroom,
   lights off, filmed for 10 seconds with no talking. Use the Mac's camera
   (Photo Booth, Video) if your phone is the one on the dresser. Save it as
   `dresser.mov`; it's used at 0:06 and again at 2:40.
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
5. **Demo 2, the fall** (one continuous take). Put the Mac on a chair facing
   the mattress, with the sensor phone on a dresser in view. On the Mac:
   QuickTime → File → New Movie Recording, then View → Float on Top, and drag
   it to a corner. Press Cmd-Shift-5 and record the entire screen. Start the
   phone's screen recording too. Walk in, kneel, and drop onto the mattress
   (don't fall for real), then lie still. The phone asks "Did you fall?" and
   counts down 20 seconds, then the alert pops up on the Mac. Stop both
   recordings. If it won't trigger after a few tries, run `make scenario` in a
   second Terminal tab, open the address plus `/?replay=/samples/scenario.wav`,
   and leave its "This recording is simulated" notice on screen.
6. **Demo 3, the morning note.** Leave Sentinel watching while you sleep (a few
   hours is enough) with the relay still running. In the morning, record the
   Mac screen: open the family page and the Last night card (and switch it to
   ಕನ್ನಡ if AI notes are on). If you can't, use the replay and say so on screen.
7. **The rest is screen recordings:** `diagram.html` (press 1), `make test` in
   Terminal, and one source file open in Cursor.

**The ending answers the opening.** The same `dresser.mov` shot opens and
closes the video, so the last shot visibly pays off the first. "Under a
minute" is the 20-second countdown plus push delivery; check that your Demo 2
take really is under a minute before you say it.

**Editing.** DaVinci Resolve. Put everything in a `footage/` folder in this
project: the row clips (`0000.mov` … `0249.mov`), `dresser.mov`, a photo
`grandparents.jpg`, and the recordings `diagram.mov`, `demo1-phone.mp4`,
`demo2-mac.mov`, `demo2-phone.mp4`, `demo3-mac.mov`, `make-test.mov`, and
`cursor.mov`. The row clips go down in order on the bottom track, and the demos,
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
seconds to tap "I'm okay." If they don't, it alerts their family's phones, and
if nobody in the family responds within five minutes, it alerts them again.
Every morning, the family can read a short note about the night in English,
Hindi, or Kannada. There is nothing to wear and no camera, and no audio or
images ever leave the room.

### 3. What inspired you to create this app?
I was born in Bangalore, and my grandparents still live there, halfway around
the world. If one of them fell at night, I might not know until morning. That
worry is where Sentinel started.

Falls are the leading cause of injury death for Americans over 65, and the
standard solution is a pendant with a help button. When I looked into it, I
found the problem with pendants is that people don't wear them. They take
them off to shower, which is where a lot of falls happen, they forget them,
or they can't press the button because they're hurt or unconscious. The
other option, a camera in the bedroom, is something almost nobody wants.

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
