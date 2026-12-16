// True when the text has a question mark ("?" or the full-width "？").
export function hasQuestionMark(text: string | undefined): boolean {
  return !!text && /[?？]/.test(text);
}

// An answer that only says where the answer is. A long text passes: it is more than a pointer.
const POINTER = /\b(in|see|check)\s+(the\s+)?(chat|terminal|conversation)\b|\b(see\s+)?above\b/i;
export function isPointerAnswer(text: string): boolean {
  return text.trim().length < 200 && POINTER.test(text);
}
