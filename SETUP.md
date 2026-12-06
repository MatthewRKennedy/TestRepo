# Golf Scorecard: setup guide

Everything you need to get the app online, onto your phone, and onto your group's phones. Parts 1, 2 and 4 are one-time jobs; do them on a computer if you can (GitHub and Google both have fiddly menus on a phone).

**The app's address, once Parts 1 and 2 are done:**
**https://matthewrkennedy.github.io/golf-scorecard/**

---

## Part 1. Rename the GitHub repository (1 minute)

1. Go to **https://github.com/MatthewRKennedy/TestRepo** and sign in.
2. Click **Settings** (the tab with the gear, top right of the repository; on a narrow screen it's under **⋯**).
3. You land on **General**. In **Repository name**, type `golf-scorecard`.
4. Click **Rename**.

GitHub forwards the old address of the code to the new one, but **not** the website, so do Part 2 next.

## Part 2. Turn on the website (GitHub Pages, 3 minutes)

1. In the repository (now **https://github.com/MatthewRKennedy/golf-scorecard**), click **Settings → Pages** (left menu, under *Code and automation*).
2. Under **Build and deployment → Source**, choose **Deploy from a branch**.
3. Under **Branch**, choose **`claude/golf-scoring-app-klss73`** and folder **`/ (root)`**, then **Save**.
4. Wait a minute or two and refresh the page. When it says **"Your site is live at https://matthewrkennedy.github.io/golf-scorecard/"**, it's up. Click **Visit site** to check.
5. Optional, so the link shows on the repository's front page: go back to the repository's **Code** tab, click the **⚙** next to **About**, tick **Use your GitHub Pages website**, and **Save changes**.

The repository must stay **Public** for free GitHub Pages. That's safe: the code contains no passwords or keys. Your passphrase and admin password only ever go into *your copy* of the script in your Google Sheet, and the roast API keys are stored inside that script, never in GitHub or on phones.

Every time the app is updated on that branch, the site updates by itself within a few minutes, and phones pick up the new version the next time the app is opened.

## Part 3. Install it on your Samsung Galaxy (2 minutes)

1. Open **Chrome** and go to **https://matthewrkennedy.github.io/golf-scorecard/**
2. Tap **Install app on this phone** on the home screen of the app (or Chrome's **⋮** menu → **Add to home screen** → **Install**).
   *Samsung Internet instead of Chrome:* **≡** → **Add page to** → **Home screen**.
3. Open **Scorecard** from your home screen (green icon with a yellow flag).
4. When it asks for your location, tap **While using the app**, and leave **Precise** on. That's how it finds the course and knows which hole you're on.

The app works with no signal on the course once it's been opened once with a signal.

## Part 4. Set up your group's shared history (5 minutes, on a computer)

You only need this if you want everyone's phones to see the same rounds, handicaps, trends and roasts. Without it, the app keeps everything on your phone.

1. Go to **sheets.new** to create a Google Sheet. Name it, say, *Golf rounds*.
2. **Extensions → Apps Script**. Delete the code that's there.
3. Paste in the script: open **https://github.com/MatthewRKennedy/golf-scorecard/blob/claude/golf-scoring-app-klss73/google-sheet/Code.gs**, click the **Copy raw file** button (two overlapping squares), and paste. (Or, in the app: **Shared history → Copy the script**.)
4. Near the top of the script:
   - change `change-this-passphrase` to a **group passphrase** (everyone uses it to view; it goes inside the invite link), and
   - change `change-this-admin-password` to **your admin password** (for keeping score and changing things; at least 6 characters; don't share it).
   Then click the **💾 Save** icon.
5. Click **Deploy → New deployment**. Click the **⚙** next to *Select type* → **Web app**.
   - *Execute as:* **Me**
   - *Who has access:* **Anyone** (the script still checks the passphrase and password on every request)
   - Click **Deploy**.
6. Google asks for permission: **Authorize access** → choose your account → if you see **"Google hasn't verified this app"**, click **Advanced → Go to (your project name) (unsafe)** → **Allow**. (It's "unverified" only because it's your own script, not a published one.)
7. Copy the **Web app URL** (it ends in `/exec`).
8. On your phone, open the app → **Shared history** → paste the **Web app URL**, the **group passphrase** and your **admin password** → **Connect**.

**Optional: AI-written, AI-voiced roasts.** In the app: **Shared history → Admin → Round roast keys**. Paste an Anthropic API key (console.anthropic.com → API keys; about 3¢ a roast) and an ElevenLabs API key (elevenlabs.io → Developers → API keys; the free plan covers a few roasts a month). Without them you get the built-in joke book read by the phone's voice.

**Updating the script later** (when the app's `Code.gs` changes): paste the new version over the old one in Apps Script, put the same passphrase and admin password back in near the top (if you've changed either in the app since, the app's newer one still applies), save, then **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. The Web app URL stays the same, so nobody needs a new link.

## Part 5. Give the app to your group

**Just the app** (no shared history): send them **https://matthewrkennedy.github.io/golf-scorecard/** and the install steps below.

**The app plus your group's history** (what you usually want):

1. In the app, open **Shared history → Share invite link** and pick Messages, WhatsApp or wherever your group chats.
2. The invite link opens the app already connected to your sheet, **view-only**: they see every round, handicap, trend and roast, but can't change anything. It does **not** contain your admin password.

A message you can send with it (paste the invite link where it says):

> Here's our golf scorecard app with all our rounds, handicaps and roasts.
> 1. Tap this link: **(invite link)** and tap **Join**.
> 2. Put it on your home screen.
>    Android: in Chrome tap **⋮ → Add to home screen → Install**.
>    iPhone: in Safari tap **Share (□↑) → Add to Home Screen → Add**.
> 3. Open **Scorecard** from your home screen. If it says *Not set up*, tap **Shared history** and paste this whole message into **Got an invite link?** → **Join**.

Step 3 matters on iPhones: an app added to the home screen keeps its own storage, separate from Safari, so it may need the link pasted once more. The same happens on Android if the link opened in a different browser from the one the app was installed with.

**Someone else keeping score?** Two options, both under **Shared history → Admin**:
- **Scorer password**: they can keep score and edit rounds but can't change passwords or keys. You can remove it any time.
- Or they sign in with the admin password on their phone, and sign out afterwards.

**Invite link went to the wrong person?** **Shared history → Admin → Change group passphrase**. Every view-only phone disconnects until you send the new invite link.

---

### If you'd already installed it from an older address

If you or anyone installed the app from `https://matthewrkennedy.github.io/TestRepo/`, that address stops working after the rename. Install it again from the new address (Part 3) and delete the old icon. Rounds saved on the phone carry over, because both addresses are on the same `matthewrkennedy.github.io` site. Invite links sent before the rename point to the old address, so send your group a new one (Part 5).

### Troubleshooting

- **The site shows 404:** Pages takes a few minutes after Part 2. Check **Settings → Pages** shows the branch `claude/golf-scoring-app-klss73` and folder `/ (root)`, and that the address ends in `/golf-scorecard/` (lowercase, with the slash).
- **No "Install" option in Chrome:** make sure the address starts with `https://`, reload once, then try **⋮ → Add to home screen** again.
- **It can't find the course:** check location is allowed (Android **Settings → Apps → Chrome → Permissions → Location → Allow only while using the app**), or search the course by name from the start screen.
- **"Not synced: wrong group passphrase":** the passphrase was changed; ask the admin for a new invite link.
- **"Update the Google Sheet script to the latest version":** do *Updating the script later* in Part 4.
