// True when the text has a question mark ("?" or the full-width "？").
export function hasQuestionMark(text: string | undefined): boolean {
  return !!text && /[?？]/.test(text);
}
