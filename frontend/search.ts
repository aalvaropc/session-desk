function foldCharacter(character: string): string {
  // Python's casefold keeps dotless i and folds Cherokee to uppercase.
  if (character === "ı") return character;
  if (character === "ẞ") return "ss";
  const upper = character.toUpperCase();
  return /[\u13a0-\u13ff\uab70-\uabbf]/u.test(character)
    ? upper
    : upper.toLowerCase();
}

export function normalizeLiteral(text: string, offsets?: number[]): string {
  let folded = "";
  let offset = 0;
  let gap: number | undefined;
  for (const character of text) {
    const start = offset;
    offset += character.length;
    if (/[\p{White_Space}\u001c-\u001f]/u.test(character)) {
      if (folded) gap ??= start;
      continue;
    }
    if (gap !== undefined) {
      offsets?.push(gap);
      folded += " ";
      gap = undefined;
    }
    const value = foldCharacter(character);
    for (let i = 0; offsets && i < value.length; i++) offsets.push(start);
    folded += value;
  }
  return folded;
}

export function searchPattern(query: string): RegExp | undefined {
  const value = query.trim();
  const whole =
    value.length > 2 && value.startsWith('"') && value.endsWith('"');
  const needle = normalizeLiteral(whole ? value.slice(1, -1) : value);
  if (!needle) return undefined;

  const escaped = needle.replace(/[.*+?^$\{\}()|\[\]\\]/g, "\\$&");
  const word = "[\\p{L}\\p{N}_]";
  const start =
    whole && /^[\p{L}\p{N}_]/u.test(needle) ? "(?<!" + word + ")" : "";
  const end = whole && /[\p{L}\p{N}_]$/u.test(needle) ? "(?!" + word + ")" : "";
  return new RegExp(start + escaped + end, "gu");
}

export function matchesSearch(text: string, pattern: RegExp): boolean {
  return (
    typeof text === "string" && normalizeLiteral(text).search(pattern) >= 0
  );
}
