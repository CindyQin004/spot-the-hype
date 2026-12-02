// Spot the Hype — content script
// 1) finds author bylines and marks them; 2) shows a background card on hover;
// 3) extracts article text when the popup asks for an analysis.
(() => {
  if (window.__spotTheHype) return;
  window.__spotTheHype = true;

  const DOMAIN = location.hostname.replace(/^www\d?\./, "");
  const cache = new Map();          // name -> Promise<response>
  let enabled = true;

  // ------------------------------------------------------------------ utils
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return el;
  };
  const clean = (s) =>
    (s || "")
      .replace(/^\s*(by|written by|reporting by|words by)\s*[:\-]?\s+/i, "")
      .replace(/\s*\|.*$/, "")
      .replace(/\s+/g, " ")
      .trim();
  const looksLikeName = (s) =>
    /^[A-ZÀ-ɏ][\p{L}'’.\-]+(?:\s+[A-ZÀ-ɏ][\p{L}'’.\-]*){1,3}$/u.test(s) &&
    !/\b(staff|team|desk|editors?|news|newsroom|press|reuters|associated|updated|published|min read)\b/i.test(s);

  function splitNames(text) {
    return clean(text)
      .split(/\s*(?:,|;|&|\band\b|\bwith\b)\s*/i)
      .map(clean)
      .filter(looksLikeName);
  }

  // ------------------------------------------------- metadata author names
  function metaAuthors() {
    const names = new Set();
    document.querySelectorAll('meta[name="author"], meta[property="article:author"], meta[name="parsely-author"], meta[name="sailthru.author"]')
      .forEach((m) => {
        const c = m.getAttribute("content") || "";
        if (/^https?:/i.test(c)) return;
        splitNames(c).forEach((n) => names.add(n));
      });
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(visit);
      if (node["@graph"]) visit(node["@graph"]);
      const a = node.author || node.creator;
      if (a) {
        (Array.isArray(a) ? a : [a]).forEach((x) => {
          const n = typeof x === "string" ? x : x && x.name;
          if (n) splitNames(n).forEach((s) => names.add(s));
        });
      }
    };
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try { visit(JSON.parse(s.textContent)); } catch (_) {}
    });
    return [...names];
  }

  // ---------------------------------------------------- find + mark bylines
  const BYLINE_SELECTORS = [
    '[rel="author"]', '[itemprop="author"]', '[class*="byline" i]', '[class*="author-name" i]',
    '[class*="authorName" i]', '[class*="author__name" i]', '[data-testid*="byline" i]',
    '[data-testid*="author" i]', 'a[href*="/author/"]', 'a[href*="/authors/"]',
    'a[href*="/by/"]', 'a[href*="/people/"]', 'a[href*="/profile/"]', 'a[href*="/staff/"]',
  ].join(",");

  function mark(el, names) {
    if (!names.length || el.closest("#sth-card-host")) return;
    if (el.hasAttribute("data-sth-author")) return;
    el.setAttribute("data-sth-author", JSON.stringify(names.slice(0, 3)));
  }

  function scan() {
    if (!enabled) return;
    const known = metaAuthors();
    const knownLower = known.map((n) => n.toLowerCase());
    const candidates = new Set(document.querySelectorAll(BYLINE_SELECTORS));

    // Plain "By Jane Doe" text near the top of the article.
    const root = document.querySelector("article, main, [role=main]") || document.body;
    let count = 0;
    for (const el of root.querySelectorAll("p, span, div, address, a")) {
      if (++count > 4000) break;
      const t = el.textContent;
      if (t && t.length < 140 && /^\s*[Bb][Yy]\s+[A-Z]/.test(t) && el.children.length < 6) candidates.add(el);
    }

    for (const el of candidates) {
      const text = (el.textContent || "").trim();
      if (!text || text.length > 160) continue;
      // Prefer marking individual author links inside a byline container.
      const links = [...el.querySelectorAll("a")].filter((a) => looksLikeName(clean(a.textContent)));
      if (links.length) {
        links.forEach((a) => mark(a, [clean(a.textContent)]));
        continue;
      }
      let names = known.length
        ? known.filter((_, i) => text.toLowerCase().includes(knownLower[i]))
        : splitNames(text);
      if (!names.length && known.length) names = splitNames(text);
      mark(el, names);
    }
  }

  // ----------------------------------------------------------- hover card
  const host = h("div", { id: "sth-card-host" });
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(h("style", { text: CARD_CSS() }));
  const card = h("div", { class: "card hidden" });
  shadow.append(card);
  let hideTimer = null, showTimer = null, currentEl = null;

  function ensureHost() { if (!host.isConnected) document.documentElement.append(host); }

  function position(el) {
    const r = el.getBoundingClientRect();
    const w = 360;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    let top = r.bottom + 8;
    card.style.left = left + "px";
    card.style.width = w + "px";
    card.style.top = top + "px";
    requestAnimationFrame(() => {
      const ch = card.getBoundingClientRect().height;
      if (top + ch > window.innerHeight - 8 && r.top - ch - 8 > 8) card.style.top = r.top - ch - 8 + "px";
    });
  }

  function fetchAuthor(name) {
    if (!cache.has(name)) {
      cache.set(name, new Promise((resolve) =>
        chrome.runtime.sendMessage({ type: "author", name, domain: DOMAIN }, (res) =>
          resolve(res || { ok: false, error: chrome.runtime.lastError?.message || "No response" }))));
    }
    return cache.get(name);
  }

  async function show(el) {
    let names;
    try { names = JSON.parse(el.getAttribute("data-sth-author")); } catch (_) { return; }
    currentEl = el;
    ensureHost();
    card.replaceChildren(h("div", { class: "head" }, h("div", { class: "brand", text: "Spot the Hype · author background" })),
      h("div", { class: "loading", text: `Looking up ${names.join(", ")}…` }));
    card.classList.remove("hidden");
    position(el);
    const results = await Promise.all(names.map(fetchAuthor));
    if (currentEl !== el) return;
    const body = [];
    results.forEach((res, i) => body.push(res.ok ? renderAuthor(res.data) : h("div", { class: "err", text: res.error })));
    const outlet = results.find((r) => r.ok && r.data.outlet)?.data.outlet;
    body.push(renderOutlet(outlet));
    card.replaceChildren(h("div", { class: "head" }, h("div", { class: "brand", text: "Spot the Hype · author background" })), ...body,
      h("div", { class: "foot", text: "Ask: what does this writer/outlet gain from this story?" }));
    position(el);
  }

  function renderAuthor(a) {
    const w = a.wikipedia;
    const sec = h("section", { class: "author" });
    const top = h("div", { class: "row" });
    if (w && w.thumbnail && a.confidence === "high") top.append(h("img", { src: w.thumbnail, alt: "" }));
    top.append(h("div", {},
      h("div", { class: "name", text: a.name }),
      w && w.description ? h("div", { class: "desc", text: w.description }) : null,
      a.confidence === "low" ? h("span", { class: "pill warn", text: "possible match — verify" }) : null,
      a.confidence === "high" ? h("span", { class: "pill ok", text: "Wikipedia match" }) : null));
    sec.append(top);
    if (w && w.extract) sec.append(h("p", { class: "extract", text: w.extract.length > 420 ? w.extract.slice(0, 417) + "…" : w.extract }));
    const facts = a.facts || {};
    const labels = { occupation: "Occupation", employer: "Employer(s)", educated_at: "Education" };
    const dl = h("dl");
    for (const [k, lab] of Object.entries(labels)) if (facts[k]?.length) dl.append(h("dt", { text: lab }), h("dd", { text: facts[k].join(", ") }));
    if (dl.children.length) sec.append(dl);
    if (a.note) sec.append(h("p", { class: "note", text: a.note }));
    const onSite = document.querySelector('a[rel="author"], a[href*="/author/"], a[href*="/authors/"], a[href*="/by/"]');
    const links = h("div", { class: "links" });
    if (w && w.url) links.append(h("a", { href: w.url, target: "_blank", rel: "noopener", text: "Wikipedia" }));
    if (onSite && onSite.href) links.append(h("a", { href: onSite.href, target: "_blank", rel: "noopener", text: "Author page" }));
    (a.links || []).forEach((l) => links.append(h("a", { href: l.url, target: "_blank", rel: "noopener", text: l.label })));
    sec.append(links);
    return sec;
  }

  function renderOutlet(o) {
    const sec = h("section", { class: "outlet" }, h("div", { class: "label", text: "Outlet" }));
    if (!o) {
      sec.append(h("p", { text: `${DOMAIN} isn't in our ownership list. Check its "About" page: who owns it, and how does it make money?` }));
      return sec;
    }
    sec.append(...[h("div", { class: "name small", text: o.name }),
      h("p", { text: `Owner: ${o.owner}` }),
      o.business_model ? h("p", { text: `Money: ${o.business_model}` }) : null,
      o.ai_ties ? h("p", { class: "ties", text: `AI ties: ${o.ai_ties}` }) : null].filter(Boolean));
    return sec;
  }

  function hideSoon() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { card.classList.add("hidden"); currentEl = null; }, 280);
  }

  document.addEventListener("mouseover", (e) => {
    if (!enabled) return;
    const el = e.target instanceof Element && e.target.closest("[data-sth-author]");
    if (!el) return;
    clearTimeout(hideTimer);
    if (el === currentEl) return;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => show(el), 350);
  }, true);
  document.addEventListener("mouseout", (e) => {
    const el = e.target instanceof Element && e.target.closest("[data-sth-author]");
    if (el && !(e.relatedTarget && el.contains(e.relatedTarget))) hideSoon();
  }, true);
  card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  card.addEventListener("mouseleave", hideSoon);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideSoon(); });

  // ------------------------------------------------------ article extract
  // The article body = the container with the most paragraph text.
  function articleRoot() {
    const candidates = [...document.querySelectorAll("article, main, [role=main], [itemprop=articleBody], .article-body, .story-body, .post-content")];
    let root = document.body, best = 0;
    for (const c of candidates) {
      const n = [...c.querySelectorAll("p")].reduce((s, p) => s + p.textContent.length, 0);
      if (n > best) { best = n; root = c; }
    }
    return root;
  }

  // ------------------------------------------------------ highlighting
  // Wrap numbers (yellow) and strong words (pink) in <mark> tags inside the article.
  function clearHighlights() {
    document.querySelectorAll("mark[data-sth]").forEach((m) => {
      const parent = m.parentNode;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize();
    });
  }

  function highlight(numbers, words) {
    clearHighlights();
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const terms = [
      ...numbers.map((t) => ({ t, kind: "num" })),
      ...words.map((t) => ({ t, kind: "word" })),
    ].filter((x) => x.t && x.t.length > 1);
    if (!terms.length) return;
    const kindOf = new Map(terms.map((x) => [x.t.toLowerCase(), x.kind]));
    const re = new RegExp("(" + terms.map((x) => esc(x.t)).sort((a, b) => b.length - a.length).join("|") + ")", "gi");

    const walker = document.createTreeWalker(articleRoot(), NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.parentElement.closest("script, style, mark, #sth-card-host") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    for (const node of nodes) {
      const text = node.nodeValue;
      re.lastIndex = 0;
      if (!re.test(text)) continue;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      while ((m = re.exec(text))) {
        frag.append(text.slice(last, m.index));
        const kind = kindOf.get(m[0].toLowerCase()) || "word";
        const mark = document.createElement("mark");
        mark.setAttribute("data-sth", kind);
        mark.textContent = m[0];
        frag.append(mark);
        last = m.index + m[0].length;
      }
      frag.append(text.slice(last));
      node.parentNode.replaceChild(frag, node);
    }
  }

  function extractArticle() {
    const headline =
      document.querySelector('meta[property="og:title"]')?.content ||
      document.querySelector("h1")?.textContent?.trim() || document.title;
    const root = articleRoot();
    const paragraphs = [];
    for (const p of root.querySelectorAll("p, li, blockquote")) {
      if (p.closest("nav, footer, aside, form, [class*='related' i], [class*='newsletter' i], [class*='comment' i], #sth-card-host")) continue;
      const text = p.textContent.replace(/\s+/g, " ").trim();
      if (text.length < 40) continue;
      paragraphs.push({ text, has_link: !!p.querySelector("a[href^='http']") });
      if (paragraphs.length >= 500) break;
    }
    const authors = new Set(metaAuthors());
    document.querySelectorAll("[data-sth-author]").forEach((el) => {
      try { JSON.parse(el.getAttribute("data-sth-author")).forEach((n) => authors.add(n)); } catch (_) {}
    });
    return { url: location.href, domain: DOMAIN, headline: headline.trim(), authors: [...authors].slice(0, 6), paragraphs };
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg.type === "extractArticle") {
      sendResponse(extractArticle());
      return false;
    }
    if (msg.type === "highlight") {
      msg.on ? highlight(msg.numbers, msg.words) : clearHighlights();
      return false;
    }
    if (msg.type === "setEnabled") {
      enabled = msg.enabled;
      if (!enabled) {
        card.classList.add("hidden");
        document.querySelectorAll("[data-sth-author]").forEach((el) => el.removeAttribute("data-sth-author"));
      } else scan();
    }
    return false;
  });

  // ----------------------------------------------------------- startup
  chrome.storage.sync.get({ hoverEnabled: true }, ({ hoverEnabled }) => {
    enabled = hoverEnabled;
    if (!enabled) return;
    scan();
    let t = null;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 800); })
      .observe(document.body, { childList: true, subtree: true });
  });

  function CARD_CSS() {
    return `
      :host { all: initial; }
      .card { position: fixed; z-index: 2147483647; box-sizing: border-box; max-height: 70vh; overflow: auto;
        background: #fffdf8; color: #1f2937; border: 1px solid #e5d9c3; border-radius: 12px;
        box-shadow: 0 12px 32px rgba(0,0,0,.18); padding: 12px 14px; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .hidden { display: none; }
      .brand { font-size: 11px; letter-spacing: .04em; text-transform: uppercase; color: #b45309; font-weight: 600; margin-bottom: 8px; }
      .loading { color: #6b7280; }
      section { padding: 8px 0; border-top: 1px solid #efe6d6; }
      section:first-of-type { border-top: 0; padding-top: 0; }
      .row { display: flex; gap: 10px; align-items: flex-start; }
      img { width: 52px; height: 52px; object-fit: cover; border-radius: 8px; flex: none; }
      .name { font-weight: 700; font-size: 15px; }
      .name.small { font-size: 13px; }
      .desc { color: #4b5563; }
      .pill { display: inline-block; margin-top: 3px; font-size: 10.5px; padding: 1px 7px; border-radius: 99px; }
      .pill.ok { background: #dcfce7; color: #166534; } .pill.warn { background: #fef3c7; color: #92400e; }
      .extract { margin: 6px 0; }
      p { margin: 4px 0; }
      dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 6px 0; }
      dt { color: #6b7280; } dd { margin: 0; }
      .note { color: #6b7280; font-style: italic; }
      .links { display: flex; flex-wrap: wrap; gap: 6px 10px; margin-top: 6px; }
      a { color: #1d4ed8; text-decoration: none; } a:hover { text-decoration: underline; }
      .label { font-size: 11px; text-transform: uppercase; color: #6b7280; letter-spacing: .04em; }
      .ties { background: #fff7ed; border-left: 3px solid #f59e0b; padding: 4px 8px; border-radius: 4px; }
      .err { color: #b91c1c; }
      .foot { margin-top: 6px; font-size: 11.5px; color: #92400e; }
    `;
  }
})();
