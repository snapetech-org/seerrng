// The active locale's translator, for code that runs outside React (the API client).
// LumenLocaleProvider keeps it up to date; before that it returns the English fallback.
type Translator = (id: string, fallback: string) => string;

let current: Translator = (_id, fallback) => fallback;

export function setLiveTranslator(t: Translator) {
  current = t;
}

export function liveT(id: string, fallback: string) {
  return current(id, fallback);
}
