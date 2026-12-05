# Golf Scorecard

A phone-friendly golf scoring app. Open it on the course and it:

- **Finds the course you're on** using your phone's GPS, and loads the scorecard (holes, pars, stroke index, yardages per tee) from OpenStreetMap.
- **Keeps score for up to 6 players** with one tap per hole: tap the number for par, `+`/`−` for anything else.
- **Totals everything automatically**: running score to par, Out / In / Total, net score and Stableford points when you enter handicaps, and putts if you turn that on.
- **Shows live GPS yardage** to the front, middle and back of the green, with a drawing of the hole, wherever the course is mapped in detail.
- **Saves your rounds** on the phone, with round history, average and best score.
- **Works offline** once opened, and installs to your home screen like a regular app.

## Install on your phone

1. Open the app's web address in **Safari** (iPhone) or **Chrome** (Android).
2. iPhone: tap **Share → Add to Home Screen**. Android: tap **⋮ → Install app** (or *Add to Home screen*).
3. Open it from the home screen and allow location when asked.

## If a course is missing or wrong

Course data comes from [OpenStreetMap](https://www.openstreetmap.org), so coverage varies. If pars or hole data are missing, tap **Edit scorecard**: your corrections are saved for that course on your phone. You can also search by name, or enter a scorecard by hand.

## Files

Plain HTML/CSS/JavaScript, no build step: `index.html`, `app.css`, `app.js`, `sw.js` (offline cache), `manifest.webmanifest` (home-screen install), and the icons. When you change the app, bump `V` in `sw.js` so phones pick up the new version.
