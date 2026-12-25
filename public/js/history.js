/**
 * Local analysis history stored in localStorage.
 * Never saves non-food results (isFood === false).
 */

const STORAGE_KEY = 'foodlens_v2_history';
const MAX_HISTORY_ITEMS = 12;

export function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeHistory(items) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // If quota exceeded, drop oldest items and retry once without thumbnails
    try {
      const compact = items.slice(0, 6).map((item) => ({ ...item, thumbnail: '' }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage failures in restricted/private modes
    }
  }
}

export function saveHistoryItem({ result, grounding, mode, thumbnail }) {
  if (!result || result.isFood === false) {
    return loadHistory();
  }

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    mode: mode || 'catalog',
    thumbnail: typeof thumbnail === 'string' ? thumbnail : '',
    result,
    grounding: grounding || { sources: [], webSearchQueries: [], searchSuggestions: [] },
  };

  const current = loadHistory();
  // Deduplicate consecutive identical slug/dishName entries
  const filtered = current.filter(
    (item) =>
      !(
        item?.result?.dishName === result.dishName &&
        item?.result?.calories === result.calories
      )
  );
  const next = [entry, ...filtered].slice(0, MAX_HISTORY_ITEMS);
  writeHistory(next);
  return next;
}

export function removeHistoryItem(id) {
  const next = loadHistory().filter((item) => item.id !== id);
  writeHistory(next);
  return next;
}

export function clearHistory() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return [];
}
