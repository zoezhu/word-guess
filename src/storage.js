const STORAGE_KEY = 'word-guess.session.v1';

export async function readSession() {
  if (window.wordGuessDesktop) return window.wordGuessDesktop.loadState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function writeSession(session) {
  if (window.wordGuessDesktop) return window.wordGuessDesktop.saveState(session);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}
