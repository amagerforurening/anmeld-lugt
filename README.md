<img src="docs/icons/icon-192.png" width="72" align="left" alt="">

# Anmeld lugt

A free web app for people on Amager (Copenhagen) to report bad smells, and to see straight away whether the wind came from **Prøvestenen**, the oil and fuel harbour, or from **Copenhagen Airport**. Each report is saved in a Google Sheet and emailed to the local municipality (København, or Tårnby for reports from Tårnby and Dragør) as a clear, visual report, so an inspector can react while the smell is still there.

The app is in Danish. It is a citizen initiative and is not run by Københavns Kommune.

<br clear="left">

## The app

| Where are you? | The wind's verdict | What does it smell like? |
|:---:|:---:|:---:|
| <img src="screenshots/app-start.jpg" width="240" alt="Start screen with map of Amager, Prøvestenen and the airport, and the live wind"> | <img src="screenshots/app-verdict.jpg" width="240" alt="Verdict: the wind blows from Prøvestenen towards you"> | <img src="screenshots/app-form.jpg" width="240" alt="Form with start time, smell types, description and strength"> |
| Live wind from DMI. The coloured areas show where air from Prøvestenen and the airport is drifting right now. | Share your position or tap the map. The blue cone shows where the smell most likely came from. | When it started, what it smells like, in your own words, and how strong it is. Pick "Lugten er væk igen" to add when it stopped. |

| Answer from the municipality | Sent | Dark mode |
|:---:|:---:|:---:|
| <img src="screenshots/app-contact.jpg" width="240" alt="Optional contact details, copy to me, remember on this phone"> | <img src="screenshots/app-sent.jpg" width="240" alt="Confirmation with button to call the municipality"> | <img src="screenshots/app-dark-airport.jpg" width="240" alt="Dark mode, the wind blows from the airport"> |
| Name, email and phone are optional and are passed on to the municipality so it can reply. You can get a copy of the report, and the phone can remember your details. | A confirmation, plus the municipality's phone number for when the smell is still there. | The airport is shown as well, because its smell is often mistaken for Prøvestenen's. |

On phones the map fills the screen and the panel is a sheet: drag it down for a bigger map, or up to fill in the report.

The app works on iPhone (Safari, Chrome, Firefox) and Android (Chrome, Firefox, Samsung Internet). It can be installed on the home screen, and the "Installer" button shows the right steps for each browser.

## The email to the municipality

| Smell still there, from Prøvestenen | Gone again, from the airport, anonymous |
|:---:|:---:|
| <img src="screenshots/email-provestenen.jpg" width="400" alt="HTML email: smell still there, probably from Prøvestenen, with map, facts and reply buttons"> | <img src="screenshots/email-lufthavnen.jpg" width="400" alt="HTML email: smell gone, probably from the airport, anonymous"> |

From top to bottom:

- **A status strip**, red when the smell was still there, so it is clear an inspector could still smell it.
- **The verdict** in the source's colour, for example "Sandsynligvis fra Prøvestenen".
- **A map** of the citizen, the two sources, where their air drifted, and the cone.
- **The facts:** smell, strength, time, street address, wind in degrees, and distances.
- **Reply buttons:** "Svar borgeren" and "Ring op", which only appear when the citizen left contact details.

The subject line carries tags such as `[Prøvestenen]` and `[Lufthavnen?]`, so the reports are easy to filter.

The two screenshots above are made from the real email code with test data; only their map tiles come from OpenStreetMap. In the sent email, the map is a Google map:

<img src="screenshots/email-google-map.png" width="400" alt="The Google map as it appears in a real email">

## How it works

```
Phone (PWA on GitHub Pages)  ──POST──▶  Google Apps Script  ──▶  Google Sheet
        │                                      │
        └── live wind from DMI                 ├── fetches the wind from DMI again (it can't be faked)
                                               └── HTML email to the municipality (+ copy to the citizen)
```

- **Wind:** DMI's open data API, station 06180 Københavns Lufthavn. No API key is needed. If the smell started earlier, the wind from that moment is used.
- **Did it come from Prøvestenen?** Each source's real outline (from OpenStreetMap) is swept downwind in a narrow band. The band is ±8° wide and counts as "yes"; ±20° counts as "maybe". Below 1 m/s the app doesn't judge the source, because the direction means little in near-calm. The same geometry runs in the app (`docs/plume.js`) and on the server (`backend/Plume.gs`).
- **Everything is free:** GitHub Pages, a Google Sheet and Apps Script on a dedicated Gmail account, which can send 100 emails a day.

## Files

| Path | What it is |
|---|---|
| `docs/` | The app, served by GitHub Pages: `index.html`, `app.js`, `style.css`, `plume.js`, `kommune.js` (which municipality a position is in), `tiles.js` (the muted background map), `qr.js` (a small built-in QR code generator), `meldinger.html/.js/.css` (the map of all reports) and `heat.js` (its heatmaps, including one of the reports' wind lines), the service worker, the manifest and the icons |
| `docs/config.js` | Settings: the Apps Script address, the contact email, and whether reports are forwarded to the municipality |
| `backend/Code.gs` | Apps Script: receives reports, checks them, saves them in the sheet and sends the email |
| `backend/Email.gs` | Apps Script: the HTML email and its map |
| `backend/Plume.gs` | The outlines and plume geometry; a copy of `docs/plume.js` |
| `backend/Kommune.gs` | The borders of Tårnby and Dragør, and the area you can report from; a copy of `docs/kommune.js` |
| `preview/` | Example emails you can open in a browser |
| `screenshots/` | The images in this README |
| `SETUP.md` | The step-by-step setup guide |

## Setting it up

See **[SETUP.md](SETUP.md)**: create the email account and the Google Sheet, paste in the three script files, deploy it as a web app, fill in `docs/config.js`, and turn on GitHub Pages (main branch, `/docs` folder).

To try the app locally:

```
python -m http.server 8765 --directory docs
```

Then open http://localhost:8765. Location only works on `localhost` or over HTTPS.

## Privacy

There are no cookies, ads or cross-site tracking. A report contains the time, position, smell, strength and wind. Contact details are optional, are only sent if the citizen types them, and go to the municipality so it can reply. "Husk på denne telefon" keeps them only on the citizen's own phone. The Apps Script address is public by design, because the page calls it from people's phones, so the protection lives in the backend. Hidden checks (a signed timing token, how fast the form was sent, taps, a random device ID, repeated text) quietly hold back automated reports: they are saved but never emailed. There are also per-device and daily limits, formula escaping in the sheet, and links are removed from the mails. See "Abuse protection" in [SETUP.md](SETUP.md). See the privacy note in the app and the GDPR section of [SETUP.md](SETUP.md).

The public map of reports (`meldinger.html`) gets only the time, smell types, strength, wind, the verdict and a position rounded to about 200 m. Names, contact details, the free text and addresses never leave the server.

Map data © OpenStreetMap contributors. Wind data © DMI.
