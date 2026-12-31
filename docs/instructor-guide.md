# Instructor Guide

This guide takes you from an empty browser to a running event. Plan about 20 minutes for your first setup, and try it once with your own phone and projector before the real event.

You need a laptop with a current browser, a projector, a printer for the name tags, and at least one assistant with a phone. You can also be your own assistant.

## Before the Event

The setup at a glance. The numbers match the sections below.

```mermaid
flowchart TD
  create["<b>1. Create the event</b><br/>title, tasks, participants"] --> test{"<b>2. Test</b><br/>Does a relay work?"}
  test -- no --> fix["Try another network<br/>or run your own relay"]
  fix --> test
  test -- yes --> look["<b>3. Logo and colors</b><br/>optional"]
  look --> names{"Names printed<br/>on the tags?"}
  names -- "no, written by hand" --> print["<b>4. Print Tags</b>"]
  names -- yes --> word["<b>4. Word mail merge</b><br/>with your list of names"]
  print --> save["<b>5. Save a copy</b><br/>with a passphrase"]
  word --> save
  save --> ready(["Ready for the event"])
```

### 1. Create the event

Open https://leader-board.molnar.ai/admin.html, enter a title, the number of tasks and the number of participants, and choose **Create Event**. An event can have up to 35 tasks and 400 participants.

<img src="img/instructor-new-event.png" width="720" alt="The New Event form with title, number of tasks and number of participants">

On the **Event** tab, replace the task names with your own, one per line. Short labels fit best on the board. Then choose **Save**.

<img src="img/instructor-event.png" width="720" alt="The Event tab with the title and five task names, one per line">

The event exists only in this browser on this laptop. Do not use a private window, because its data is gone when you close it.

### 2. Test the connection

On the **Event** tab under **Relays**, choose **Test**, ideally in the room and network of the event. Relays are the servers that pass encrypted messages between the laptop, the phones and the board. If none works, the network may block them: try another network, or run your own relay, [in the room](local-relay-guide.md) or [on a server](../relay/README.md).

Decide on the relays before you add assistants, because the codes they scan contain the addresses.

### 3. Add your logo and colors (optional)

On the **Look** tab, create a theme with your organization's logo and colors, and select it for the event. You can keep several themes and use a different one for each event. Use only logos that you are allowed to use. Do this before you print, because the logo also appears on the name tags.

<img src="img/instructor-theme.png" width="720" alt="The New Theme dialog with colors, logo fields and a preview in light and dark mode">

### 4. Print the name tags

On the **Participants** tab, choose **Print Tags**. Each tag has an alias, a line for a handwritten name and a QR code. Hand them out in any order.

<img src="img/name-tags.png" width="560" alt="Four printed name tags, each with an alias, a line for the name and a QR code">

To print names on the tags instead, use the Word mail merge:

1. Choose **Download List (CSV)** and fill in the Name column in Excel. Keep the order of the rows.
2. Choose **Download Tags (Word)** and open the file in Word.
3. In Word, choose **Mailings**, **Select Recipients**, **Use an Existing List**, and pick your list.
4. Choose **Finish & Merge**.
5. Before you print, check on a few tags that name and alias match your list.

The names stay in your files. The app never sees them.

### 5. Save a copy

On the **Backup** tab, save the event to a file with a passphrase of at least 10 characters. If your laptop fails, open that file on another one with **Open Event File**, and the event continues there. Nobody can recover a lost passphrase.

<img src="img/instructor-backup.png" width="720" alt="The Backup tab with a passphrase entered twice">

## At the Start

### 6. Show the board

Choose **Open Board** and move the new window to the projector. Press **F** for full screen, **+** and **-** for the text size, and **S** for settings.

<img src="img/board.png" width="720" alt="The board with three winners at the top and nine more participants below">

For a long list on a wide screen, press **C** or use the two-column button. Places run down the left column, then down the right. The button is inactive when the columns do not fit. Smaller text or full screen gives you more room.

To show the board on a different computer, or to let participants follow on their own devices, use **View-Only Code**. This code shows the board and cannot change anything.

### 7. Add assistants

```mermaid
sequenceDiagram
  actor I as You
  participant L as Instructor app
  participant P as Assistant's phone
  actor A as Assistant
  I->>L: Assistants tab: Show Code
  L-->>A: QR code, open for 5 minutes
  A->>P: Scan the code, enter a name, Join
  P->>L: Request to join
  L-->>I: The name appears in the list
  P-->>A: Six-digit PIN
  A-->>I: Read the PIN aloud, in person
  I->>L: Type the PIN, Approve
  alt PIN is correct
    L->>P: Approved
    P-->>A: Ready to check off tasks
  else PIN is wrong
    L->>P: Request discarded
    P-->>A: Try Again shows a new PIN
  end
```

1. On the **Assistants** tab, choose **Show Code**. Show it only to your assistants, not on the projector.
2. The assistant scans the code with the phone's camera and enters a name.
3. The phone shows a six-digit PIN. The assistant reads it to you in person. You type it in next to their name and choose **Approve**.

<img src="img/instructor-assistants.png" width="720" alt="The Assistants tab with the QR code and an assistant named Kim waiting for approval, next to the field for the PIN">

The PIN makes sure that you approve the person in front of you. The code closes after five minutes, and you can show it again at any time.

## During the Event

Share the [assistant guide](assistant-guide.md) with your assistants before the event. Assistants choose **Scan Tag** or search for the alias, then tap the finished task. The board follows about a second later.

- **Winners.** The first three to finish all tasks take 1st, 2nd and 3rd place. A place stays even if a check is undone later. Use the **Podium** tab to revoke one after a mistake. Everyone who finishes later is numbered by finishing time: 4, 5, 6 and so on.
- **Shared places.** Everyone who finishes within one minute of the first holder of a place gets the same place, and the next places are skipped: 1, 1, 3. You can change the time on the **Event** tab. With 0, everyone gets a separate place.
- **Mistakes.** Assistants can undo a check for 10 minutes. You can reverse any check on the **Activity** tab at any time.
- **Lost phone.** Revoke the assistant on the **Assistants** tab. You can also void the checks made with that phone.

<img src="img/instructor-activity.png" width="720" alt="The Activity tab with a list of recent checks and a Reverse button for each">

Keep the laptop open, plugged in and awake, with the instructor app in a tab. If it falls asleep, the board stops, and the phones keep the taps and send them when it is back.

## If Something Goes Wrong

| You see | What to do |
|---|---|
| Phones are not connected | Check the phone's internet connection. Then run **Test** under **Relays** on the laptop |
| Laptop connected, board not updating | Reload the board. It asks for the current state |
| "Open in Another Tab" | The event is running in a second tab. Close that one, or choose **Use It Here** |
| Laptop fails | Open the saved file on another laptop. Checks made after you saved the file are missing |
| Internet fails | The board on your own laptop keeps running. Phones send their taps when the connection returns |

## After the Event

1. Choose **Download Standings (CSV)** on the **Participants** tab if you want to keep the results.
2. Collect the tags, or ask participants to throw them away.
3. Assistants can remove the event from their phone with **More**, **Delete Data on This Phone**.
4. Delete the event on the **Backup** tab when you no longer need it.

## Privacy

- The app stores aliases, never real names, unless you type real names into it. The names that assistants enter for themselves are visible to you and the other assistants.
- The board is pseudonymous, not anonymous: people in the room can see who wears which alias.
- Relays pass on encrypted messages and cannot read them. Like any server, they can see the internet addresses of the devices.
- Anyone who photographs the assistants' code can read the assistants' messages, but cannot check off tasks without your approval. Keep the code off the projector.
