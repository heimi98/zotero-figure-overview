import { pinyin } from "pinyin-pro";

const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
const romanize = (text: string) =>
  normalize(text)
    .replace(/ü/g, "v")
    .normalize("NFD")
    .replace(/[\u0300-\u036f\s'-]/g, "");

export class TagSearch {
  private readonly tags: {
    name: string;
    normalized: string;
    syllables?: string[];
  }[];

  constructor(names: string[]) {
    this.tags = [...new Set(names)].map((name) => ({
      name,
      normalized: normalize(name),
    }));
  }

  match(query: string, assigned: ReadonlySet<string>) {
    const typed = normalize(query.trim());
    if (!typed) return [];
    const latin = romanize(typed);
    const usePinyin = /^[a-z0-9]+$/.test(latin);
    const matches: { name: string; score: number; hint?: string }[] = [];
    for (const tag of this.tags) {
      if (assigned.has(tag.name)) continue;
      const index = tag.normalized.indexOf(typed);
      if (index >= 0) {
        matches.push({
          name: tag.name,
          score: tag.normalized === typed ? 0 : index === 0 ? 1 : 2,
        });
        continue;
      }
      if (!usePinyin || !/\p{Script=Han}/u.test(tag.name)) continue;
      // Compute each pronunciation at most once while this input is open.
      tag.syllables ??= pinyin(tag.name, { type: "array", toneType: "none" });
      const full = romanize(tag.syllables.join(""));
      const initials = romanize(tag.syllables.map((part) => part[0]).join(""));
      const score = full.startsWith(latin)
        ? 3
        : initials.startsWith(latin)
          ? 4
          : full.includes(latin)
            ? 5
            : initials.includes(latin)
              ? 6
              : -1;
      if (score >= 0)
        matches.push({ name: tag.name, score, hint: tag.syllables.join(" ") });
    }
    return matches
      .sort(
        (a, b) =>
          a.score - b.score ||
          a.name.length - b.name.length ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 8);
  }
}
