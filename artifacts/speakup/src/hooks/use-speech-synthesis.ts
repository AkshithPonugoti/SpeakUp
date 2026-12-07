import { useCallback, useEffect, useRef, useState } from "react";

type SpeechApi = {
  synthesis: SpeechSynthesis;
  Utterance: typeof SpeechSynthesisUtterance;
};

function getSpeechApi(): SpeechApi | null {
  if (
    typeof window === "undefined" ||
    typeof SpeechSynthesisUtterance === "undefined" ||
    !window.speechSynthesis ||
    typeof window.speechSynthesis.speak !== "function" ||
    typeof window.speechSynthesis.cancel !== "function"
  )
    return null;
  return {
    synthesis: window.speechSynthesis,
    Utterance: SpeechSynthesisUtterance,
  };
}

export function useSpeechSynthesis() {
  const [supported] = useState(() => Boolean(getSpeechApi()));
  const [speaking, setSpeaking] = useState(false);
  const mounted = useRef(true);
  const request = useRef(0);

  const cancel = useCallback(() => {
    request.current += 1;
    try {
      getSpeechApi()?.synthesis.cancel();
    } catch {
      // Native speech implementations can fail while the document is closing.
    }
    if (mounted.current) setSpeaking(false);
  }, []);

  const speak = useCallback((text: string, onEnd?: () => void) => {
    const api = getSpeechApi();
    const value = text.trim();
    if (!api || !value) return false;

    const currentRequest = ++request.current;
    try {
      api.synthesis.cancel();
    } catch {
      // A failed cancellation should not prevent a fresh utterance.
    }

    try {
      const utterance = new api.Utterance(value);
      utterance.onend = () => {
        if (request.current !== currentRequest) return;
        if (mounted.current) setSpeaking(false);
        onEnd?.();
      };
      utterance.onerror = () => {
        if (request.current === currentRequest && mounted.current)
          setSpeaking(false);
      };
      if (mounted.current) setSpeaking(true);
      api.synthesis.speak(utterance);
      return true;
    } catch {
      if (request.current === currentRequest && mounted.current)
        setSpeaking(false);
      return false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current += 1;
      try {
        getSpeechApi()?.synthesis.cancel();
      } catch {
        // Nothing else can recover native speech during teardown.
      }
    };
  }, []);

  return { supported, speaking, speak, cancel };
}
