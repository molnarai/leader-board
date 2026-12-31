# Leader Board

A live leader board for classes and workshops, at https://leaderboard.molnar.ai.

An instructor sets up an event on a laptop. Teaching assistants check off finished tasks on their phones, and the board on the projector updates. There is no application server: devices exchange encrypted, signed messages through a public or self-hosted MQTT relay. Participants appear only by alias.

<img src="docs/img/board.png" width="800" alt="The board on the projector, with three winners at the top and nine more participants below">

**Status: first release.** All pages work and pass automated tests in Chrome. Tests with iPhones and Android phones, printed tags and the mail merge in Word are still open.

## How It Works

**1. The instructor sets up the event** and prints name tags with an alias and a QR code. Assistants join with their own phones after the instructor approves them with a PIN.

<img src="docs/img/instructor-assistants.png" width="720" alt="The instructor app with the QR code for assistants and an assistant waiting for approval">

**2. Assistants check off finished tasks.** They scan the name tag or search for the alias, then tap the task.

<img src="docs/img/assistant-scan.png" width="240" alt="The phone's camera view with a name tag">
<img src="docs/img/assistant-scanned.png" width="240" alt="The scanned participant with five task buttons">
<img src="docs/img/assistant-search.png" width="240" alt="A search for otter that finds two participants">

**3. The board updates** about a second later. The first three to finish everything take 1st, 2nd and 3rd place.

## Documents

- [Instructor guide](docs/instructor-guide.md): set up and run an event
- [Assistant guide](docs/assistant-guide.md): check off tasks on a phone
- [Local relay guide](docs/local-relay-guide.md): run the message server on a computer in your own network
- [Your own relay](relay/README.md): run the message server on a public server
- [Architecture](docs/architecture.md): how the app works, the communication protocol, security and code

## Development

There is no build step. Serve `public/` with any static web server:

```bash
python3 -m http.server 8000 --directory public
node --test tests/unit/*.*js              # logic, protocol, static files
node --test tests/e2e/app.test.mjs   # the whole app in headless Chrome
```

The browser test needs Node 22 and Chrome. It uses its own small relay and blocks all other network access. Two slower tests are run by hand: `tests/e2e/hidden-tab.mjs` (16 minutes, the instructor app in a hidden tab) and `tests/load/load.mjs` (200 participants, [on your own relay](relay/README.md#capacity)). **Never run automated tests against public relays.**

| Path | Content |
|---|---|
| `public/` | The site, published as it is |
| `public/assets/js/core/` | Logic without page access, tested in Node |
| `public/assets/css/tokens.css` | All colors and fonts |
| `public/assets/vendor/` | Pinned libraries, downloaded by `tools/fetch-vendor.sh` |
| `relay/` | Kit for a self-hosted relay |
| `docs/img/` | Pictures in the guides, made by `tools/screenshots.mjs`. Run it again when the app looks different |
| `tests/unit/`, `tests/e2e/` | Tests, run before every publish |

Every push to `main` runs the tests and publishes the site with GitHub Pages.

For posts, share <https://leaderboard.molnar.ai/share/>: a short page with a preview picture. The page is `public/share/index.html`, the picture `public/assets/img/share.png`.

## License

MIT. The libraries in `public/assets/vendor/` have their own licenses, listed in `VERSIONS.txt` there. Logos are not covered by the MIT license.
