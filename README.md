# Golf Scorecard

**Open the app: https://matthewrkennedy.github.io/golf-scorecard/**

**Setting it up, installing it and sending it to your group: see [SETUP.md](SETUP.md)** (step by step).

A phone app (installable web app) for keeping score with your group. Open it on the course and it:

- **Finds the course you're on** from your phone's GPS and loads the scorecard (holes, pars, stroke index, yardages per tee) from OpenStreetMap.
- **Knows which hole you're on.** Walk onto the next tee and it moves there by itself once everyone's score for the hole is in; otherwise it offers "You're on hole 7 · Go".
- **Keeps score for up to 6 players** with one tap per hole, with running totals, Out / In / Total, net and Stableford. Pick your regulars (most frequent first) with one tap at setup.
- **Strokes off the low man**: strokes fill in automatically from the handicaps, with everyone playing off the lowest (a 7 against a 5 gets 2 strokes, on the hole-handicap 1 and 2 holes). Over 9 holes everyone gets half as many. Plus handicaps work: type `+2` (or `-2`). Type over any number to change it, or clear the box to go back to automatic; change them mid-round from the scorecard.
- **Runs your skins game** (the scorecard shades each skin in the winner's colour): lowest score after strokes wins the hole, $1 a skin by default (change it at setup or mid-round), carry-overs, automatic birdie/eagle bonuses, a one-tap **+ Skin** for sandies, greenies, chip-ins or anything your group plays, and a dollar settlement. Amounts can be typed as `2`, `2.50` or `2,50`.
- **Side bets**: a **nassau** (front 9, back 9 and overall; low net wins each, ties split the pot) with one-tap **presses** from the scorecard, and **closest to the pin** on every par 3 (tap the winner on the hole). Set the amounts at setup or mid-round under *Strokes & bets*.
- **Settle up**: the scorecard and the shared text say exactly who pays whom ("Dave pays Tom $12"), combining skins and side bets in the fewest possible payments.
- **Finish on the last hole**: tapping *Next* on the last hole asks whether to finish and save the round, or check the card first.
- **Undo**: the **↶ Undo** button on the hole screen takes back the last change (score, putts, fairway, bonus skin, closest to the pin), even from the next hole.
- **Optional stats**: putts and fairways for everyone, greens in regulation worked out automatically. Turned on per round at setup, hidden otherwise.
- **Handicaps**: each player's index is calculated the World Handicap System way (best 8 of the last 20 differentials, using each course's rating and slope) — an estimate, not an official index. You can enter an official index per player instead. Round setup fills each player's course handicap in; you can change it before teeing off.
- **History & stats**: every round for every player, per-player averages, bests, putts/fairways/greens, skins, per-course results, hardest holes, and a **Trends** chart (score, net, handicap index, differential, putts, fairways, greens, skins) for everyone, by course and period.
- **Shares the round** as a scorecard picture plus a text summary through your phone's share menu.
- **Round roast** (explicit): when a round is saved, a random narrator (hushed golf commentator, shock jock, movie-trailer voice, drill sergeant or televangelist) delivers a filthy 30-second roast of everyone's round, skins and money. Listen in the app or send the MP3 to the group chat. Written by Claude and voiced by ElevenLabs when the admin has saved the keys; otherwise a built-in joke book read by the phone's voice. Turn it off under Settings.
- **Pre-round roast** (explicit): when the same guys tee it up again, a 20-second roast built from everything they've done together (who always pays, the hole that owns someone, who's getting worse, last time's result) is ready on hole 1 as **▶ Play pre-round roast**. Uses the same narrator as that round's hole roasts; follows the round-roast setting.
- **Hole roasts** (explicit): when you move off a hole everyone has scored, a 10-second roast of that hole is written in the background, and the next hole shows a small **▶ Play hole N roast** button. It never holds up scoring. Settings → *10-second roast of each hole*: **AI voice** (uses ElevenLabs credits), **Phone voice** (AI-written, read by the phone) or **Off**.
- **Season leaderboard** (History → Season): money, skins, averages, low rounds and the best round by year or month, plus the **Roast of the Year**, a 45-second roast of the whole season.
- **Handicaps for next time** on the home screen: each regular's index, course handicap and strokes off the low man for your last course, so nobody argues on the first tee.
- **Sunlight mode** (Settings): black-on-white, bigger type and buttons for bright days.
- **Shared history in a Google Sheet** so your whole group sees the same rounds, handicaps and trends. Only the admin (with the admin password) can keep score or change anything; everyone else is view-only. The admin can hand out an optional **scorer password** so a second phone can keep score without being able to change passwords or keys.
- **Shows live GPS yardage** to the front, middle and back of the green where the course is mapped, works offline, and installs to your home screen.

## Install on your phone

**Samsung Galaxy / Android (Chrome):** open **https://matthewrkennedy.github.io/golf-scorecard/**, then tap **Install app on this phone** (or ⋮ → *Add to home screen* → *Install*).
**Samsung Internet:** tap ≡ → *Add page to* → *Home screen*.
**iPhone (Safari):** tap Share → *Add to Home Screen*.

Then open **Scorecard** from your home screen and tap **Allow** when it asks for your location.

Got an invite link but the home-screen app isn't connected (common on iPhones, where a home-screen app has its own storage)? Open **Shared history** and paste the link into **Got an invite link?**.

## Shared history (Google Sheet) — one-time setup

1. On a computer, create a Google Sheet (go to `sheets.new`).
2. **Extensions → Apps Script**. Replace the code with [`google-sheet/Code.gs`](google-sheet/Code.gs) (the app's *Shared history* page has a **Copy the script** button).
3. Near the top, change `change-this-passphrase` to a passphrase for your group (for viewing) and `change-this-admin-password` to your admin password (for scoring and changes), then save.
4. **Deploy → New deployment → Web app**, *Execute as* **Me**, *Who has access* **Anyone**, **Deploy**, and allow the permissions.
5. In the app open **Shared history**, paste the **Web app URL**, the passphrase and your admin password, tap **Connect**.
6. Tap **Share invite link** and send it to your group. Opening it connects their app, view-only: the link doesn't contain the admin password. If someone opens an invite for a different group than the one their app is connected to, the app warns them first and shows the end of each script's address, so a link from someone else can't quietly switch their group.

One person keeps score; when the round is saved it uploads, and everyone's app pulls the group's history. The **Scores** tab has one readable row per player per round; the hidden **Data / Courses / Players** tabs are what the app reads back, and the hidden **Deleted** tab remembers deleted rounds so a phone that was offline can't bring one back. Rounds saved with no signal upload automatically later.

**Round roast keys.** On the admin phone open **Shared history → Admin → Round roast keys** and paste an Anthropic API key (console.anthropic.com → API keys; roughly 3¢ a roast) and an ElevenLabs API key (elevenlabs.io → Developers → API keys; the free plan covers a few roasts a month). The keys are stored in the script's properties, never on phones. The roast's audio is kept in a hidden **Recaps** tab so everyone in the group can play it. If you set the sheet up before the roast existed, paste the latest `Code.gs` and use **Deploy → Manage deployments → Edit → Version: New version → Deploy** (the address stays the same); Google will ask once to allow connecting to external services.

**Admin and view-only.** The sheet script itself checks the admin password on every change, so a view-only phone can't alter anything. To score on another phone (say you're not playing), open **Shared history → Admin sign-in** on it and enter the admin password; tap **Sign out of admin** afterwards. A signed-in admin can **change the admin password** (other admin phones are signed out) or **change the group passphrase** (every view-only phone disconnects until you send the new invite link). Admin and scorer passwords need at least 6 characters. After 10 wrong admin passwords within 15 minutes, the sheet only checks one admin password every 30 seconds until things calm down, so guessing is useless but you can still sign in. Forgot the admin password? In Apps Script, open *Project Settings → Script properties*, delete `adminHash`, and the password written in the script works again.

## If a course is missing or wrong

Course data comes from [OpenStreetMap](https://www.openstreetmap.org), so coverage varies. Tap **Edit scorecard** to fix pars, stroke index, yardages, and to enter the **course rating and slope** (printed on the scorecard) — they make the handicaps accurate. Edits are saved and shared with your group.

## Files

Hosted free on GitHub Pages from the `claude/golf-scoring-app-klss73` branch of **MatthewRKennedy/golf-scorecard** (Settings → Pages); pushing to that branch updates the live app. Plain HTML/CSS/JavaScript, no build step: `index.html`, `app.css`, `js/` (`core.js` state and scoring, `osm.js` course lookup, `stats.js` history/handicaps/trends, `sync.js` Google Sheet, `share.js` scorecard picture, `recap.js` roasts, `bets.js` side bets, settle-up, undo, season and sunlight mode, `app.js` screens), `sw.js` (offline cache), `manifest.webmanifest`, icons, and `google-sheet/Code.gs`. When you change the app, bump `V` in `sw.js` so phones pick up the new version.
