const BLOCKED_WORDS = [
  'nigger', 'faggot', 'retard', 'kill yourself', 'kys',
];

export function filterProfanity(text = '') {
  if (!text) return '';
  let result = text;
  for (const word of BLOCKED_WORDS) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
    result = result.replace(regex, (match) => '*'.repeat(match.length));
  }
  return result;
}
