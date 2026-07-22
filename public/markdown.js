/**
 * Renderizador de markdown mínimo, feito à mão de propósito: o dashboard roda
 * offline (127.0.0.1) e sem etapa de build, então nada de CDN nem bundler.
 *
 * Cobre o que o Claude Code realmente devolve no stream: blocos de código,
 * títulos, listas (com um nível de aninhamento), citações, tabelas, regras
 * horizontais e ênfases inline.
 */
(function (global) {
  function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }

  // Marcador usado para proteger trechos de código inline enquanto as demais
  // regras inline rodam. Precisa ser um caractere impossível de aparecer no
  // texto: com um espaço, "em 2 dias" seria confundido com um placeholder.
  // Escrito via fromCharCode pra não deixar um byte NUL literal no fonte.
  const SLOT = String.fromCharCode(0);

  function inline(text) {
    const codes = [];
    let s = String(text ?? "").replace(/`([^`\n]+)`/g, (_, code) => {
      codes.push(code);
      return `${SLOT}${codes.length - 1}${SLOT}`;
    });

    s = escapeHtml(s);
    // Só http(s) e caminhos relativos viram link — barra javascript:/data:.
    s = s.replace(
      /!?\[([^\]]*)\]\((https?:[^)\s]+|\/[^)\s]*)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>'
    );
    s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "<strong>$2</strong>");
    // Só `*itálico*`: `_` sozinho quebraria nomes como file_path e some_var_name.
    s = s.replace(/(^|[^*\w])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
    s = s.replace(
      new RegExp(SLOT + "(\\d+)" + SLOT, "g"),
      (_, i) => `<code>${escapeHtml(codes[Number(i)])}</code>`
    );
    return s;
  }

  const isFence = (l) => /^\s*```/.test(l);
  const isHeading = (l) => /^ {0,3}#{1,6}\s+/.test(l);
  const isHr = (l) => /^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(l);
  const isQuote = (l) => /^ {0,3}>/.test(l);
  const isUl = (l) => /^\s*[-*+]\s+/.test(l);
  const isOl = (l) => /^\s*\d+[.)]\s+/.test(l);
  const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const isTableSep = (l) => /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l) && l.includes("-");

  function startsBlock(l) {
    return isFence(l) || isHeading(l) || isHr(l) || isQuote(l) || isUl(l) || isOl(l) || isTableRow(l);
  }

  function codeBlock(lang, code) {
    return (
      `<div class="md-code">` +
      `<div class="md-code-head">` +
      `<span class="md-code-lang">${escapeHtml(lang || "texto")}</span>` +
      `<button type="button" class="md-code-copy" data-copy="${escapeHtml(code)}">copiar</button>` +
      `</div>` +
      `<pre><code>${escapeHtml(code)}</code></pre>` +
      `</div>`
    );
  }

  function tableBlock(head, rows) {
    const th = head.map((c) => `<th>${inline(c)}</th>`).join("");
    const tb = rows
      .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
      .join("");
    return `<div class="md-table"><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
  }

  function blocks(lines) {
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i++;
        continue;
      }

      if (isFence(line)) {
        const lang = (line.match(/^\s*```\s*([\w+#.-]*)/) || [])[1] || "";
        const buf = [];
        i++;
        while (i < lines.length && !isFence(lines[i])) buf.push(lines[i++]);
        i++; // consome a cerca de fechamento
        out.push(codeBlock(lang, buf.join("\n")));
        continue;
      }

      const heading = line.match(/^ {0,3}(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = Math.min(heading[1].length, 4);
        out.push(`<h${level}>${inline(heading[2].trim())}</h${level}>`);
        i++;
        continue;
      }

      if (isHr(line)) {
        out.push("<hr>");
        i++;
        continue;
      }

      if (isQuote(line)) {
        const buf = [];
        while (i < lines.length && isQuote(lines[i])) {
          buf.push(lines[i].replace(/^ {0,3}>\s?/, ""));
          i++;
        }
        out.push(`<blockquote>${blocks(buf)}</blockquote>`);
        continue;
      }

      if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]));
        out.push(tableBlock(head, rows));
        continue;
      }

      if (isUl(line) || isOl(line)) {
        const ordered = isOl(line);
        const itemRe = ordered ? /^(\s*)\d+[.)]\s+(.*)$/ : /^(\s*)[-*+]\s+(.*)$/;
        const baseIndent = line.match(/^\s*/)[0].length;
        const items = [];

        while (i < lines.length) {
          const l = lines[i];
          const m = l.match(itemRe);

          // Item mais indentado ou linha solta indentada: continuação do item
          // anterior, que volta pro parser recursivamente (vira sublista).
          const indented = l.trim() && l.match(/^\s*/)[0].length > baseIndent + 1;
          if (items.length && indented) {
            items[items.length - 1].push(l.slice(baseIndent + 2));
            i++;
            continue;
          }
          if (!m) break;

          items.push([m[2]]);
          i++;
        }

        const tag = ordered ? "ol" : "ul";
        const html = items
          .map((it) => `<li>${it.length > 1 ? blocks(it) : inline(it[0])}</li>`)
          .join("");
        out.push(`<${tag}>${html}</${tag}>`);
        continue;
      }

      const para = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) para.push(lines[i++]);
      // Quebra simples vira <br>: em log de chat a quebra costuma ser proposital.
      out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    }

    return out.join("");
  }

  function render(src) {
    const lines = String(src ?? "")
      .replace(/\r\n/g, "\n")
      .replace(/\t/g, "  ")
      .split("\n");
    return blocks(lines);
  }

  global.md = { render, inline, escapeHtml };
})(window);
