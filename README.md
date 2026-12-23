# Tandem

The organization's way to reach us, in four pages (since 10 Dec 2026): **To do** (what only our hands can do: the organization's steps first, our own tasks below), **Decide** (choices it carries out after a tap), **Updates** (what we only need to know, alarms first, with the results of our asks) and **Org** (how it stands). Our People list is one tap away in ⚙. (Called Tasks until 9 Dec 2026.) It's a web app you add to your phone's home screen; the tasks and the people themselves live in a private repo.

**App:** https://stand-in-name.github.io/tasks/ · **Data:** `stand-in-name/tasks-data` → `tasks.json` and `people.json` (private)

## How it works

1. This repo holds the app: a few static files. GitHub Pages serves them at the address above.
2. Your phone's browser downloads them and runs the app. Nothing of ours runs on a server.
3. The app uses your token to read `tasks.json` and `people.json` from the private repo, and saves each change back as a commit. The Git history is the record of who changed what.
4. When you both change the board at once, GitHub rejects the second save. The second phone then re-reads the board, re-applies its change and saves again, so nothing is overwritten.
5. The app picks up the other person's changes when you return to it, and once a minute while it's open.

The code and the tasks sit in separate repos because the token is stored in your phone's browser. Limited to `tasks-data`, the worst a leaked token can do is change the task list. In a shared repo, the same token could rewrite the app itself.

## A task

| Field | |
|---|---|
| `num` | Its number, given when it's saved. Never reused: `nextNum` at the top of the file is the counter. |
| `text` | One line. |
| `topic` | The section it sits under. A task whose topic no longer exists shows under Inbox. |
| `state` | `normal`, `flagged` or `waiting`; one at a time. |
| `owner` | One person, or none, which means both of us: every task belongs to someone. A task with no owner shows **Both** (**Everyone** once the board has more than two people) and is in each person's **Mine**. |
| `note` | Optional detail, kept off the list. |
| `links` | Optional, on the organization's steps: `[{label, url}]`, shown as buttons on the step's sheet (13 Dec 2026, Gur: links pressable, not inside the note). |
| `created` | Shows an age marker after 30 days. |

Done means deleted; the Git history is the archive. **A step the organization filed** (its text starts with `Do:`) opens read-only: its words, its links as buttons, an optional answer box ("not me", "later", or a line) and Done; Edit stays one tap away. Its Done keeps his answer in `answers` at the top of `tasks.json` (the last 100: `id`, `num`, `text`, `answer`, `at`), because the task itself leaves the board and the organization reads the answer there. The board's topics and people are listed in `tasks.json`. Edit them there.

**A task's reference** is its topic's letter and its number: `S-12` for a Search task. It's how you name a task to a chat, and tapping it on the row copies the reference and the text, ready to paste. The number is the key; the letter follows the topic, so a task moved from Inbox to Search turns `I-12` into `S-12`, and `tasks.py` finds it as `S-12`, `I-12` or `12`. The letter is the first of the topic's title; give a topic a `letter` in `tasks.json` when two topics start with the same one.

## The People list

Tap **People** at the top. It's a separate list in its own file, `people.json`, sharing the app's token, settings and sync. Tasks about people, such as "Talk to Dana", stay on the board.

| Field | |
|---|---|
| `name`, `line` | Who they are, and one line on what they do. |
| `org`, `email` | Optional. Phone numbers stay on your phones. |
| `tags` | Expertise, for filtering: `baking`, `history`. |
| `roles` | Champion, like-minded, expert, investor, customer, channel, design partner, supplier, talent. |
| `knownBy` | Which of you knows them; empty means neither, and `introVia` says who could introduce you. |
| `tie` | Close, acquaintance, dormant, or not met yet. |
| `every` | Keep in touch every 1, 3, 6 or 12 months; 0 means only when you need them. |
| `update` | Gets your periodic update. |
| `next`, `notes` | The next step, and free notes. |
| `file` | Path of their notes file in the `start-up` repo, where what you know about them in depth lives. |
| `log` | Dated contacts: a call, a coffee, an update. |

- **Adding:** type `Dana Levi, head baker at a bakery chain #baking +expert @gal` and tap **+**. `#` adds a tag, `+` a role, `@` who knows them; without an `@` they're yours. Tap **+** with the box empty to paste many people, one per line.
- **Finding:** search, plus filters for role, tag, tie and "gets update". **Mine** shows the people you know. **Now** shows the roles your current stage needs; the stage is in ⚙ and shared by both of you.
- **Keeping warm:** anyone with a keep-in-touch interval goes under **Due to reach out** once it has passed since the last logged contact, or at once if there is none. Log a contact from their card.
- **A card:** tap a person to edit them, log a contact, or put "Talk to …" on the board for one of you.

## Set up your phone

Once per person.

### Make your token

1. On GitHub: your picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. **Resource owner:** `stand-in-name`. **Repository access:** Only select repositories → `tasks-data`. **Permissions:** Repository permissions → **Contents: Read and write**. **Expiration:** up to a year; note the date.
3. Generate it and copy it.
4. If GitHub says the organization must approve the token, either of you approves it as an org owner: the org's **Settings** → **Personal access tokens** → pending requests.

### Open the app

1. Open https://stand-in-name.github.io/tasks/ in Chrome (Android) or Safari (iPhone).
2. Tap ⚙. Under **This is me**, pick your name, paste the token, enter its expiry date, and save.
3. Add it to the home screen. Chrome: menu → **Add to Home screen**. Safari: **Share** → **Add to Home Screen**.

Thirty days before the token expires, the app adds a flagged task to renew it, owned by you.

## Using it

- **Adding:** pick a topic and an owner, type, tap **+**. The owner starts as you and goes back to you after each task; pick **Both** for a task that's both of ours.
- **Shortcuts in the text:** `!` flags, `search:` files under a topic, `@gal` gives it to Gal. For example: `@gal !search: read the market report`.
- **A task:** tap its reference (`S-12`) to copy it with the text, for a chat. Tap the rest to edit its text, topic, owner or note. ▲ flags it, ◷ marks it waiting, ○ finishes it (with undo).
- **Mine | All** and the state chips at the top of To do choose what you see. **Mine**, where it opens, shows your tasks and the ones that are both of ours. Both choices are remembered on that device.
- **The organization's items:** a task whose text starts with `Do:` is a step the organization needs from your hands. It shows first, under **Blocks work now** when it is flagged and under **The organization needs your hands** otherwise, without the `Do:`, and isn't dragged by hand. A task that starts with `See:` is a result of your ask, so it shows on Updates, where **Seen** takes it off the board.
- **Reordering:** long-press a row, drag, then tap **Done**.
- **Refreshing:** pull down from the top of any page. It fetches every list again and, when a newer build is out, loads it. Otherwise the app checks once a minute and each time you come back to it.
- **Offline:** changes wait on the phone and sync when you're back online.
- **In a computer browser:** the list sits in a centred column. ▲ and ◷ show when you hover a row, the ⠿ handle on its left drags it, and **N** jumps to the add box. Hover the note icon to see a note's first line.

## From a computer, or for an agent

`tools/tasks.py` and `tools/people.py` do the same from a terminal. They need Python 3.8 or later and nothing else.

```
python tools/tasks.py list --mine
python tools/tasks.py add "@gal !search: read the market report"
python tools/tasks.py own t_ab12cd34ef gal
python tools/tasks.py own t_ab12cd34ef both
python tools/tasks.py list --owner both
python tools/tasks.py done t_ab12

python tools/people.py list --tag baking
python tools/people.py add "Dana Levi, head baker at a bakery chain #baking +expert @gal"
python tools/people.py add --bulk < names.txt
python tools/people.py log dana "coffee: would try it in two shops"
python tools/people.py due
```

Both reach the data in one of two ways, with the same settings:

- **With a token, like the phone.** Set `TASKS_REPO=stand-in-name/tasks-data` and `TASKS_ME` to your id (`gur` or `gal`). Put the token in `TASKS_TOKEN`, or in the token file; `tasks.py where` shows its path.
- **Through a Git clone of `tasks-data`.** Pass `--clone path/to/tasks-data`, or set `TASKS_CLONE`. Git access is all it needs, which suits agents. Each change pulls, commits and pushes, and if the other side pushed first, it re-applies the change on top and pushes again.

The app and the tools write each file identically, so the history shows changes, not reformatting. Edit them through either rather than by hand.

## Hosting

GitHub Pages, from this repo's `main` branch, root folder: **Settings** → **Pages** → **Deploy from a branch**.

## Tests

```
pip install pytest playwright
python -m playwright install chromium webkit
python -m pytest tests -q
```

The suite runs the app's logic, storage and sync checks inside Chromium as a Pixel 7a and WebKit as an iPhone 14. It drives the UI with real taps, long-presses and drags, including two phones sharing one board and one People list through a stand-in for GitHub. It also tests both command-line tools, including two writers colliding through Git and through the API, and checks that the Python and JavaScript sides write identical files.

What it can't cover: how the gestures feel on a real phone, and the one-time token and install.

## Layout

```
index.html  app.js      UI wiring; holds no rules of its own
            logic.js    the task rules: mutations, filters, quick add, file format
            people.js   the People rules: the same, plus who is due
            store.js    GitHub's Contents API, and saving without overwriting
            sync.js     offline queue, debounced saves, polling for changes
            sw.js       caches the app itself, never the data; shows notifications
            desk.js     Decide and Updates: decisions that wait for us, updates on what was done
            dash.js     Org: how the organization stands
            graphs.js   the health graphs on Org
            waste.js    what it used since the switch-on, on Org
            version.js  this build, shown in ⚙ and recorded per device in builds.json
version.json            the build GitHub Pages serves now
            push.js     turns this device's notifications on and off
push-key.html           makes the notifications key, once (see below)
tools/      tasks.py    the task tool; mirrors logic.js, and holds the shared backends
            people.py   the People tool; mirrors people.js
            make_icons.py
tests/      suite.js    logic, storage and sync checks, run in the browser
            test_ui.py, test_people_ui.py    UI flows on both phones
            test_cli.py, test_people_cli.py  the command-line tools
            test_desk.py, test_push.py       the Desk and its notifications
            test_dashboard.py                the Desk's Dashboard tab
            test_long_sheets.py              a text longer than the screen reads from its first word
```

## The Desk and notifications

**Decide** and **Updates** show `desk.json` of the data repo (decisions that wait for one of us, and updates on what Claude and the organization did) and save our answers and what we have read to `desk-state.json`. The data repo's `CLAUDE.md` says how the file is written. A decision card leads with what the change is and does (`change`, or `why` on older cards), with the answer buttons under it; the reasons, Claude's recommendation and a note fold under **More**. After a tap the card says when it was sent, and says so if the organization hasn't acted on it within 30 minutes. What isn't yours to choose now (answered, being prepared, the other founder's, settled) folds away.

**Org** shows how the organization stands, from `status.json` of the data repo, which the organization's pass copies there on every pass (the app's token reaches no other repo). Top to bottom: one health line with a colour, a shape and a word (Working, Slow, Stalled, Stopped, or No news when no status has arrived for two hours), with its details one tap away and one sentence on the fault queue and the venture's share (or **Off**, since when and why, while a founder has paused it); its health over 7 days in seven graphs and a pie, each with its answer in words and its numbers on a tap: the fault queue, faults in against closed, the runs by effort rung, the venture's share of the steps (work against overhead on its tap), the fixes that came back, the steps of each type of agent and of each method, and the goals that took the most, every agent on each counted (Gur, 23 Dec 2026, L-261223-hg01 and -hg02); the loss's three scores against their targets, never summed, with a link to the founders' own page behind them when the status carries one (never the measures themselves: agents read this app); what is running now, side by side, and what is ready next; the search for a venture, when it last moved or how long it has stood still, and what in it waits on each of us with what is prepared (Gal, 19 Dec 2026, g-261219-gal-08); the weeks to 31 Jan, the top of the last page of weeks whose check passed, with the page behind it (both, 13 Dec 2026, L-261213-wayh and -wayg; nothing shows before the first one, from Sunday noon a page from before that Sunday says so, and after 31 Jan it goes); the stage as a line of milestones and the open bets on the direction; what it did in our place and how often it changed its own plan; the other founder's count; and the workings, folded away. It only reads: nothing is written from it. `?desk=dashboard` in the address opens it.

**Which build is on the phone.** ⚙ shows this build. The first time a device of a founder runs a new build, it records it in the data repo's `builds.json` (founder, device, build, when), so a change to the app counts as done only when his phone shows it, not when GitHub has it. It is a file of its own, so it never wakes the organization or meets an answer in a save. The app asks the network first for its own files (the cache is only for when there is none), and a new build reloads the app the next time you return to it.

The app has no server, so a notification is sent by the data repo itself: an Action there (its "clerk") runs when the Desk changes and sends what is due to each phone. Everything the organization brings you rings once: a decision, a step for your hands, and an update marked "know this" or an alarm. To set it up:

1. Once, for both of us: open `push-key.html` on a computer and follow its five steps. It makes a key in the browser and has you save it as the data repo's `PUSH_PRIVATE_KEY` secret.
2. On each phone: open the Desk and tap **Turn on notifications**. A test notification follows within a minute. On an iPhone the app has to be on the Home Screen first (Share, then Add to Home Screen) and opened from there.

The tests replace the browser's push service with a stand-in, so they cover what the app writes and how it opens from a notification, not the delivery itself; that can only be tried on a real phone.
