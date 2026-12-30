// Une scannette se comporte comme un clavier, le plus souvent réglé en américain.
// Sur un ordinateur en AZERTY, « FID-1E2F » devient alors « FID)&EéF » : on relit
// les touches physiques pour retrouver le code réellement scanné.

export type ScannedKey = { code: string; shift: boolean };

const US_KEYS: Record<string, [string, string]> = {
  Digit1: ['1', '!'], Digit2: ['2', '@'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'],
  Digit6: ['6', '^'], Digit7: ['7', '&'], Digit8: ['8', '*'], Digit9: ['9', '('], Digit0: ['0', ')'],
  Minus: ['-', '_'], Equal: ['=', '+'], BracketLeft: ['[', '{'], BracketRight: [']', '}'],
  Backslash: ['\\', '|'], Semicolon: [';', ':'], Quote: ["'", '"'], Backquote: ['`', '~'],
  Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'], Space: [' ', ' '],
};

const KNOWN_CODE = /FID-[A-Z0-9]{4,16}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|^https?:\/\//i;

function readAsUsKeyboard(keys: ScannedKey[]): string {
  return keys.map(({ code, shift }) => {
    const letter = /^Key([A-Z])$/.exec(code)?.[1];
    if (letter) return shift ? letter : letter.toLowerCase();
    const digit = /^Numpad(\d)$/.exec(code)?.[1];
    if (digit) return digit;
    return US_KEYS[code]?.[shift ? 1 : 0] ?? '';
  }).join('');
}

/** Garde le texte saisi, sauf si seules les touches physiques donnent un code Fidelopass. */
export function resolveScannedText(typed: string, keys: ScannedKey[]): string {
  if (KNOWN_CODE.test(typed.trim())) return typed;
  const physical = readAsUsKeyboard(keys);
  return KNOWN_CODE.test(physical) ? physical : typed;
}
