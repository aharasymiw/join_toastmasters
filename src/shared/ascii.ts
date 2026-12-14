/**
 * Toastmasters' own Add Membership form accepts plain ASCII only: "José" and
 * the curly apostrophe in "O’Brien" are refused there. Applicants may type
 * their names properly here; the club officer gets this plain copy to paste
 * across. The original is always what we store.
 */

/** Letters that Unicode decomposition does not reduce to a plain letter. */
const SPECIAL: Record<string, string> = {
  ß: "ss",
  ẞ: "SS",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  ø: "o",
  Ø: "O",
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  ð: "d",
  Ð: "D",
  þ: "th",
  Þ: "Th",
  ı: "i",
  "‘": "'",
  "’": "'",
  "‚": "'",
  ʼ: "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  " ": " ",
};

export interface AsciiCopy {
  /** The plain version, ready to paste into Toastmasters' form. */
  text: string;
  /**
   * True when something could not be spelled in plain letters (for example a
   * name written in Chinese or Cyrillic) and was dropped. The officer should
   * ask the applicant how they spell it in English.
   */
  lossy: boolean;
}

export function toAscii(value: string): AsciiCopy {
  let lossy = false;
  let out = "";
  // NFD splits "é" into "e" plus a combining accent, which is then dropped.
  for (const char of value.normalize("NFD")) {
    if (char <= "\u007f") out += char;
    else if (/\p{M}/u.test(char)) continue;
    else if (char in SPECIAL) out += SPECIAL[char];
    else lossy = true;
  }
  return { text: out.replace(/\s+/g, " ").trim(), lossy };
}

/** True when the value already pastes into Toastmasters' form unchanged. */
export function isPlainAscii(value: string): boolean {
  return /^[\x20-\x7e]*$/.test(value);
}
