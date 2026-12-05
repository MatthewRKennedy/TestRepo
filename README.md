# Golf Scorecard

A phone-friendly golf scoring app. Open it on the course and it:

- **Finds the course you're on** using your phone's GPS, and loads the scorecard (holes, pars, stroke index, yardages per tee) from OpenStreetMap.
- **Keeps score for up to 6 players** with one tap per hole: tap the number for par, `+`/`−` for anything else.
- **Totals everything automatically**: running score to par, Out / In / Total, net score and Stableford points when you enter handicaps, and putts if you turn that on.
- **Runs your skins game**: lowest score wins the hole (gross or net), ties carry over (or drop), automatic birdie/eagle bonus skins, and a one-tap **+ Skin** on every player for sandies, greenies, chip-ins or anything your group plays. End-of-round totals show skins per player, hole by hole, and an optional dollar settlement.
- **Shows live GPS yardage** to the front, middle and back of the green, with a drawing of the hole, wherever the course is mapped in detail.
- **Saves your rounds** on the phone, with round history, average and best score.
- **Works offline** once opened, and installs to your home screen like a regular app.

## Install on your phone

**Samsung Galaxy / Android (Chrome):** open the app's address, then tap the **Install app on this phone** button on the home screen (or ⋮ → *Add to home screen* → *Install*).
**Samsung Internet:** tap ≡ → *Add page to* → *Home screen*.
**iPhone (Safari):** tap Share → *Add to Home Screen*.

Then open **Scorecard** from your home screen and tap **Allow** when it asks for your location.

## If a course is missing or wrong

Course data comes from [OpenStreetMap](https://www.openstreetmap.org), so coverage varies. If pars or hole data are missing, tap **Edit scorecard**: your corrections are saved for that course on your phone. You can also search by name, or enter a scorecard by hand.

## Files

Plain HTML/CSS/JavaScript, no build step: `index.html`, `app.css`, `app.js`, `sw.js` (offline cache), `manifest.webmanifest` (home-screen install), and the icons. When you change the app, bump `V` in `sw.js` so phones pick up the new version.
