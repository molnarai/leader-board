# Architecture

This document explains how Leader Board works: its parts, the communication protocol, the security model and the code. It is for developers who want to change, review or reuse the app. To run an event, read the [instructor guide](instructor-guide.md).

Contents: [Overview](#1-overview) · [Components](#2-components) · [Keys and links](#3-keys-and-links) · [Protocol](#4-protocol) · [Event log and ranking](#5-event-log-and-ranking) · [Storage and backup](#6-storage-and-backup) · [Failures and recovery](#7-failures-and-recovery) · [Security](#8-security) · [Code](#9-code) · [Tests and publishing](#10-tests-and-publishing) · [Limits](#11-limits)

## 1. Overview

Leader Board has no application server. The instructor's browser is the authority for an event: it holds the data, decides what counts and publishes the result. All other devices send requests to it or display what it publishes. They exchange messages through a relay, a standard MQTT broker that sees only encrypted data.

```mermaid
flowchart LR
  pages["GitHub Pages<br/>static files only"]
  subgraph room["Devices of the event"]
    host["Instructor app<br/>admin.html<br/><b>authority</b>"]
    ta["Assistant app<br/>panel.html"]
    board["Board<br/>board.html"]
  end
  relay(["MQTT relays<br/>public or your own"])

  pages -. "HTTPS: app code" .-> room
  host <-- "signed boards, status" --> relay
  ta <-- "signed actions" --> relay
  board <-- "boards, sync requests" --> relay
  host <-. "same browser: BroadcastChannel" .-> board
```

These decisions shape everything else:

| Decision | Reason | Consequence |
|---|---|---|
| One authority, the instructor app | No conflicts to merge, and one place that decides ties and places | The board stands still while the instructor's laptop is asleep or offline |
| Relays are not trusted | Anyone can use a public or self-hosted relay without giving it data | The app encrypts, signs, repeats and orders messages itself |
| Boards contain the full state | A device that missed messages needs only the latest one | Tasks and participants are limited so that a board fits into one message |
| An append-only log | A live update, a reload and an import give the same result | Corrections are new entries. Nothing is overwritten |
| Aliases only | The app needs no real names of participants | Matching an alias to a person happens on paper or in the instructor's own files |
| Static files, no build step | Free hosting, and the published code is the source code | The browser loads plain ES modules |

## 2. Components

### Pages

| Page | Used by | Role |
|---|---|---|
| `index.html` | Everyone | Home page |
| `share/index.html` | Social media | Page with a link preview |
| `admin.html` | Instructor | Runs the `Host`, the authority of the event |
| `panel.html` | Assistants (called TA in the code) | Runs a `TaClient`: sends checks and undos |
| `board.html` | Projector and participants | Runs a `BoardClient`: displays only |

### Layers

Every app page is built from the same layers. The core has no access to the page, the network or the storage. They are passed in, which is why the whole protocol can be tested in Node.

```mermaid
block-beta
  columns 3
  admin["admin.mjs<br/>instructor"] panel["panel.mjs<br/>assistant"] board["board.mjs<br/>board"]
  host["core/host.mjs<br/>Host"] client["core/client.mjs<br/>TaClient, BoardClient"]:2
  log["core/log.mjs<br/>log and ranking"] crypto["core/crypto.mjs<br/>keys and messages"] other["core/alias, links, theme<br/>names, codes, looks"]
  transport["transport.mjs<br/>page side of the network"]:2 db["db.mjs<br/>storage"]
  worker["relay-worker.mjs<br/>MQTT in a Web Worker"] bc["BroadcastChannel<br/>same browser"] idb["IndexedDB"]
```

### Network layer

`Transport` offers the core three things: publish a message, receive a message and a tick once per second. It sends every message two ways:

- **Relay.** A Web Worker owns the MQTT connections over secure WebSockets. It runs in a worker because browsers slow down the timers of hidden pages, and the instructor often has another tab in front.
- **Same browser.** A `BroadcastChannel` connects pages of the same browser directly. A board on the instructor's laptop therefore works without any relay.

A message can arrive more than once, through two relays or both ways. `Transport` recognizes copies by the nonce in the message and passes on the first one.

| Mode | Used by | Behavior |
|---|---|---|
| `all` | Instructor | Stays connected to every relay in the list and publishes to all of them |
| `one` | Assistants, boards | Uses one relay and moves to the next if it fails or if the instructor is silent |

Because the instructor is on all relays, clients on different relays still see the same event.

## 3. Keys and Links

### Key hierarchy

Each event has a random 32-byte **session secret** and a **signing key** (ECDSA P-256). All other keys and the topic names are derived from the session secret with HKDF-SHA-256.

```mermaid
flowchart TD
  S["Session secret<br/>32 random bytes"]
  S -->|board| B["Board secret"]
  S -->|ta-topic| TT["Assistant topics<br/>lb/…/up and lb/…/down"]
  S -->|ta-key| TK["Assistant key<br/>AES-256-GCM"]
  S -->|pin-key| PK["PIN key<br/>HMAC"]
  S -->|tag-key| GK["Name tag key<br/>HMAC"]
  B -->|board-topic| BT["Board topics<br/>lb/…/board and lb/…/sync"]
  B -->|board-key| BK["Board key<br/>AES-256-GCM"]
```

The derivation works in one direction only. Someone who has the board secret can read the board, but cannot compute the session secret or read the assistants' messages.

Signing keys are separate from this hierarchy:

- **Instructor key.** Signs boards and status messages. It can be exported, because the backup file must contain it.
- **Assistant key.** Created on the phone during enrollment. The browser does not allow it to be exported.

### Links and QR codes

The enrollment code and the view-only code are links. All values are in the fragment, the part after `#`, which browsers do not send to the web server:

```
https://leader-board.molnar.ai/panel.html#lb1/ta/<event>/<secret>/<fingerprint>/<relays>
https://leader-board.molnar.ai/board.html#lb1/view/<event>/<secret>/<fingerprint>/<relays>
```

| Part | Content |
|---|---|
| `ta` or `view` | Kind of link |
| `<event>` | Event ID, 8 characters |
| `<secret>` | Session secret for `ta`, board secret for `view` |
| `<fingerprint>` | SHA-256 of the instructor's public key |
| `<relays>` | 1 to 5 relays. A default relay is shortened to its number, any other is a full address |

The page stores the values and removes the fragment from the address bar. The fingerprint is the root of trust: a client accepts a public key only if it matches the fingerprint from the code.

### Name tags

A name tag contains `lb1|<event>|<alias>|<check character>`. The check character is a weighted sum modulo 31. It detects every single wrong letter and every swap of two different neighboring letters. If a scan cannot be matched exactly, the app suggests similar aliases and never picks one silently.

With the setting **Accept only signed name tags**, a tag also carries a 12-byte HMAC made with the name tag key.

## 4. Protocol

### Message format

All messages use MQTT 3.1.1 with QoS 0 and are never retained. The payload is one sealed binary message:

```mermaid
block-beta
  columns 8
  v["Version<br/>1 byte"] n["Nonce<br/>12 bytes"] f["Flag<br/>1 byte"] s["Signature<br/>64 bytes, if signed"]:2 j["JSON<br/>variable"]:2 g["GCM tag<br/>16 bytes"]
  plain["Readable by the relay"]:2 enc["Encrypted with AES-256-GCM"]:5 auth["Integrity"]
```

The flag is 1 for signed and 0 for unsigned messages. A sealed message can have at most 64 KB.

Encryption and signature both cover the event ID and the topic, and the message type is part of the signed JSON. A valid message therefore cannot be moved to another event, topic or purpose.

### Topics

```mermaid
flowchart LR
  ta["Assistants"] -->|"lb/A/up<br/>enroll, act"| host["Instructor"]
  host -->|"lb/A/down<br/>challenge, enrolled, enroll-no, status"| ta
  view["Boards and assistants"] -->|"lb/B/sync<br/>sync"| host
  host -->|"lb/B/board<br/>board, beat, theme"| view
```

`A` and `B` stand for two different 16-byte values derived from the secrets. The relay cannot tell from a topic which event it belongs to.

### Messages

| Type | Topic | Signed by | Content |
|---|---|---|---|
| `enroll` | up | New assistant key, included in the message | Name, public key, nonce |
| `challenge` | down | Instructor | Request ID, random challenge |
| `enrolled` | down | Instructor | Request ID, assistant ID |
| `enroll-no` | down | Instructor | Request ID, reason |
| `act` | up | Assistant | Sequence number, action, time of the tap |
| `status` | down | Instructor | Last sequence number and refusals per assistant, last 30 actions |
| `board` | board | Instructor | Complete board: title, tasks, rows, settings, relays, theme hash |
| `beat` | board | Instructor | Sign of life with the current version |
| `theme` | board | Instructor | Colors and logos |
| `sync` | sync | Nobody | Request for the current board and, if needed, the theme |

A `sync` is unsigned because viewers have no keys of their own. It can only make the instructor app repeat its state, at most once per second.

### Enrollment

The PIN proves that the key the instructor approves belongs to the phone of the person in front of them.

```mermaid
sequenceDiagram
  actor I as Instructor
  participant H as Instructor app
  participant P as Assistant's phone
  actor T as Assistant
  I->>H: Show Code (open for 5 minutes)
  T->>P: Scan the code, enter a name
  P->>P: Create a key pair and a nonce
  P->>H: enroll (name, public key, nonce)
  Note over H: The request is fixed.<br/>Only now is the challenge chosen.
  H->>P: challenge (16 random bytes)
  P->>P: PIN = HMAC(PIN key, public key, nonce, challenge)
  P-->>T: Show the 6 digits
  T-->>I: Read the PIN aloud
  I->>H: Type the PIN
  alt PIN matches
    H->>H: Save the public key as assistant a1, a2, …
    H->>P: enrolled
  else PIN is wrong
    H->>P: enroll-no, and the request is discarded
  end
```

The order matters. If the challenge were known earlier, an attacker could try keys until one gives the same six digits. A wrong PIN ends the request, so guessing does not work either.

```mermaid
stateDiagram-v2
  [*] --> new: code scanned
  new --> requesting: name entered
  requesting --> pin: challenge
  pin --> enrolled: enrolled
  requesting --> refused: enroll-no
  pin --> refused: enroll-no
  refused --> requesting: try again
  enrolled --> revoked: removed by the instructor
  revoked --> [*]
```

### Checking off a task

MQTT delivers at QoS 0, so messages can be lost, repeated or late. Each phone therefore numbers its actions and keeps them in a queue until the instructor app confirms them.

```mermaid
sequenceDiagram
  participant P as Assistant's phone
  participant H as Instructor app
  participant B as Board
  P->>P: Save the action in the queue, show it as pending
  P-xH: act 7 (lost)
  Note over P: No confirmation within 3 seconds
  P->>H: act 7
  H->>H: Verify, judge, write to the log, save
  par
    H->>P: status (last = 7)
    P->>P: Remove action 7 from the queue
  and
    H->>B: board (new version)
    B->>B: Verify and display
  end
```

Rules for the sequence number `seq`:

- Every `act` also contains `base`, the lowest number still in the queue of the phone.
- The instructor app accepts an action only if `seq` is the next number, or equals `base` if the phone has already moved past it. This keeps the order and ignores repeated messages.
- `base` also allows the event to continue from an older backup, where the instructor app remembers a lower number than the phone does.
- `status` confirms everything up to `last` and lists refusals, for example an undo that came too late.
- A phone repeats up to 20 waiting actions every 3 seconds.

### Publishing boards

The instructor app sends at most one update per second, however many actions arrive. A client replaces its board only if the new one has a higher epoch, or the same epoch and a higher version.

- **Version** increases with every board. It follows the clock of the instructor's laptop.
- **Epoch** increases when an event file is opened on a device. See [moving to another laptop](#moving-to-another-laptop).

Board rows are compact: `[alias, tasks, rank, place, tied]`. Each finished task is one character in base 36, so `"125a"` means tasks 1, 2, 5 and 10.

A theme can be large because of its logos, so it travels separately. The board contains only its hash. A client that does not have the matching theme asks for it.

### Timing

| Event | Time |
|---|---|
| Shortest time between two updates | 1 s |
| Heartbeat if there was no update | 15 s |
| Repeating unconfirmed actions or an enrollment | 3 s |
| Repeating a sync request | 4 s |
| Silence after which a client counts the instructor as unreachable and tries the next relay | 40 s |
| Shortest time between two theme messages | 5 s |
| Enrollment stays open | 5 min |

## 5. Event Log and Ranking

### Log

The log is the only source of truth for results. Entries are numbered without gaps, and their times strictly increase.

| Entry | Meaning |
|---|---|
| `check`, `undo` | A task was checked or undone, by whom and when |
| `tasks` | Number of tasks set or changed |
| `window` | Time window for shared places |
| `void` | Earlier actions of one assistant stop counting |
| `award-revoke` | A podium place was taken back |
| `like` | Someone liked the app |

The current state is the result of applying all entries in order. An accepted action of an assistant is stored with its signed original, so it can be checked later.

### Judging an action

```mermaid
flowchart TD
  A["Action arrives"] --> B{"Signature valid,<br/>assistant not removed,<br/>expected number?"}
  B -- no --> X["Ignore"]
  B -- yes --> C{"Participant and<br/>task exist?"}
  C -- no --> R["Refuse with a reason"]
  C -- yes --> D{"Check or undo?"}
  D -- check --> E{"Already checked?"}
  E -- yes --> S["Confirm, no new entry"]
  E -- no --> L["Write to the log"]
  D -- undo --> F{"Checked, and tapped<br/>within the undo time?"}
  F -- no --> R
  F -- yes --> L
```

The undo time is 10 minutes by default and does not apply to the instructor. It uses the time of the tap, corrected for the difference between the clocks, so a slow connection does not cost an assistant the undo. An action that arrives more than 2 minutes after the tap is marked as late.

Finishing times use the time of arrival at the instructor app, not the time of the tap. A phone therefore cannot claim an earlier finish.

### Places and ranks

A participant who completes all tasks can receive a place:

1. If the time window of the place opened last is still running, the participant shares that place. The window starts with the first holder and lasts one minute by default.
2. Otherwise the participant gets the next free place, up to 3rd. Shared places use up the following ones: 1, 1, 3.
3. A place stays until the instructor revokes it, even if a check is undone later.

The board sorts by finished tasks, then by place, then by finishing time. Participants with the same number of finished tasks share a rank until they have finished everything.

## 6. Storage and Backup

Each browser stores its data in an IndexedDB database named `leader-board`:

```mermaid
erDiagram
  events ||--o{ log : "has entries"
  themes |o--o{ events : "is used by"
  events {
    string id PK
    string title
    list tasks
    list aliases
    bytes secret "session secret"
    key jwk "instructor key"
    map tas "assistants: name, key, last number"
    int epoch
    int ver
  }
  log {
    string ev PK "event ID"
    int n PK "entry number"
    int ts
    string k "kind of entry"
  }
  themes {
    string id PK
    string name
    string colors
    string logos
  }
  phone {
    string id PK "event ID"
    key privateKey "not exportable"
    list queue "unconfirmed actions"
    object board "last board"
  }
  views {
    string id PK "event ID"
    bytes secret "board secret"
    object board "last board"
  }
```

`events`, `log` and `themes` are used on the instructor's laptop, `phone` on assistants' phones and `views` on displays. Phones and displays keep the last board, so they show it immediately after a reload.

The instructor app writes the event and its new log entries in one transaction, and only then sends the confirmation. A confirmed action therefore survives a crash of the browser.

**Backup.** The event file contains the event with its keys, the whole log and the theme. It is encrypted with AES-256-GCM. The key comes from the passphrase through PBKDF2-SHA-256 with 600,000 iterations. Before an event file is used, the app replays its log and checks that its keys belong together.

## 7. Failures and Recovery

| Failure | What happens |
|---|---|
| A message is lost | Actions are repeated until confirmed. A lost board is replaced by the next one, or requested after the next heartbeat |
| A relay fails | The instructor app continues with the others. Clients move to the next relay |
| All relays fail | Phones keep their queue. A board in the instructor's browser keeps running |
| The laptop sleeps | The board stands still. After waking, the worker opens new connections, and waiting actions arrive |
| A phone is reloaded | Enrollment and queue are stored. The app continues where it was |
| Event opened in a second tab | A browser lock allows one instructor tab per event. For assistants, the newest tab takes over |
| The laptop fails | The event continues from its backup file on another laptop |

### Moving to another laptop

```mermaid
sequenceDiagram
  participant A as Old laptop (epoch 1)
  participant C as Phones and boards
  participant B as New laptop
  B->>B: Open the event file, epoch becomes 2
  B->>C: board (epoch 2, same instructor key)
  C->>C: Higher epoch: accept
  B->>A: board (epoch 2)
  A->>A: Higher epoch: become read-only
  A--xC: Older boards would be ignored
```

Assistants do not enroll again, because the file contains their public keys. Checks that were confirmed after the file was saved are missing.

Open an event file on one laptop only. Two laptops that open the same file get the same epoch, and neither stops the other.

## 8. Security

### Who can do what

| | Relay | View-only code | Assistants' code | Enrolled assistant | Instructor |
|---|:-:|:-:|:-:|:-:|:-:|
| See traffic and internet addresses | yes | | | | |
| Read the board | | yes | yes | yes | yes |
| Read assistants' messages | | | yes | yes | yes |
| Check and undo tasks | | | | yes | yes |
| Publish a board, approve assistants | | | | | yes |

The column "Assistants' code" is someone who has the code, for example from a photo, but was not approved with a PIN.

### Threats and measures

| Threat | Measure |
|---|---|
| The relay reads or changes messages | AES-256-GCM with keys the relay never receives |
| A viewer or assistant sends a false board | Clients accept only boards signed with the key from the code |
| Someone checks off tasks without approval | Every action is signed, and the key must have been approved with a PIN |
| An assistant acts as another one | Each phone has its own key |
| Old messages are sent again | Sequence numbers for actions, epoch and version for boards |
| A participant makes their own name tag | Optional signed name tags |
| A theme contains code or huge images | Only known fields, hex colors, and PNG or JPEG up to 20 KB per logo |
| Foreign code in the page | A strict content security policy, no inline code, and vendored libraries with recorded checksums |

### What is not covered

- **Availability.** A relay can drop or delay messages. Anyone with a code can send junk to its topics. This can slow an event down but not change it.
- **Removed assistants.** Their actions are refused at once, but they keep the session secret. They could still read messages of the event with their own software. The secret does not change during an event.
- **Signed name tags.** The name tag key comes from the session secret, so they protect against participants, not against someone who has the assistants' code.
- **The instructor's laptop.** Whoever has access to the browser profile controls the event. Its keys are not encrypted there.
- **The website.** Users trust the code that `leader-board.molnar.ai` delivers, as with any web app.
- **Relay connections and the content security policy.** The policy is set in the pages, because GitHub Pages does not allow custom headers. It does not apply to the relay worker, which connects to any relay address that the app accepts.

## 9. Code

There is no framework and no build step. The code is plain JavaScript in ES modules, except for two small classic scripts that must run early.

```
public/
├── index.html, admin.html, panel.html, board.html, share/
└── assets/
    ├── css/                 tokens.css defines all colors and fonts
    ├── js/
    │   ├── admin.mjs        instructor app
    │   ├── panel.mjs        assistant app
    │   ├── board.mjs        board display
    │   ├── transport.mjs    page side of the network
    │   ├── relay-worker.mjs MQTT connections
    │   ├── db.mjs           IndexedDB
    │   ├── scanner.mjs      camera and QR reading
    │   ├── tags.mjs         name tags, Word and CSV export
    │   ├── themes.mjs, theme-ui.mjs, ui.mjs, theme.js, paging.js
    │   └── core/            logic without page access
    └── vendor/              pinned libraries
```

| Core module | Task |
|---|---|
| `host.mjs` | `Host`: receives, judges, saves and publishes. Creates and imports events |
| `client.mjs` | `BoardClient` and its extension `TaClient` with enrollment and queue |
| `log.mjs` | Log entries, state, places and ranks |
| `crypto.mjs` | Key derivation, sealed messages, signatures, PIN, backup encryption |
| `alias.mjs` | Aliases, check character, matching of scanned tags |
| `links.mjs` | Codes and relay addresses |
| `theme.mjs` | Validation of themes and readable colors |
| `docx.mjs`, `qr.mjs` | Word file and QR codes |
| `bytes.mjs`, `passphrase.mjs` | Helpers and passphrase rules |

`Host` and the clients process one job at a time from a queue. Messages are judged strictly in the order of arrival, and no two changes overlap.

### Libraries

| Library | Used for |
|---|---|
| MQTT.js | Relay connections |
| qrcode-generator | Making QR codes |
| jsQR | Reading QR codes if the browser has no reader of its own |
| Syncopate | Display font |

`tools/fetch-vendor.sh` downloads them, and `public/assets/vendor/VERSIONS.txt` lists versions, licenses and checksums. All cryptography comes from the browser's WebCrypto.

### Where to change what

| Change | Start in |
|---|---|
| A new kind of assistant action | `judge` and `apply` in `core/log.mjs` |
| A new event setting | `createEvent` and `update` in `core/host.mjs`, then the form in `admin.html` |
| Ranking rules | `award` and `standings` in `core/log.mjs` |
| A new message type | `receive` in `core/host.mjs` or `core/client.mjs` |

Old event files and logs must stay readable. An older event without a newer setting gets a default, as `Host.start` does for the time window. If you change the message format, increase the version byte.

## 10. Tests and Publishing

| Tests | What they cover |
|---|---|
| `tests/unit/test_core.mjs` | Cryptography, aliases, log, ranking, themes |
| `tests/unit/test_protocol.mjs` | Several devices with a simulated relay: forged messages, 40% message loss, relay failure, wrong clocks, change of laptop |
| `tests/unit/test_docx.mjs`, `test_paging.js` | Word export and page layout |
| `tests/unit/test_site.js` | Links, share page, security policy, contrast, library checksums |
| `tests/e2e/app.test.mjs` | Complete sessions in headless Chrome with a small local relay |
| `tests/e2e/hidden-tab.mjs`, `tests/load/load.mjs` | Run by hand: hidden instructor tab, 200 participants |

```mermaid
flowchart LR
  push["Push to main"] --> unit["Unit tests"] & e2e["Browser tests"]
  unit & e2e -->|both pass| publish["Upload public/"]
  publish --> site["GitHub Pages<br/>leader-board.molnar.ai"]
```

Pull requests run the tests but do not publish.

## 11. Limits

| Limit | Value | Reason |
|---|---|---|
| Tasks | 35 | One base-36 character per task |
| Participants | 400 | Distinct aliases, and a board that fits into one message |
| Message size | 64 KB | The relay kit accepts up to 80 KB |
| Relays per event | 1 to 5 | |
| Podium places | 3 | |
| Logo | 20 KB | Must fit into one message |

A load test with 200 participants, 10 assistants and 30 tasks used about 10 KB per second. See [Capacity](../relay/README.md#capacity).

To run your own relay, see the [local relay guide](local-relay-guide.md) for a computer in your network, or [Your Own Relay](../relay/README.md) for a server.
