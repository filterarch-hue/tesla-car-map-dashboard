/** Thai text-to-speech for turn-by-turn guidance. */

const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;

export function voiceSupported(): boolean {
  return !!synth;
}

/** Speak a phrase in Thai, cancelling anything currently being spoken. */
export function speak(text: string): void {
  if (!synth || !text) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'th-TH';
  u.rate = 1;
  u.pitch = 1;
  synth.speak(u);
}

export function stopSpeaking(): void {
  synth?.cancel();
}
