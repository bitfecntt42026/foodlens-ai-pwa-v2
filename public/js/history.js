/**
 * Local analysis history stored in localStorage.
 * Never saves non-food results (isFood === false).
 */

const STORAGE_KEY = 'foodlens_v2_history';
const MAX_HISTORY_ITEMS = 12;

function sanitizeThumbnail(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (/^\s*javascript:/i.test(trimmed) || /^\s*vbscript:/i.test(trimmed)) return '';
  return trimmed;
}

function sanitizeHistoryItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (!item.result || typeof item.result !== 'object' || Array.isArray(item.result)) return null;
  if (item.result.isFood === false) return null;
  return {
    id: typeof item.id === 'string' && item.id ? item.id : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: typeof item.timestamp === 'string' ? item.timestamp : '',
    mode: typeof item.mode === 'string' ? item.mode : 'catalog',
    thumbnail: sanitizeThumbnail(item.thumbnail),
    result: item.result,
    grounding:
      item.grounding && typeof item.grounding === 'object' && !Array.isArray(item.grounding)
        ? item.grounding
        : { sources: [], webSearchQueries: [], searchSuggestions: [] },
  };
}

export function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeHistoryItem).filter(Boolean).slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function writeHistory(items) {
  const capped = items.slice(0, MAX_HISTORY_ITEMS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(capped));
    return capped;
  } catch {
    // Progressively strip thumbnails and evict oldest entries until storage accepts the write
    const compact = capped.map((item) => ({ ...item, thumbnail: '' }));
    for (let len = compact.length; len >= 1; len--) {
      const slice = compact.slice(0, len);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(slice));
        return slice;
      } catch {
        // Keep evicting oldest entry
      }
    }
    // Ignore storage failures in restricted/private modes
    return [];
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
    thumbnail: sanitizeThumbnail(thumbnail),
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
  return writeHistory(next);
}

export function removeHistoryItem(id) {
  const next = loadHistory().filter((item) => item?.id !== id);
  return writeHistory(next);
}

export function clearHistory() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return [];
}
