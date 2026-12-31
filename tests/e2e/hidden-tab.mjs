/* Checks that the instructor app keeps running in a hidden tab. Takes 16
   minutes, because browsers slow hidden tabs down step by step. Run by hand:
   node tests/e2e/hidden-tab.mjs */
import path from 'node:path';
import { Broker } from './broker.mjs';
import { launch, serve, sleep } from './browser.mjs';

const minutes = Number(process.argv[2] || 16);
const web = await serve(path.join(import.meta.dirname, '../../public')), relay = await new Broker().listen(), chrome = await launch();
const profile = await chrome.profile(), admin = await profile.open(web.url + 'admin.html');
await admin.wait('document.body.dataset.view === "home"');
await admin.fill('#new-title', 'Hidden'); await admin.press('Create Event');
await admin.wait('document.body.dataset.view === "event"');
await admin.fill('#ev-relays', relay.url); await admin.press('Save Relays'); await admin.see('1 of 1 relay');
const other = await profile.open('about:blank');
await chrome.send('Target.activateTarget', { targetId: other.targetId });
await sleep(1000);
console.log('instructor tab hidden:', await admin.eval('document.hidden'));
let last = relay.messages, lastAt = Date.now(), worst = 0;
for (const end = Date.now() + minutes * 60000; Date.now() < end; await sleep(500)) {
  if (relay.messages !== last) { worst = Math.max(worst, Date.now() - lastAt); last = relay.messages; lastAt = Date.now(); }
}
worst = Math.max(worst, Date.now() - lastAt);
console.log('messages:', last, 'longest silence (s):', worst / 1000, 'relay connections at the end:', relay.clients.size);
await chrome.close();
process.exit(worst < 25000 ? 0 : 1);
