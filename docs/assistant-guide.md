# Assistant Guide

You help at a class or workshop and check off the tasks that students finish. This guide shows how to do that on your phone. You need a phone with a camera, a current browser and an internet connection. There is nothing to install.

Each student has an **alias**, such as "Brave Otter", printed on a name tag with a QR code. The app and the board show only aliases, never real names.

## Join the Event

1. Scan the instructor's code with your phone's camera and open the link.
2. Enter your name and tap **Join**. The instructor and the other assistants see this name.
3. Your phone shows a six-digit PIN. Read it aloud to the instructor in person.
4. When the instructor approves you, the list of participants appears.

<img src="img/assistant-join.png" width="260" alt="The Join as Assistant screen with a field for the name">
<img src="img/assistant-pin.png" width="260" alt="The Your PIN screen with six large digits">

You do this only once per event. If you close the page by accident, open it again in the same browser on the same phone.

## Check Off a Task

First find the student, by QR code or by alias. Then tap the task.

```mermaid
flowchart TD
  done["A student has finished a task"] --> how{"Name tag at hand?"}
  how -- yes --> scan["Tap <b>Scan Tag</b> and point<br/>the camera at the QR code"]
  how -- "no, or it does not scan" --> search["Type part of the alias<br/>into <b>Search alias</b>"]
  scan --> compare["Compare the alias on the phone<br/>with the student's name tag"]
  search --> compare
  compare --> tap["Tap the finished task"]
  tap --> filled(["The task is filled in,<br/>and the board updates"])
```

### Option 1: Scan the QR code

This is the safest way, because you cannot pick the wrong student by mistake.

1. Tap **Scan Tag**. If the browser asks for the camera, allow it.
2. Point the camera at the QR code on the student's name tag. The app then shows only this student.
3. Tap the task that the student has finished.
4. Tap **Scan Next Tag** for the next student, or **Show Everyone** to return to the full list.

<img src="img/assistant-scan.png" width="260" alt="The camera view with a name tag in the middle">
<img src="img/assistant-scanned.png" width="260" alt="Only Brave Otter is shown, with five task buttons and the button Scan Next Tag">

Use **Scan Tag** in the app, not your phone's camera app. The camera app only shows a line of text.

If the code cannot be read exactly, the app asks **Which Participant?** and lists similar aliases. Compare them with the name tag before you choose. If none fits, tap **Search Instead**.

### Option 2: Search for the alias

1. Ask for the alias, or read it from the name tag.
2. Type part of it into **Search alias**. For "Brave Otter", `otter` or `brave` is enough. Capital letters do not matter, but the spelling does.
3. Some aliases share a word, such as "Brave Otter" and "Lucky Otter". Make sure that you have the right one.
4. Tap the finished task in that student's row.
5. Tap **×** to clear the search.

<img src="img/assistant-search.png" width="260" alt="A search for otter shows Brave Otter and Lucky Otter">

### What the task buttons show

| Button | Meaning |
|---|---|
| Outlined | Not finished |
| Filled, dashed border and paler | You tapped it, and the instructor's laptop has not confirmed it yet |
| Filled | Finished and confirmed |

Tap a task only once. The app sends it again by itself until it is confirmed, usually within a second or two.

**The last task.** When you tap a student's last open task, the app asks you to **Approve** it, because it may win a place. Check the work first, and do it right away: the finishing time counts when your check reaches the instructor's laptop.

<img src="img/assistant-final.png" width="260" alt="The question whether to approve the final task">

The instructor can also set the app to ask before every check.

## Undo a Mistake

1. Find the student and tap the filled task. If it was one of the latest actions, you can also tap **Recent** and then **Undo** next to it.
2. Confirm with **Undo**.

<img src="img/assistant-recent.png" width="260" alt="The list of recent actions with an Undo button for each">

You can undo a check for 10 minutes, unless the instructor has changed this time. After that, ask the instructor. You can also undo checks by other assistants, so talk to them first.

## Connection

The line at the bottom of the screen shows your connection:

| You see | What it means |
|---|---|
| **Live** | Everything works |
| **Instructor app not reachable** | The instructor's laptop may be asleep or offline. Tell the instructor |
| **Not connected** | Your phone has no connection. Check your Wi-Fi or mobile data |
| **3 waiting** | Three of your taps are not confirmed yet |

You can keep checking off tasks without a connection. The phone stores your taps and sends them when it is connected again. Keep the page open until nothing is waiting.

## If Something Goes Wrong

| You see | What to do |
|---|---|
| The camera is blocked | Allow the camera for this site in the browser settings, or search for the alias |
| "This is not a name tag" | You scanned a different QR code. Scan the one on the name tag |
| "This tag belongs to a different event" | The student has an old tag. Ask the instructor for the right one |
| "This tag was not made by the instructor app for this event" | Send the student to the instructor |
| "No alias matches" | Check the spelling, or type only a few letters |
| "It is too late to undo this" | Ask the instructor to reverse it |
| "Enrollment is closed" | Ask the instructor to show the code again, then tap **Try Again** |
| "The PIN did not match" | Tap **Try Again** and read out the new PIN |
| "Open in Another Tab" | Continue in the newest tab and close this one |

## Good Habits

- Look at the student's work before you tap.
- Compare the alias on your phone with the name tag every time.
- Do not share the instructor's code or post a photo of it.
- If you lose your phone, tell the instructor at once. They can remove it from the event.

## After the Event

Make sure that nothing is waiting. Then tap **More** and **Delete Data on This Phone**. This removes the event from your phone. The results stay with the instructor.
