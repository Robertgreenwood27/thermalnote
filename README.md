# Thermalnote

Four modes behind one sign-in, for the things being worked on daily.

- **Lift** — a training log built for speed: structured sets, last session's numbers already filled in, personal bests, food and protein, and a copy button that puts the whole day on the clipboard.
- **Cadence** — a cycle log for irregular cycles: a few taps a day for bleeding, pain, symptoms, mood, energy, movement, and food, and a careful reading of them over months that never assumes a standard cycle.
- **Audio** — practice exam questions read aloud and answered by voice, hands-free, with the same spaced review as cards.
- **Notes** — a private, black notebook with text that cools from red through orange, gold, and blue to white. Notes have titles, autosave, rich text, links, and inline images. Cards made from your notes carry that same temperature in their borders, so the page shows what you still need to study.

The app opens in whichever mode was used last. The switch in the top bar moves between them, and the mode lives in the address (`#/workout`, `#/notes`, `#/cadence`, `#/audio`), so any one can be pinned to a phone's home screen as its own icon. `/cadence` opens straight into Cadence and installs as an app of its own (see *Installing on a phone*).

## Open the app

Uses Node.js 24 on Vercel. Node 26 also runs the local app. There are no application packages to install.

```sh
cd ~/Projects/thermalnote
npm start
```

Open http://127.0.0.1:4317 and sign in with the username and password supplied during setup. The password is stored as a salted scrypt hash in the private `.env` file; it is never sent to the browser. `.env` and all local note data are excluded from Git.

## More than one person

Each person gets their own notebook, training log, cards, and pictures behind the same sign-in screen; nobody can see or change anyone else's. The account in `APP_USERNAME` / `APP_PASSWORD_HASH` is the primary one and owns everything written before profiles existed. Others are listed in `APP_EXTRA_USERS` as `Name:hash`, one per line or comma-separated, where the hash is made the same way as the primary one:

```sh
node -e "import('./server.mjs').then(m=>console.log(m.passwordHash(process.argv[1])))" 'their password'
```

```dotenv
APP_EXTRA_USERS=Cat:0f3a…:9b1c…
```

Usernames are not case sensitive. A person's notes, days, and sessions are filed under their lowercased name, so renaming someone in `APP_EXTRA_USERS` starts them a new, empty profile (renaming the primary account does not). Removing a person signs them out; their data stays in the database. Unsaved browser drafts are kept per person, so two people sharing a browser never have their drafts crossed.

With Supabase, run `supabase-profiles.sql` once before deploying this version. It only adds an `owner` column (defaulting to the primary account), re-keys training days by person and date, adds owner-aware save functions, and first copies notes and days into `thermalnote_notes_before_profiles` and `thermalnote_days_before_profiles`. Local notebooks upgrade themselves on start.

The server binds only to this computer by default. Keep its terminal running while using the app. `./start.sh` also starts it.

## Lift

The day is chosen automatically and rolls over at **4am**, so a session finished at 1am still files under the night it started. The arrows move between days; tapping the date returns to today. Everything saves as it is typed.

### Logging a movement

**+ Add movement** opens the catalogue: most-used first, then 99 movements across eleven muscle groups, plus search. The magnifier beside any movement opens a Google image search for it — the fastest way to learn a lift that is only a name so far. Searching something not in the list offers to add it as a new movement, and it joins the catalogue from then on.

**Barbell** sits at the top of the catalogue: every lift that loads a barbell or landmine, about 70 of them, for training at home with one bar. Search matches every word in any order and knows the other names lifts go by, so "barbell overhead press" and "military press" both find Overhead Press, and "rdl" finds Romanian Deadlift.

Adding a movement **fills in what was done last time**, so the starting question is "can this be beaten" rather than "what was it again". Untouched numbers are dimmed until edited, to show at a glance what has not been confirmed yet.

Sets are a plain list, which is what makes uneven sets a non-event. **+ Set** copies the row above it, so three identical sets are one entry and two taps, and 30×10, 30×5, 20×8 is the same action with two numbers changed. There is no separate mode to switch into.

Each movement carries three columns depending on what it is: weight/reps/RIR for loaded lifts, reps/added weight/RIR for bodyweight movements, and seconds for held positions like planks. **RIR** is reps in reserve — how many more were left in the tank. It is always optional, and it is the thing that separates a hard set from an easy one at the same weight.

**+ Note** beside **+ Set** opens a comment box on any movement: how it felt, a form cue, a tweak for next time. The next time that movement is added, its last note shows under last session's numbers, and Copy day includes it.

### Knowing whether it is working

Under every movement: what was done last time and its total volume, then the personal best (best session volume, and best estimated one-rep max by the Epley formula). Beating the previous session shows a green gain beside the day's total for that movement.

**History** lists every past day with its movements, volume, and protein. Any day can be opened and edited.

### The body

**Body** opens a rotatable 3D muscular figure. Drag to turn it, pinch or scroll to zoom, and **Front** / **Back** spin it round without having to work out which way it is facing.

A muscle worked recently is red, and cools over the following days exactly the way a marked passage in Notes does. The red is not a flag but a reading: how much work the muscle took, faded by how long ago it took it. Each logged set counts, a movement's primary muscles take the full stimulus and its secondary muscles a little under half, and the heat halves every 60 hours — so a muscle is about two thirds lit the next morning, a third after three days, and all but cool after a week. Sessions stack without ever passing fully worked. Sets are the unit rather than pounds, because pounds, reps, and seconds are not comparable and set count is what every movement has in common.

Tapping a muscle names it, says when it was last trained and with what, and lists every movement in the catalogue that trains it — the ones it is the point of first, then the ones that also work it. Tapping one of those puts it on today's page, with last time's numbers already filled in, the same as adding it from the picker. Under the figure, when nothing is selected, the muscles with the most heat left in them are ranked, so the question "what is still recovering" is answered without touching the model.

Movements added by hand in the picker are not mapped to muscles yet and stay dark. The mapping lives in `public/muscles.js` as two plain tables — one naming the meshes that make up each muscle, one naming the muscles each movement trains — and the recovery curve lives alone in `public/recovery.js`. Neither knows anything about the 3D view, so either can be changed by editing a line and reloading.

The figure downloads only the first time the Body pane is opened, and nothing is drawn while it is out of sight.

### Focus

Each account picks a focus at the bottom of the day: **Hypertrophy** or **Functional**. Both have every feature; the focus only decides what comes first. Hypertrophy leads with lifts, sums the week as sets and pounds, and lists protein before calories. Functional leads with cardio and yoga, sums the week as active minutes, miles, and yoga sessions, lists calories first, and opens the movement picker on functional work and yoga. The first account starts on Hypertrophy and any other on Functional; the choice is saved to the account, so it follows you between devices. It is stored as a reserved day, `1970-01-01`, which never appears in history.

### Plan

The app can carry a training plan and do the thinking: which workout today, what goes in it, and what to lift. The plan shipped is **Full-body hypertrophy, beginner**: workouts A and B on Tuesday, Thursday, and Saturday.

- **Which workout.** A training day's page says *Workout A today* (or B) with **Start workout**, and names the other one in case you would rather swap. A and B simply alternate (A B A, then B A B the next week), and the app goes by the last workout done rather than the calendar, so a missed Thursday means Saturday brings the workout that was missed. Other days say *Rest day* and what comes next, with a button to do it early.
- **What to lift.** Start puts all six movements on the page. Under each one: the target (*3 × 8–12 · RIR 1–2 · rest 2–3 min · last set to failure*) and the next step, which follows the plan's rule. Every set at the top of the range last time means *Add 5 lb*, with the heavier weight and the bottom of the range filled in. Anything short keeps the weight and says how many reps are left to earn it. Dumbbells go up by 5 lb and the leg press by 10–20. The first movement of each workout reminds you to warm up.
- **Suggestions are not work.** The filled-in numbers are dimmed, and they don't count toward volume, history, or the rotation until you type into the movement. Typing the RIR is enough to confirm numbers you hit exactly.
- **Swaps.** A movement with an alternative has a **⇄** button: leg press ⇄ goblet squat, seated leg curl ⇄ dumbbell RDL, pull-up ⇄ lat pulldown, cable ⇄ dumbbell lateral raise. Lifts that need a matched pair of dumbbells also swap to their closest barbell version, for home training with one bar: dumbbell ⇄ barbell bench press, incline dumbbell ⇄ incline barbell press, seated dumbbell ⇄ seated barbell press, dumbbell ⇄ barbell RDL, and incline dumbbell ⇄ barbell curl. The swap is remembered: that slot opens on whatever filled it last time, until you swap back.
- **Still free.** **+ Add movement**, removing a movement, extra sets, and every other part of the day work as before. **Plan** at the bottom of the page turns it off or on. It starts on for a Hypertrophy focus and off for Functional.

The plan is one table at the top of `public/plan.js`, covering days, sets, rep ranges, rest, swaps, and increments, so changing it means editing a line and reloading.

### Weight, cardio, yoga, and mood

Everything here is optional and can stay blank.

- **Morning weight** sits at the top of the day, with the last weigh-in, the change since it, and a 7-day average compared against the week before. The average smooths out water and salt, so it is the number to watch for weight loss.
- **Cardio** is a short list: run, ride, walk, hike, swim, row, or elliptical, each with miles and minutes. Rides show mph; everything else shows pace per mile. Days logged when this was a single ride open with that ride as their first entry.
- **Yoga** sessions take a style (flow, hatha, yin, power, restorative, stretch, hot), minutes, and a note. **+ Pose** opens the catalogue's 36 yoga poses, logged as timed holds that light up the body map like any other movement.
- The catalogue also has a **Functional** group: kettlebell swings, cleans, snatches, Turkish get-ups, carries, sled pushes, jumps, burpees, crawls, lunges, bridges, and small stabiliser work.
- **Mood** has three short journal boxes: morning (first thing), midday (around noon), and bedtime.

### Food

Meals are a description, grams of protein, and calories, with running totals of both. Meals eaten recently appear as chips — one tap to log the same thing again.

### Copy day

**Copy day** puts the whole day on the clipboard as plain text, with each movement's previous session and the change beneath it, ready to paste into a chatbot for review:

```
Monday, September 21, 2026

WORKOUT
Barbell Curl — 40×8 RIR1, 30×10 RIR2, 25×12 RIR0 · 920 lb
  prev Sat, Sep 19 — 35×8, 30×10, 30×8 · 820 lb (+100)
Day volume: 4,110 lb

FOOD
Chicken bowl — 55 g protein
Total protein: 55 g
```

**Copy all** in History does the same for every logged day at once, oldest first, with a divider between days. The "prev" lines are left out there, since each day already sits right after the one before it.

A day is stored as one versioned document, so the whole history loads at sign-in and previous bests appear instantly with nothing to fetch. Unsaved changes are mirrored to the browser and replayed if a save is interrupted.

## Cadence

Built for PCOS, suspected endometriosis, and cycles that have never been regular. Period trackers that assume a 28-day cycle and count to "day 14" are wrong for most of the people who most need a tracker; Cadence assumes nothing. A cycle is measured from one logged period to the next, a pattern is reported only once there are enough days on both sides of the comparison, and a phase is named only when something logged supports it, with how strong that support is.

Each account's Cadence log is its own. Nobody else signed in to Thermalnote can see it (see *Privacy* below).

### Logging: Today

Open, tap, close. Every tap saves on its own a moment later, the same way Lift does, with a copy kept in the browser until the save lands. The day rolls over at 4am.

- **Bleeding** — none, spotting, light, medium, heavy, very heavy, drawn as a drop that fills. **Clots** appears once bleeding is light or more.
- **Pain** — 0 to 10, coloured like the notebook's heat: blue for a little, gold, orange, then red. Above 0, **Where** asks: pelvis, left or right side, lower back, legs, bowel movements, peeing, during sex, head.
- **Symptoms**, **Mood**, **Movement**, **Food & drink**, **Medication & care** — chips, any number per day. **+ Add** makes a tag of your own words (symptoms, food, and care); a long press on one of your own removes it from the list, and days already logged keep it.
- **How you feel** — energy, sleep, and stress on five steps.
- **Ovulation signs** — folded away until wanted: cervical mucus, an LH test, and a waking temperature in °F or °C. They are optional, but they are the only things that let Cadence say anything about phase.
- **Note** — free text.
- Training logged in **Lift** shows under Movement as *From Lift: …*, and counts as movement in Insights, so nothing has to be entered twice.

The card at the top says the cycle day, when the period started, the range and median of her own past cycles, and a phase with its confidence. Before any period is logged it explains how to begin instead.

### Calendar

A month of logged days: bleeding as rose shading, an amber dot for pain 4 or more, a blue dot for a fertile sign, and a blue ring on a day of likely ovulation (only after a sustained temperature rise; see below). Nothing on it is predicted. Tapping a day opens it on Today to log or change. **Add a past period** fills in a start date and length, so cycles remembered from before Cadence count from the first day.

### Cycles

Median length, range, bleeding length, and a word for how steady the cycles are (*fairly steady*, *variable*, *highly variable*, said only after three complete cycles). Below them, every cycle is one row, lined up on its first day of bleeding and drawn to the same scale, so a 34-day cycle and a 72-day one sit side by side: bleeding, pain, fertile signs, and any temperature rise. Tap or drag across a row to read any day.

### Insights

- **Right now.** The phase, why, and how sure. Then a count from her own history, never a calendar forecast: *of the 5 past cycles that reached day 40, 2 had a period within two weeks*. After 90 days without a period it says, without alarm, that a doctor will want to know.
- **Around your period.** A grid of her most frequent symptoms and moods, from ten days before a period starts to seven after, every period lined up on day 1 however long its cycle was. Tap a square for the count behind it. Below it, plain sentences for anything that clearly clusters before or during periods.
- **Pain, last 90 days.** Pain on period days, pain away from them, severe days, painkiller days, and pain with bowel movements, peeing, or sex: the details an endometriosis specialist asks about.
- **What goes together.** Movement (Cadence or Lift), each food, poor sleep, and high stress, compared against energy, pain, low mood, and bloating, the same day and the next.
- **For a doctor.** A plain-text summary of cycles, bleeding, pain, patterns, and medication, to copy or share into a patient portal, the way Copy day works in Lift.

### The rules behind the reading

All of it lives in `public/cadence-core.js`, free of the page, and is tested in `tests/cadence.test.mjs`.

- **Periods.** Bleeding days are grouped allowing up to two quiet days inside one episode, since PCOS bleeding often stops and starts. An episode is a period when it has a medium or heavier day, or at least two light days. Anything less is spotting: kept, counted in the doctor summary, but it never starts a cycle. A period starts on its first light-or-heavier day, so spotting just before it is counted as spotting before the period.
- **Cycles.** From one period's first day to the day before the next. The cycle under way is never counted in averages, because its length is not known yet.
- **Phase.** *Seen*: bleeding today. *Likely*, after ovulation: three waking temperatures in a row above the highest of the six before, the last at least 0.2 °C (0.3 °F) higher. The expected window for the next period is her own past shift-to-period lengths once two are known, otherwise the usual 10–16 days. *Possible*: egg-white mucus or a positive LH test in the last five days, with the caveat that LH can run high with PCOS without ovulation. Otherwise: *not clear yet*. Cycle day alone never names a phase.
- **Patterns around a period.** Reported when a tag appears on at least 40% of the days in a window, at least 25 points more often than on other days, at least 1.6 times as often, across at least two cycles, with at least five logged days on each side.
- **What goes together.** At least five days with a factor and five without, a difference of at least half a point of energy, a point of pain, or 20 percentage points of mood or bloating, and at least half the day-to-day spread. Bleeding days are left out, so the period itself can't pose as a food or a workout. *Consistent* means ten or more days on each side and a large difference; anything less is an *Early hint*. These are associations in the log, and say so.

### Privacy

Cadence days are their own table, `thermalnote_cycle_days`, keyed by profile and date like training days. The server files every row under the signed-in person and only ever reads that person's rows; there is no route that lists anyone else's. In Supabase the table has row level security on (and forced) with no policy granting anything, and the `anon` and `authenticated` roles have no privileges on it, so the publishable key and any browser can read nothing; only the server's secret key reaches it. Anyone holding that secret key, or the Supabase dashboard, can still see every table, so keep both to yourself.

### Installing on a phone

On Android, open the deployed address in Chrome and choose **Add to home screen** / **Install app**. Opened at `/` it installs as Thermalnote, with Lift, Notes, and Cadence shortcuts on a long press of the icon. Opened at `/cadence` it installs as **Cadence**, with its own rose icon, opening straight into today's log. Sign in once; the session lasts seven days. A small service worker keeps the app's own files for a fast launch on a weak signal. It asks the network first, so updates arrive on the next open, and it never stores notes, days, or cycle logs.

## Notes and images

- Notes save automatically after a brief pause and periodically during continuous typing. Click the save status or press Ctrl/Cmd+S to save immediately.
- Each character's heat is independent. It runs red, orange, yellow, blue, then white. Cooling lasts about four seconds, never blocks editing or saving, and is not included in saved notes. Existing text opens white.
- Paste links or use **Link**. Ctrl/Cmd-click a link in the editor to open it.
- Paste, drop, or choose images. PNG, JPEG, WebP, GIF, and AVIF are supported, up to 12 MB each.
- Click an image to open it over the page, sized to the screen. Click it again or press + and − to zoom, drag to pan, **Full screen** or F fills the display, and Esc or a click outside closes it. Ctrl/Cmd-click an image instead to select it in the editor.
- Use Ctrl/Cmd+B and Ctrl/Cmd+I, or the formatting buttons. Ctrl/Cmd+N makes a new note while the page has focus (a browser may reserve this shortcut).
- **Heat on/off** controls the effect. It starts off for reduced-motion preferences. Browsers without the CSS Custom Highlight API still provide a working editor with white text.
- There is no application-level character limit. Individual saves are subject to the host's request-size limit (4.5 MB on Vercel, 32 MB locally). Pictures upload separately and do not count toward note size.
- Browser draft backups protect unfinished work. A failed save is visibly marked; the app retries transient failures and offers recovery for conflicting edits from other windows. It never silently overwrites a newer version.
- Deleted notes are soft-deleted in the database. Images remain in storage so a recovered note can still display them.

## Typing speed

Above **Sign out** in the sidebar, the notebook shows your typing speed live in words per minute (five characters to a word, as typing tests count it). It is orange while you type and dims when you stop. Only bursts of typing count: a pause longer than three seconds ends the burst, so thinking time never lowers the number. Pastes, drops, undo, and autocorrect swaps are not typing and are left out; swipe and predictive text count as the characters they add. Beneath the live number: the session average, the best burst of at least 20 characters, and how much of what you typed you kept rather than backspaced. It measures counts only, never what was typed, and nothing is saved; it starts fresh each time the page loads.

## Cards

Writing stays writing. When a passage is something you could not repeat back, select it and press Ctrl/Cmd+M (or **Card**). It becomes a card where it sits: a block with a front and a back, and its border takes the temperature. There is no deck to file it in.

- **Splitting a card.** Select part of a card and press Ctrl/Cmd+B (or **To back**) to send it to the back. What stays is the prompt; what moved is the answer. The same keys on the back send words back to the front. Outside a card, Ctrl/Cmd+B is still bold.
- **Flipping.** Click the strip at the top of a card, where it says **↻ Flip**, to turn it over.
- **New cards.** Type `/card` at the start of a line or after a space for a blank card showing both sides. Type the front, Tab to the back, then Ctrl/Cmd+Enter to finish. A card left empty is removed.
- **Deleting takes two presses.** Backspace or Delete never takes a card by accident. Deleting a blank line between cards removes only the line. When the next press would take a card, the card turns red and dashed and says **Backspace again to delete**; press again to delete it, or do anything else to leave it alone. Selecting across cards works the same way.
- **Copying a card.** **⧉ Copy** in a card's top strip puts its front and back on the clipboard, labelled and headed with the note's title, ready to paste into a chatbot and talk through. It copies both sides even while the back is hidden. The drill has the same button as **⧉ Copy card**.
- **Releasing.** Ctrl/Cmd+M with the cursor inside a card turns it back into ordinary text, front then back.
- **The border is the signal.** A new card is red. It cools through orange, yellow, and blue as you recall it, then goes grey once you know it. Confidence decays: each successful recall extends the half-life (about 14 hours, then 2, 5, 12, 30, and 75 days), so the page warms up again over time and asks again.
- **Drilling is its own screen.** **◈ n warm** in the top bar counts every red, orange, and yellow card across every note. Tapping it opens the drill: one card at a time in a pop-up over the page, in random order so where a card sits in a note is never the cue. Space or **Reveal** shows the answer under the prompt; answer Forgot, Hard, or Got it (keys 1, 2, 3). A forgotten card comes back a few cards later in the same drill. **Open in note** jumps to the card where it lives, and Esc or × leaves.
- **Both directions.** The **F→B** switch beside the warm counter flips the drill to **B→F**: each card shows its back and you recall the front. Each direction keeps its own confidence, since knowing the answer from the prompt says little about the prompt from the answer, so a card can be cool one way and red the other. The warm counter, the note list, and the card borders all follow the chosen direction, and the choice is remembered. Cards with an empty back, and passages marked before cards existed, only take part front to back.
- A card's confidence is stored on the card itself in the note's HTML, so it needs no extra database column and moves with the card. Flip state and colors are painted while the note is open and are never saved.
- Passages marked before cards existed still paint and still come up for review. Selecting one and pressing Ctrl/Cmd+M turns it into a card and carries its review history over.

## Audio

**Audio** is a third mode for studying practice exam questions by ear: screen on, earbuds in, hands busy. It reads a question and its options, listens for the answer, and moves on by itself.

- **Answering.** Say a letter (**A**–**D**), a NATO word (**alpha**–**delta**, the most reliable in noise), or a number (**one**–**four**). For a choose-two question say both: **A and C**. "B, no wait, C" counts as C.
- **Right** plays a rising tone, then a two-second pause in which **explain** reads the explanation. **Wrong** plays a falling tone and says the right answer and why. A missed question comes back a few questions later.
- **Commands:** **repeat**, **skip**, **explain**, **pause**, **resume**, **I don't know** (reveals the answer and marks the question for review), **end session** (says the score and stops).
- **Not understood is never wrong.** Mumbling, noise, or a letter that isn't an option gets "Sorry, I did not catch that". After three tries the question is set aside for later, ungraded. Silence prompts once, then reads the options again, then pauses.
- **Study modes:** All questions, Weakest, Missed (wrong last time or marked), One category, Random, and Listen only, which reads each question, waits, and gives the answer without using the microphone.

Questions are remembered the way cards are: the same half-lives and the same red-to-blue cooling, worked out from every answer ever given. A right answer cools a question and it comes round less often; a right answer that needed a repeat counts as hard; a miss makes it red again. "I don't know" marks a question until it has been answered right twice in a row. Mastery per CompTIA domain is on the Audio page, counting questions never tried as not known yet.

### Screen on

Audio runs on the browser's own speech: Safari or Chrome reads the questions and listens for answers, with no paid service involved. Keep the screen on while studying. **Pocket** blacks it out and ignores touches until held for a second, and the page asks the browser to keep the screen awake. If the page is hidden mid-question (a phone call, switching apps, the screen locking), the session stops cleanly and reads the question again when you come back. Use Safari itself rather than a home-screen icon on iPhone: speech recognition has not been reliable in home-screen web apps.

### Questions

Under **Questions** on the Audio page, paste or choose a file in either form:

```
12. Which port does SMTP use?
A. 21
B. 25
C. 110
D. 143
Answer: B
Explanation: SMTP relays mail on port 25.
Domain: 2.0 Networking
Core: 1201
```

or JSON: `{"questions":[{"question":"…","options":["…","…"],"answer":"B","explanation":"…","domain":"2.0 Networking","core":"1201"}]}`. Questions start with `12.`, `Q12:`, or `Question 12:`, or follow a line of `---`. An option ending in `*` also marks the answer. `Choose two` questions take `Answer: A, C`. Domains can be given as `2`, `2.0`, `Networking`, or in full. **Check** shows what would import and what wouldn't, and why, without saving anything.

A question that mentions an exhibit, an image, a diagram, or dragging and dropping is kept but left out of audio sessions, as is anything too long to hold in your head. `Visual: yes` or `"audio": false` does the same by hand. Optional `spoken` text replaces what is read aloud, for example `"spoken":"one ninety two dot one sixty eight"` for an address. Importing the same question again updates it and keeps its history, because a question's id comes from its text. **Add sample questions** loads thirteen to try it with, one of which needs a picture and so stays out of audio sessions.

Explanations are never generated during a session. Missing ones are written before import, marked `"explanationSource":"generated"` until checked. `node tools/questions.mjs check questions.txt` reports what will import, which questions need a picture, and which have no explanation; `json` converts text to JSON.

Answers are an append-only log (`thermalnote_attempts`), so an answer saved twice, or replayed from the browser's offline copy, is still counted once.

## Storage configuration

The `STORAGE_MODE` setting selects storage. Local mode stores notes in `data/notes.sqlite` and images in `data/uploads`. Back up the whole `data` directory while the server is stopped. Browser draft backups are only a recovery aid; the server database is the source of truth.

Supabase project: **thermalnote**, `sedyckmbnyydsfjoycuz`.

The notes schema and private image bucket were installed on September 16, 2026. Before deploying, also run `supabase-auth.sql` and supply the Supabase server credential. Local storage is active in the current private `.env` until that is configured.

To connect Supabase:

1. For a new installation, run `supabase.sql`, `supabase-auth.sql`, `supabase-workout.sql`, `supabase-profiles.sql`, `supabase-cadence.sql`, then `supabase-audio.sql` in this project's SQL editor. An existing installation needs `supabase-cadence.sql` once before Cadence can save (it adds one table and one function) and `supabase-audio.sql` once for Audio (it adds two tables); neither touches anything else. A notebook installed before study marks existed needs `supabase-marks.sql` once as well; it adds the `marks` column and replaces the save function, and it does not touch a word of existing notes. They create private notes, version-checked save/delete functions, a private images bucket, durable sessions, a shared login attempt limit, and the training-day table with its own version-checked save. They do not open anonymous access or alter unrelated tables.
2. Set these values in the private `.env` file:

   ```dotenv
   STORAGE_MODE=supabase
   SUPABASE_URL=https://sedyckmbnyydsfjoycuz.supabase.co
   SUPABASE_SECRET_KEY=your_server_secret_or_service_role_key
   ```

3. Restart the server. The supplied publishable key is intentionally not used for private server writes.

Local and Supabase storage are separate; switching modes does not copy existing data. Do not switch storage while an unsaved draft is open. A production migration should copy both notes and images before switching.

## Hosting

Vercel serves the interface as static files and runs the private API through `api/index.mjs`. Supabase is required on Vercel; the app refuses to save to its temporary filesystem. Sessions expire after seven days and survive server restarts. Logging out revokes the session across all instances. Changing the username or password hash also invalidates existing sessions. Images upload directly to the private bucket using short-lived upload permissions; viewing an image requires login and a temporary signed download URL.

For a conventional Node host, provide persistent storage or configure Supabase. Set `HOST=0.0.0.0`, an appropriate `PORT`, `APP_ORIGIN` to the exact HTTPS origin, and `COOKIE_SECURE=true` behind a trusted HTTPS reverse proxy. There is no sign-up; additional people are added through `APP_EXTRA_USERS`.

## Checks

```sh
npm test
npm run check
```

Tests cover character age tracking, edits in the middle of repeated text, persistent storage, stale-save rejection, login, cross-origin write protection, private image access, image validation, and sessions and login limits shared by multiple server instances. They also cover confidence decay and review, marks riding along with edits, confidence resetting when a marked passage changes, re-anchoring marks whose text has moved, and storing marks beside a note without altering it. For Cadence they cover grouping bleeding into periods and spotting, measuring cycles without counting the unfinished one, comparing the current cycle only with her own past, naming a phase only on bleeding, a sustained temperature rise, or fertile signs, finding symptoms that cluster before periods while ignoring one-offs, lifestyle comparisons that need days on both sides and leave bleeding out, pain away from the period, the doctor summary, and that each profile's cycle days are private and version-checked. On the training side they cover day storage and its version conflicts, the day API's authentication and date validation, the 4am day boundary, and the set arithmetic behind volume and summaries. For the body they check that every muscle's meshes exist in the shipped model and every movement targets muscles that exist, that a logged day heats its primary muscles harder than its secondary ones and leaves untrained muscles cold, that heat halves on its half-life and stacked sessions never pass fully worked, and that unlogged sets and unmapped movements contribute nothing.

## The 3D model

`public/body-muscles.glb` is built from [body-anatomy-3d-viewer](https://github.com/hpfrei/body-anatomy-3d-viewer) by hpfrei, whose model comes in turn from [Z-Anatomy](https://www.z-anatomy.com/). Both are licensed **CC BY-SA 4.0**, and so is the model file here: it is an adaptation, so it keeps that licence and its attribution wherever the app is deployed. The licence and the full attribution chain travel with it in [`public/body-muscles.LICENSE.md`](public/body-muscles.LICENSE.md). The rest of Thermalnote is unaffected — the app's own code is not an adaptation of the model. `public/vendor/` holds Three.js r160 (MIT) with its loader and orbit controls, vendored rather than loaded from a CDN because the Content-Security-Policy allows scripts only from this origin.

Rebuilding the model is a one-time step, and only needed if the source model changes:

```sh
git clone --depth 1 https://github.com/hpfrei/body-anatomy-3d-viewer.git /tmp/bav
node tools/build-body-model.mjs --source /tmp/bav/public
```

It drops the skeleton, drops the anatomy encyclopedia embedded in every mesh, and decodes the DRACO compression, taking 7.9 MB down to 2.5 MB. Decoding at build time is deliberate: the browser-side DRACO decoder needs a `blob:` worker and WebAssembly, and widening `script-src` to allow them costs more than the bytes do. Normals are recomputed at load instead of stored, which is invisible on organic shapes and saves 1.3 MB.

See [DEPLOY.md](DEPLOY.md) for the remaining Vercel setup steps.

The optional experimental WebMCP integration exposes note listing and note creation only after sign-in. Normal editing never depends on it.

## Vercel environment settings

The private `.env.vercel` file contains your existing username and password hash, plus placeholders for the Supabase server key and deployed origin. It is ignored by Git, as are `.env`, `.env.local`, and all other `.env.*` files except the blank `.env.example` template. Do not put credentials in `.gitignore` itself: it is a list of filenames and is committed to Git.

Set these variables under the Vercel project's Settings → Environment Variables:

| Name | Value |
| --- | --- |
| `APP_USERNAME` | Your username from the private `.env.vercel` file |
| `APP_PASSWORD_HASH` | Copy the full hash from `.env.vercel`; this is not the plaintext password |
| `APP_EXTRA_USERS` | Optional. Other people as `Name:hash`; see “More than one person” |
| `STORAGE_MODE` | `supabase` |
| `SUPABASE_URL` | `https://sedyckmbnyydsfjoycuz.supabase.co` |
| `SUPABASE_SECRET_KEY` | Your Supabase server secret (`sb_secret_…`) or legacy `service_role` key |
| `APP_ORIGIN` | Your exact deployed HTTPS origin, with no trailing slash |
| `COOKIE_SECURE` | `true` |

Do not prefix these with `NEXT_PUBLIC_`, and do not use the publishable Supabase key in place of the server key. There is no `APP_PASSWORD` variable: the app uses `APP_PASSWORD_HASH`.

Apply both SQL files, configure the variables above for Production, and deploy with the included `vercel.json`. Use the Node.js 24 runtime. `.vercelignore` excludes credentials, local notes, and Git history from uploads. The server key and password hash are used only by the API and are never bundled into the interface.

Vercel applies environment-variable changes to new deployments: <https://vercel.com/docs/environment-variables>.
