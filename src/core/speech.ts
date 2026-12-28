// Only commit complete clauses. Offsets refer to the original text, never to the stripped copy.
export function spoken(raw: string) {
  return raw
    .replace(/^\s*(?:\|.*|.*\|.*\|.*|[-:| ]{3,}|>{1,3} .*|#{1,6} .*| {4}\S.*)$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)|\[\[[^\]]*\]\]/g, " ")
    .replace(/\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/(?:https?:\/\/|www\.)\S+|<[^>]*>|[*_#~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}
export class Clauses {
  private pos = 0
  take(raw: string, done = false) {
    const chunks: string[] = []
    let line = "",
      skip = "",
      level = 0
    const push = (i: number) => {
      const s = spoken(line)
      if (/[\p{L}\p{N}]/u.test(s)) chunks.push(s)
      this.pos = i
      line = ""
    }
    for (let i = this.pos; i < raw.length;) {
      const ch = raw[i]
      if (skip) {
        if (raw.startsWith(skip, i)) {
          i += skip.length
          if (!--level) {
            skip = ""
            line += " "
          }
        } else {
          if ((skip === "）" && ch === "（") || (skip === ")" && ch === "(")) level++
          i++
        }
        continue
      }
      if (!done && i >= raw.length - 2 && /[*\x60~]/.test(ch)) break
      const token = raw.startsWith("\x60\x60\x60", i)
        ? "\x60\x60\x60"
        : raw.startsWith("~~~", i)
          ? "~~~"
          : raw.startsWith("**", i)
            ? "**"
            : ch
      if (token === "**") {
        i += 2
        continue
      }
      const end: Record<string, string> = {
        "（": "）",
        "(": ")",
        "【": "】",
        "*": "*",
        "\x60": "\x60",
        "\x60\x60\x60": "\x60\x60\x60",
        "~~~": "~~~",
      }
      if (end[token] && !(token === "*" && raw[i + 1] === " ")) {
        skip = end[token]
        level = 1
        i += token.length
        continue
      }
      line += ch
      i++
      if (
        ch === "\n" ||
        (!line.includes("|") &&
          (/[。！？!?；;]/.test(ch) ||
            (ch === "." && /\s/.test(raw[i] || "")) ||
            (line.length >= 32 && /[，,、：:\s]/.test(ch)) ||
            (line.length >= 120 && !/[\uD800-\uDBFF]/.test(ch))))
      )
        push(i)
    }
    if (done) push(raw.length)
    return chunks
  }
}
export function segments(text: string) {
  return new Clauses().take(text, true)
}
