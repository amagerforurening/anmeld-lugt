# Anmeld lugt: setup guide

You don't need a server, so nothing to host. Two free services do the work:

| Part | Where it runs | What it does |
|---|---|---|
| `docs/` (the app) | GitHub Pages (free, HTTPS) | The page people open and add to their home screen |
| `backend/Code.gs` | Google Apps Script, in your new Google account | Saves each report in a Google Sheet and emails it |

Setup takes about 20 minutes.

---

## 1. Make the new email account

1. Create a new Gmail account just for the app, e.g. `anmeldlugt.amager@gmail.com`.
2. Every report email is sent **from this address**. Apps Script always sends from the Google account that owns the script, so the sender is the same address every time.
3. Reports are also emailed **to** this address by default. If you'd rather get them in your normal inbox, either set up forwarding in Gmail or put your own address in `OWNER_EMAIL` in `Code.gs`.

## 2. Set up the backend (Google Sheet + script)

Do all of this while logged in to the **new** account.

1. Go to <https://sheets.new>. This creates a new sheet. Name it something like "Lugtmeldinger".
2. Menu **Extensions → Apps Script**.
3. Delete what's in the editor, then paste in the whole of `backend/Code.gs`. Save (Ctrl+S).
   Then click **+ → Script** next to "Files", name it `Plume`, and paste in the whole of `backend/Plume.gs`. Save again. This file holds the outlines of Prøvestenen and the airport and the wind-plume maths; it is identical to `docs/plume.js` in the app.
   Do the same with `backend/Kommune.gs`, named `Kommune`. It holds the municipal borders and is identical to `docs/kommune.js`.
   Add one more script file the same way, name it `Email`, and paste in `backend/Email.gs`. It builds the HTML mail. The map in the mail and the street address come from Google's built-in Maps service in Apps Script, which needs no API key. When you run `testSetup` below, Google asks for one extra permission for it.
4. Optional: in `CONFIG` at the top, fill in `OWNER_EMAIL`, and check the municipalities' addresses (see section 5).
5. Select the function `testSetup` in the dropdown at the top and click **Run**.
   - Google asks for permission. Click **Review permissions**, pick the new account, then **Advanced → Go to (project name) (unsafe)** → **Allow**. The "unsafe" warning is normal for a script you wrote yourself.
   - You should get a test email, and a "Rapporter" tab with one row appears in the sheet. Delete the test row afterwards.
6. Click **Deploy → New deployment**.
   - Gear icon → **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and copy the **Web app URL** (ends in `/exec`).

> **When you change the script later:** use **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. That keeps the same URL. If you only save, the live app keeps running the old code.

## 3. Put your settings in the app

Open `docs/config.js` and fill in:

```js
ENDPOINT: "https://script.google.com/macros/s/XXXXXXXX/exec",
CONTACT_EMAIL: "anmeldlugt.amager@gmail.com",
FORWARDS_TO_KOMMUNE: false,   // true only if the municipality addresses are set in Code.gs
```

## 4. Publish on GitHub Pages (free)

The web address will include your GitHub username (`https://USERNAME.github.io/anmeld-lugt/`), so consider making a GitHub account with a neutral name for this too.

1. Create a GitHub account at <https://github.com/signup>. You can sign up with the new Gmail.
2. Click **+ → New repository**, name it `anmeld-lugt`, choose **Public** (free Pages needs a public repo), and click **Create**.
3. On the repo page, click **uploading an existing file**. Drag in the whole **`docs` folder** (the folder itself, so the files end up under `docs/`), then click **Commit changes**.
   Don't upload `backend/` or `.claude/`. They aren't needed, though `Code.gs` has nothing secret in it.
4. Go to **Settings → Pages**. Under "Build and deployment", set Source: **Deploy from a branch**, Branch: **main**, folder: **/docs** → **Save**.
5. After a minute or two the address shows at the top of that page. Open it on your phone and send a test report.

To update the app later, open the file on GitHub, click ✏️, edit, and commit. The change is live in about a minute.

Share the address as a link or a QR code (e.g. made with the QR feature in Chrome's share menu).

## 5. Sending reports to the municipality

Every report goes to the municipality its position is in (GPS or the dot on the map):

| Position | Setting in `Code.gs` | Address |
|---|---|---|
| Tårnby | `TAARNBY_EMAIL` | `miljo@taarnby.dk` |
| Dragør | `DRAGOER_EMAIL` | `miljo@taarnby.dk` (Tårnby handles environmental cases for Dragør) |
| The rest of the area | `KOMMUNE_EMAIL` | `virkmiljoe@tmf.kk.dk` (København) |

**You can only report from København, Frederiksberg, Tårnby and Dragør.** The app greys out the rest of the map, says so when you zoom out or pick a place outside, and blocks Send; the backend rejects such reports too. The outline is `COVER` in `Kommune.gs`/`kommune.js`: harbours are filled in and there is about 200 m of slack at the edge. The sea within 2 km of Prøvestenen is included, so boats can report (to København). Reports from Frederiksberg go to København.

Reports from Tårnby and Dragør where the wind points to Prøvestenen also go to København, because Prøvestenen is there. If the airport is just as likely (both "yes" or both "maybe") or more likely, they don't: that far south it is then almost certainly the airport. They use 3 recipients of the daily quota.

**Airport smell isn't sent to a municipality.** Neither København nor Tårnby is the authority for the airport. When the wind clearly points to the airport ("yes"), Prøvestenen is ruled out ("no"), "Flybrændstof" is the only smell chosen and there is no description, the report is saved, shown on the public map and mailed to the owner only. The app says so before sending and points to Miljømåler CPH. Every other report is sent as usual, because there can be other sources in the same direction. The rule is `airportOnly` in `Kommune.gs`/`kommune.js`.

Set an address to `''` to stop forwarding to that municipality, then redeploy as a new version (see the note in step 2). `testSetup` only mails the owner, never a municipality. København says it can often send an inspector within about 20 minutes if a complaint arrives while the smell is still there.

- To change the borders, edit `backend/Kommune.gs` and `docs/kommune.js` together; they must be identical.
- In `config.js`, set `FORWARDS_TO_KOMMUNE: true`. This updates the privacy text the users see.

It's a good idea to email them first and ask whether they want automatic reports.

**Contact details go to the municipality.** The form asks "Vil du have svar fra kommunen?" and promises that name, email and phone are passed on to the municipality with the report. All three are optional, and an empty form means an anonymous report. If you don't turn on automatic forwarding, forward the reports with contact details yourself, or change that text in `index.html`. If someone fills in their email, it's set as **Reply-To**, so the municipality can just press "Svar". The mail also has a "Svar borgeren" button (and "Ring op" if there's a phone number).

**Copy to the citizen:** once a valid email is typed, the switch "Send mig en kopi af mailen til kommunen" appears (on by default). The citizen then gets the same mail as Bcc, so the municipality doesn't see it went to them. Each copy counts as one more recipient against the 100 per day. To stop anyone using the form to flood someone else's inbox, one address gets at most 5 copies per 6 hours (`MAX_COPIES_PER_EMAIL_6H` in `Code.gs`); the report is still sent to the municipality after that.

**Remembered on the device:** with "Husk på denne enhed" switched on (the default), the app saves name, email and phone in the phone's own storage after a report is sent, so they're filled in next time. Nothing about it is stored on a server. "Glem mine oplysninger" deletes them.

**Quota:** a free Gmail account can send to 100 recipients per day through Apps Script. Each report uses 1 recipient, or 2 if it also goes to the municipality (3 if it goes to both Tårnby and København), so that's 100 or 50 reports per day. If the quota runs out, reports are still saved in the sheet; only the email is skipped.

---

## Browser and phone compatibility

The app uses only widely supported web features: location (`navigator.geolocation`), `fetch`, and a web app manifest. It has no frameworks and no build step.

| Platform | Use in browser | "Install" to home screen | Notes |
|---|---|---|---|
| **iPhone, Safari** | ✅ | ✅ Share → "Føj til hjemmeskærm" | Location has to be allowed for Safari in iOS Settings → Privacy → Location Services. |
| **iPhone, Chrome/Firefox/Edge** | ✅ (they all use Safari's engine on iOS) | ✅ on iOS 16.4+, via the share menu | Same behaviour as Safari. |
| **Android, Chrome** | ✅ | ✅ "Installer app" (the in-page install button also appears) | |
| **Android, Firefox** | ✅ | ✅ menu → "Installer" / "Føj til startskærm" | Some users report Firefox making a plain shortcut instead of an app window. The app works the same either way. |
| **Android, Samsung Internet / Edge** | ✅ | ✅ | |
| Old phones (roughly iOS 12 / Android 7 and up) | ✅ | ✅ | The JavaScript avoids newer syntax on purpose. The map library (Leaflet) supports all of these. |

**The "Installer" button** (top right, hidden once the app is installed) does the best thing each browser allows:

- **Chrome, Edge and Samsung Internet on Android (and desktop Chrome/Edge):** opens the browser's real install dialog. One tap.
- **iPhone/iPad (Safari, Chrome, Firefox, Edge) and Firefox on Android:** these browsers don't let a website start the install, so the button opens step-by-step instructions written for that phone, browser and iOS version (iOS 26 hides Share behind the ••• button), with an arrow pointing at the right menu where its position is predictable.
- **Inside Facebook, Instagram, Messenger and similar apps:** installing isn't possible there, so it explains how to open the page in Safari or Chrome and offers a "Kopiér link" button. This matters if you share the link in Facebook groups.
- **On a computer:** it says the app is meant for phones and offers to copy the link.

**Known weak spot: location in home-screen web apps on iPhone.** Apple developer forums have reports that location prompts sometimes don't appear, or are denied, when the app is opened from the home screen (iOS 15, and reports again after iOS 26.0.1). Opened in Safari it works reliably. Because of this, the app:

- only asks for location when the user taps "Brug min position" (iOS needs a tap before it shows the prompt),
- shows a clear message if location is denied or times out, and
- lets people **tap the map (or drag the blue dot)** to show where they are, so a report can always be sent. The email says whether the position came from GPS or was picked on the map.

Before you share the app widely, test once on an iPhone from the home screen, and once in Firefox on Android.

## What a report email looks like

Open `preview/eksempel-1-proevestenen.html` and `preview/eksempel-2-lufthavnen.html` in a browser to see two real examples. They were made by running `Code.gs` and `Email.gs` on test data; only the map tiles differ (the real mail uses a Google map).

The mail is HTML, with a plain-text version for old mail programs. From top to bottom:

1. **Header** with report number (the row in the sheet) and time received.
2. **Status strip:** red "LUGTEN VAR DER STADIG" when the smell was still there, so it's clear an inspector could still smell it; grey "Lugten er forsvundet 13.14–13.54" otherwise.
3. **Verdict box** in the source's colour: "Sandsynligvis fra Prøvestenen", "Muligvis fra Prøvestenen", "Sandsynligvis fra Lufthavnen", "Ikke fra Prøvestenen eller Lufthavnen", or "Næsten vindstille", with one sentence of explanation.
4. **Map** with the citizen, the outlines of Prøvestenen and the airport, where their air drifted, and the narrow blue cone showing where the smell most likely came from. Clicking it opens Google Maps.
5. **Facts:** smell (as tags plus the citizen's own words), strength as a bar, when, nearest street address, wind with an arrow, distances.
6. **"Åbn i Google Maps"** button and a contact box with "Svar borgeren" and "Ring op", or "Anonym melding".

Subject examples:
- `[Prøvestenen] Lugt NU 21-12 14.19 – Olie / benzin – Holmbladsgade 70` (still there)
- `[Lufthavnen] Lugtmelding 21-12 13.14 – Flybrændstof / udstødning – Amager Strandvej 400` (gone again)

The `[Prøvestenen]`, `[Prøvestenen?]`, `[Lufthavnen]` and `[Lufthavnen?]` tags make it easy to build a mail filter. If Google's map service fails, the mail is sent without the map.

## The map

- **What it shows:** the blue dot is the person reporting. Prøvestenen (magenta) and Københavns Lufthavn (gold) are drawn with their real outlines from OpenStreetMap. Each one has a plume showing where its air is drifting with the current wind. A plume starts as the full width of its source and widens only 8° on each side, fading with distance. The faint moving streaks show the wind direction. Plumes and streaks are hidden when the wind is almost calm (under 1 m/s).
- **The blue cone** starts at the person's dot and points upwind (±6°, 10 km): along that line is where the smell most likely comes from. It makes it easy to see at a glance whether it runs through Prøvestenen, the airport or something else.
- **Time of the smell:** people say when the smell started (default: now, with quick picks for 15/30/60 minutes ago or a free date/time picker, up to a week back). If they turn on "Lugten er væk igen" they also pick when it stopped. When the start is more than 10 minutes ago, the map, the verdict and the email use DMI's wind *from that moment*, not the current wind, and the app says so ("Kortet viser vinden kl. 13.30, da lugten startede"). The sheet has "Lugt startede" and "Lugt stoppede" columns ("(stadig)" if it was still there).
- **How a report is judged:** for each source, *JA* if the person is inside its plume, *Muligvis* if they're within a wider 20° margin (the wind is measured at Kastrup and wanders near the ground), otherwise *Nej*. The app shows this before sending, and the email subject gets `[Prøvestenen]`, `[Prøvestenen?]`, `[Lufthavnen]` or `[Lufthavnen?]`. There is also a "Flybrændstof" smell option, to help tell the airport apart from Prøvestenen.
- **Map tiles** come from OpenStreetMap's own tile server: free and with no key. OSM allows this for low-traffic sites as long as the "© OpenStreetMap" credit is shown (it is). If the app ever gets thousands of users a day, switch to a hosted tile provider. Only the `L.tileLayer(...)` line in `app.js` needs changing.
- **The map library** (Leaflet 1.9.4) loads from unpkg.com with an integrity hash, so a tampered file would be refused.

## The map of all reports (meldinger.html)

The front page has a map button at the top (and a link after sending) to `meldinger.html`, a public map of all reports with filters for the period and the source, a chart over time and the most common smells.

- **Three views:**
  - **Hvor kommer den fra** (the default): a heatmap of wind lines. Every report with wind draws a line upwind, the way the smell came, as a narrow cone (±7°, ±12° in light wind, 12 km long, fading with distance). The more lines pass through a place, the warmer the colour; with enough reports from different places, the warm spots point at the source. The faint lines themselves are drawn too (up to 250). Calm reports (under 1 m/s) are left out. The page shows the map only and draws no conclusions in words. The maths is in `docs/heat.js`.
  - **Hvor lugter det:** a plain heatmap of where reports were made.
  - **Alle meldinger:** one dot per ~200 m square with the count; tap for details. Reports from the last 3 hours pulse.
- **Where the data comes from:** the page asks the same Apps Script address for `?reports=1`. The script reads the sheet and returns only the time, the smell types, strength, wind, the verdict and the position **rounded to a ~200 m square**.
- **What never leaves the server:** names, e-mail, phone, the free text, the street address, the device id, the browser and suspicious (quarantined) reports. The feed is built from a fixed list of allowed fields, and every value is checked for the expected shape (a time, a number, one of the known smell types), so even if a column is added or mixed up later, contact details cannot reach the page, a browser's network log or the cache.
- **Turn it off:** set `PUBLIC_MAP: false` in `CONFIG` (the page then says the map is off). `PUBLIC_MAP_DAYS` sets how far back it goes (default 365).
- **Load:** the answer is cached for 5 minutes, so a new report can take up to 5 minutes to appear.
- **Needs the new backend:** paste the new `Code.gs` and deploy a new version (Deploy → Manage deployments → edit → New version). Until then the page says the server must be updated.

## Abuse protection

The Apps Script address in `config.js` is public by nature: the app on GitHub Pages calls it from people's phones, so anyone can find it with "View source". Hiding it in git would change nothing, so the protection is in the backend.

**Hard rules (the app shows an error):** no position, a position outside København, Frederiksberg, Tårnby and Dragør, no known smell and no text, impossible times, and more than 30 reports per 10 minutes in total.

**Hidden checks (nobody is told):** each report is scored. One strong sign or two weak ones mark it as suspicious. A suspicious report gets a normal "Tak" answer, so whoever sent it can't tell. It is **saved in the sheet but not emailed** to anyone, and no copy is sent. The "Kontrol" column says why, and "Sendt til" says "Ingen (mistænkelig – ikke sendt)". Look there now and then, in case a real report was held back.

| Sign | Strength | What it catches |
|---|---|---|
| Forged timing token, or sent less than 1.5 s after the page fetched it | strong | Scripts that skip the page |
| Page filled in under 3 seconds | strong | Bots |
| Browser says it is remote-controlled (`navigator.webdriver`) | strong | Automated browsers |
| More than 6 reports in an hour from one phone | strong | One person or script hammering it |
| The same own words from 3+ reports within an hour | strong | Copy-paste spam |
| One page load's token used more than 8 times | strong | Replaying one token |
| No token (it couldn't be fetched) | weak | A plain `curl` POST |
| No taps or key presses on the page | weak | Scripts |
| No device ID, or no browser info | weak | Hand-made requests |
| More than 8 reports from the same ~250 m square in 10 minutes | weak | Floods from one spot (weak, because neighbours may really smell it together) |

How it works: when the page opens, it fetches a signed timestamp from the script (`doGet`). The secret for signing is created automatically the first time and kept in the script's properties (**Project settings → Script properties → `TOKEN_SECRET`**). The app also keeps a random device ID on the phone and counts taps. Nothing here slows a real person down. If the token can't be fetched, the app waits at most 3.5 seconds and then sends anyway.

Apps Script never gives the script the sender's IP address, so the limits are per device and per area instead. A determined attacker can get around these checks with a real browser and new device IDs. The checks are meant to stop cheap scripts and keep the municipality's inbox clean, not to stop a determined attacker.

**Daily limits:**
- `MAX_KOMMUNE_PER_DAY` (30 for each municipality): after that, reports only go to you, with "[Ikke sendt til kommunen – dagsgrænse nået]" in the subject. That protects your credibility with the municipality if something gets through.
- `MAX_COPIES_PER_DAY` (20) and `MAX_COPIES_PER_EMAIL_6H` (5): limit copies to citizens, so nobody can use your Gmail account to send mail to strangers.

**Content:**
- Text starting with `=`, `+`, `-` or `@` is saved as plain text, so it can't run as a formula in the sheet.
- Web links are removed from the citizen's text and name in the mails. The sheet keeps the original.
- Only the app's own smell types are accepted.
- All text is escaped in the HTML mail.

**Updating:** put the app on GitHub first, then deploy the new script. The new app works with the old script. The other way round, the new script would hold back reports from the old app, because they have no token or device ID.

`testSetup()` in the editor skips the hidden checks, so your test mails still arrive.

## Data and GDPR

- The privacy note is built into the page (bottom of `index.html`). It promises deletion within 2 years, so delete old rows in the sheet now and then, or change the text.
- The wind is fetched again on the server when a report arrives, so the stored wind can't be faked from the phone.
- Spam protection: a hidden honeypot field, a cap of 30 reports per 10 minutes, and positions outside København, Frederiksberg, Tårnby and Dragør are rejected.

## Changing the plume width or the outlines

`SPREAD` (8°), `MAYBE` (20°) and the outlines are at the top of `docs/plume.js`. Copy any change into `backend/Plume.gs` too. The two files must stay identical, then redeploy the script as a new version.

## Updating the app later

`index.html` loads its files as `style.css?v=5`, `app.js?v=5` and so on. When you change any of them, raise the number (e.g. to `v=6`) in `index.html`, so phones fetch the new version instead of a cached old one.
