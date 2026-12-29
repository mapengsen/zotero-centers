/* Pure matching/index logic, shared by Zotero and the regression tests. */
var GlobalSearchCore = (() => {
  function normalize(value) {
    return String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
  }

  function recentQueries(values) {
    const seen = new Set(), history = [];
    for (const value of values) {
      if (typeof value !== "string") continue;
      const text = value.trim();
      if (!text || text.length > 1024) continue;
      const key = normalize(text);
      if (seen.has(key)) continue;
      seen.add(key);
      history.push(text);
      if (history.length === 20) break;
    }
    return history;
  }

  function rootFor(id, items) {
    const seen = new Set();
    while (id) {
      if (seen.has(id)) return null;
      seen.add(id);
      const item = items.get(id);
      if (!item || item.deleted) return null;
      if (!item.parentItemID) return item;
      id = item.parentItemID;
    }
    return null;
  }

  function makeEntry(row, root, plainText = String) {
    const value = String(row.value ?? "");
    const visible = row.field === "note" ? plainText(value) : value;
    return { id: root.itemID, libraryID: root.libraryID, field: row.field,
      value: visible, normalized: normalize(visible) };
  }

  // Keep identifiers literal even when the same text would qualify as a word.
  const literalFields = new Set(["DOI", "ISBN", "ISSN", "key", "url", "related", "dateAdded", "dateModified"]);

  function fuzzyMatcher(needle) {
    // Bound the number of alternatives. Only letters, numbers and spaces can
    // enter the patterns below, so punctuation stays literal in normal search.
    if (needle.length < 4 || needle.length > 48) return null;
    const version = /^(\p{L}+)[ -]?(\d+)$/u.exec(needle);
    const word = version ? version[1] : needle;
    if (!/^[\p{L}\p{N} ]+$/u.test(word)) return null;
    const chars = Array.from(word);
    if (chars.length + (version ? version[2].length : 0) < 4) return null;
    const suffix = version ? "[ -]?" + version[2] + "(?!\\d)" : "";
    const variants = new Set(version ? [word] : []);
    for (let i = 1; i < chars.length; i++) {
      const a = chars[i - 1], b = chars[i];
      if (a === b || !/\p{L}/u.test(a) || !/\p{L}/u.test(b)) continue;
      variants.add(chars.slice(0, i - 1).join("") + b + a + chars.slice(i + 1).join(""));
    }
    // Swapped neighbours still work inside a longer title. For short names
    // like Evo2 do not replace, insert or delete letters or change the digits.
    const swaps = variants.size ? new RegExp("(?:" + [...variants].join("|") + ")" + suffix, "u") : null;
    if (chars.length < 5 || !/^\p{L}+$/u.test(word)) {
      return swaps && (value => swaps.test(value));
    }

    // One more, missing or incorrect letter is allowed only at word boundaries
    // around the whole match. Compile once per query, not once per indexed field.
    const edits = [];
    for (let i = 0; i < chars.length; i++) {
      const left = chars.slice(0, i).join(""), right = chars.slice(i + 1).join("");
      edits.push(left + "\\p{L}?" + right, left + "\\p{L}" + chars[i] + right);
    }
    edits.push(word + "\\p{L}");
    const typo = new RegExp("(?<![\\p{L}\\p{N}])(?:" + edits.join("|") + ")" + suffix + "(?![\\p{L}\\p{N}])", "u");
    // A single edit leaves at least one of the two separated ends intact.
    const size = Math.floor((chars.length - 1) / 2);
    const first = chars.slice(0, size).join(""), last = chars.slice(-size).join("");
    return value => (value.includes(first) || value.includes(last))
      && (swaps?.test(value) || typo.test(value));
  }

  function matchEntries(entries, query, fuzzy = true) {
    const needle = normalize(query);
    if (!needle) return [];
    const approximate = fuzzy && fuzzyMatcher(needle);
    const results = new Map();
    for (const entry of entries) {
      const exact = entry.normalized.includes(needle);
      if (!exact && (!approximate || literalFields.has(entry.field) || !approximate(entry.normalized))) continue;
      // One result per parent reference, even if several children/fields match.
      let result = results.get(entry.id);
      if (!result) {
        result = { id: entry.id, libraryID: entry.libraryID, matches: [], rank: 0 };
        results.set(entry.id, result);
      }
      if (!result.matches.some(m => m.field === entry.field) && result.matches.length < 5) {
        result.matches.push({ field: entry.field, value: entry.value });
      }
      if (exact) {
        result.rank = Math.max(result.rank, entry.field === "title"
          ? (entry.normalized === needle ? 3 : 2) : 1);
      }
    }
    return [...results.values()].sort((a, b) => b.rank - a.rank || b.id - a.id);
  }

  function snippet(value, query, length = 150) {
    const text = String(value).replace(/\s+/gu, " ").trim();
    // Normalization can change offsets; only use the original string's offset.
    const pos = text.toLowerCase().indexOf(String(query).trim().toLowerCase());
    const start = Math.max(0, pos - 40);
    return (start ? "…" : "") + text.slice(start, start + length)
      + (start + length < text.length ? "…" : "");
  }
  return { normalize, recentQueries, rootFor, makeEntry, matchEntries, snippet };
})();
if (typeof module !== "undefined") module.exports = GlobalSearchCore;
