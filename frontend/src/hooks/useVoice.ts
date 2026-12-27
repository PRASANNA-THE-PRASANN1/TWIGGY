import { useCallback, useEffect, useRef, useState } from "react";

export const SPEECH_LANGUAGES = [
  ["en-IN", "English / Hinglish"],
  ["hi-IN", "हिन्दी"],
] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number][0];

export const READ_VOICE_OPTIONS = [
  ["hi", "Google हिन्दी (Hindi)"],
  ["en", "English"],
] as const;
export type ReadVoiceChoice = (typeof READ_VOICE_OPTIONS)[number][0];

const VOICE_KEY = "twiggy.readVoice";

export function loadReadVoiceChoice(): ReadVoiceChoice {
  try {
    return localStorage.getItem(VOICE_KEY) === "hi" ? "hi" : "en";
  } catch {
    return "en";
  }
}

export function saveReadVoiceChoice(choice: ReadVoiceChoice) {
  try {
    localStorage.setItem(VOICE_KEY, choice);
  } catch {
    /* ignore storage errors */
  }
}

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone is blocked. Allow it in your browser, or type your message.",
  "service-not-allowed": "Voice input is turned off in this browser. Type your message instead.",
  "audio-capture": "No microphone found. Type your message instead.",
  "no-speech": "I did not hear anything. Tap the mic and try again.",
  network: "Voice service is unreachable. Try again, or type your message.",
};

// Web Speech recognition is not in the TypeScript DOM library.
const Recognition: any =
  (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

/** Speech to editable text. It never sends anything by itself. */
export function useSpeechInput(language: SpeechLanguage, onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<any>(null);

  const cancel = useCallback(() => {
    const recognition = active.current;
    active.current = null;
    recognition?.abort(); // late results are ignored because it is no longer active
    setListening(false);
  }, []);
  useEffect(() => cancel, [cancel]);

  const start = useCallback(() => {
    cancel();
    setError("");
    const recognition = new Recognition();
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.onresult = (event: any) => {
      if (active.current === recognition)
        onText(Array.from(event.results, (r: any) => r[0].transcript).join(""));
    };
    recognition.onerror = (event: any) => {
      if (event.error !== "aborted") setError(ERRORS[event.error] ?? "Voice input failed. Try again.");
    };
    recognition.onend = () => { if (active.current === recognition) setListening(false); };
    active.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setError("Voice input could not start. Try again.");
    }
  }, [language, onText, cancel]);

  const stop = useCallback(() => active.current?.stop(), []); // keeps what was heard

  return { supported: !!Recognition, listening, error, start, stop, cancel };
}

const synth: SpeechSynthesis | undefined = window.speechSynthesis;

/** Make amounts and ids sound natural. */
const spoken = (text: string) =>
  text
    .replace(/(?:Rs\.?|₹)\s?([\d,]+)/g, "$1 rupees")
    .replace(/Order ID:?\s*[0-9a-f-]{36}/gi, "")
    .replace(/\s×\s/g, " of ");

/** Pick strictly between Google Hindi (with hi fallback) and a clean English voice. */
export function resolveReadVoice(
  voices: SpeechSynthesisVoice[],
  choice: ReadVoiceChoice,
): { voice: SpeechSynthesisVoice | undefined; lang: string } {
  if (choice === "hi") {
    const googleHindi = voices.find(
      (v) =>
        /google/i.test(v.name) &&
        (/^hi\b/i.test(v.lang) || /hindi|हिन्दी/i.test(v.name)),
    );
    const anyHindi = voices.find((v) => /^hi/i.test(v.lang));
    const voice = googleHindi ?? anyHindi;
    return { voice, lang: "hi-IN" };
  }

  const enIndia = voices.find((v) => /^en[-_]IN$/i.test(v.lang));
  const enGoogle = voices.find((v) => /google/i.test(v.name) && /^en\b/i.test(v.lang));
  const enAny = voices.find((v) => /^en\b/i.test(v.lang));
  const voice = enIndia ?? enGoogle ?? enAny;
  return { voice, lang: voice?.lang.replace("_", "-") ?? "en-IN" };
}

export function useSpeechOutput() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceChoice, setVoiceChoiceState] = useState<ReadVoiceChoice>(loadReadVoiceChoice);
  const [speaking, setSpeaking] = useState<string | null>(null);

  useEffect(() => {
    if (!synth) return;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener("voiceschanged", load); // Chrome loads voices late
    return () => {
      synth.removeEventListener("voiceschanged", load);
      synth.cancel();
    };
  }, []);

  const setVoiceChoice = useCallback((choice: ReadVoiceChoice) => {
    setVoiceChoiceState(choice);
    saveReadVoiceChoice(choice);
  }, []);

  const stop = useCallback(() => {
    synth?.cancel();
    setSpeaking(null);
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!synth) return;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(spoken(text));
      const { voice, lang } = resolveReadVoice(voices, voiceChoice);
      utterance.lang = lang;
      if (voice) utterance.voice = voice;
      utterance.onend = utterance.onerror = () =>
        setSpeaking((now) => (now === text ? null : now));
      setSpeaking(text);
      synth.speak(utterance);
    },
    [voices, voiceChoice],
  );

  const hasGoogleHindi = voices.some(
    (v) =>
      /google/i.test(v.name) &&
      (/^hi\b/i.test(v.lang) || /hindi|हिन्दी/i.test(v.name)),
  );
  const resolvedEnglish = resolveReadVoice(voices, "en").voice?.name ?? null;
  const resolvedHindi = resolveReadVoice(voices, "hi").voice?.name ?? null;

  return {
    supported: !!synth,
    voiceChoice,
    setVoiceChoice,
    hasGoogleHindi,
    resolvedHindi,
    resolvedEnglish,
    speaking,
    speak,
    stop,
  };
}
