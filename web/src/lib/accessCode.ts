/** An access code is ten characters, shown as ABCDE-12345 (ADR-0016). */
export const CODE_LENGTH = 10;

/**
 * What was typed or pasted, as the ten cells show it: letters and digits only, upper case. The hub
 * still decides what the code means (it reads I, L and O as digits), and whether it works.
 */
export function tidyAccessCode(raw: string): string {
  return raw
    .replace(/[^0-9a-z]/gi, '')
    .toUpperCase()
    .slice(0, CODE_LENGTH);
}

export const CODE_TOO_SHORT = 'A code has 10 characters, like ABCDE-12345.';
