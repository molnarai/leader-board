/* Rules for the passphrase of an event file, and what to tell the user while
   they type. kind is '' (still typing), 'ok' or 'bad'. */
export const MIN_LENGTH = 10;

/** final: the user wants to save, so unfinished input is an error too. */
export function checkPassphrase(first, second, final = false) {
  const open = final ? 'bad' : '';
  const missing = MIN_LENGTH - [...first].length;
  let a, b;
  if (!first) { a = { kind: open, text: final ? 'Enter a passphrase.' : '' }; }
  else if (/^\s|\s$/.test(first)) { a = { kind: 'bad', text: 'Remove the space at the ' + (/^\s/.test(first) ? 'start' : 'end') + '.' }; }
  else if (missing > 0) { a = { kind: 'bad', text: 'Too short: ' + missing + ' more character' + (missing === 1 ? '' : 's') + ' needed.' }; }
  else { a = { kind: 'ok', text: 'Meets the requirements.' }; }

  if (!second) { b = { kind: open, text: final ? 'Repeat the passphrase.' : '' }; }
  else if (second === first) { b = a.kind === 'ok' ? { kind: 'ok', text: 'Both passphrases match.' } : { kind: '', text: 'Matches, but the passphrase does not meet the requirements yet.' }; }
  else if (first.startsWith(second)) { b = { kind: open, text: 'Matches so far, but is not complete.' }; }
  else { b = { kind: 'bad', text: 'Does not match the passphrase above.' }; }
  return { first: a, second: b, ok: a.kind === 'ok' && second === first };
}
