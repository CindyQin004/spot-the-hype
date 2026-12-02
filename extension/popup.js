const $ = (id) => document.getElementById(id);
const DEFAULT_API = "http://127.0.0.1:8000";
let lastResult = null;

// Small helper to build HTML elements safely (no innerHTML).
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
};

function status(msg, err = false) {
  $("status").textContent = msg;
  $("status").className = "status" + (err ? " err" : "");
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function check() {
  $("analyze").disabled = true;
  $("result").replaceChildren();
  status("Reading the article…");
  try {
    const tab = await activeTab();
    let article;
    try {
      article = await chrome.tabs.sendMessage(tab.id, { type: "extractArticle" });
    } catch (_) {
      throw new Error("Can't read this page. Refresh the page and try again.");
    }
    const res = await chrome.runtime.sendMessage({ type: "analyze", article });
    if (!res || !res.ok) throw new Error(res ? res.error : "No response.");
    lastResult = res.data;
    render(res.data, article.domain);
    status("");
  } catch (e) {
    status(e.message, true);
  } finally {
    $("analyze").disabled = false;
  }
}

function box(title, count, children, open) {
  return h("details", { class: "box", ...(open ? { open: "" } : {}) },
    h("summary", {}, h("span", { text: title }), h("span", { class: "count", text: count })),
    h("div", { class: "inner" }, children.length ? children : h("div", { class: "empty", text: "Nothing found." })));
}

function render(r, domain) {
  const out = [];

  // Article + outlet info
  const o = r.outlet;
  out.push(h("div", { class: "info" },
    h("div", { class: "h", text: o ? o.name : domain }),
    h("div", { class: "m", text: o ? `Owned by ${o.owner}` : "Not in our outlet list — check its About page." }),
    o && o.ai_ties ? h("div", { class: "m", text: `AI ties: ${o.ai_ties}` }) : null,
    h("div", { class: "m", text: r.authors.length ? `By ${r.authors.join(", ")}` : "No author found" })));

  // Highlight toggle
  out.push(h("label", { class: "hl" },
    h("span", {}, h("input", { type: "checkbox", id: "hlToggle" }), " Highlight on page"),
    h("span", { class: "legend" },
      h("span", { style: "background:#fde68a", text: "numbers" }),
      h("span", { style: "background:#fecdd3", text: "strong words" }))));

  // 1. Who is quoted
  const groupClass = { "AI / tech industry": "t-ind", "Researchers / data": "t-res", Other: "t-oth" };
  out.push(box("Who is quoted?", r.quotes.length,
    r.quotes.map((q) => h("div", { class: "item" },
      h("span", { class: `tag ${groupClass[q.group]}`, text: q.group }), h("div", { text: q.sentence }))), true));

  // 2. Numbers
  out.push(box("Numbers used", r.numbers.length,
    r.numbers.map((n) => h("div", { class: "item" },
      h("span", { class: n.source_mentioned ? "tag t-src" : "tag t-nosrc", text: n.source_mentioned ? "source mentioned" : "no source in this sentence" }),
      n.prediction ? h("span", { class: "tag t-pred", text: "prediction" }) : null,
      h("div", { text: n.sentence })))));

  // 3. Strong words
  out.push(box("Strong words", r.strong_words.length,
    r.strong_words.length ? [h("div", { class: "words" }, r.strong_words.map((w) => h("span", { text: `${w.word} ×${w.count}` })))] : []));

  // Questions
  out.push(h("div", { class: "questions" }, h("b", { text: "Ask yourself" }),
    h("ol", {}, r.questions.map((q) => h("li", { text: q })))));

  $("result").replaceChildren(...out);
  $("hlToggle").addEventListener("change", toggleHighlight);
}

async function toggleHighlight(e) {
  const tab = await activeTab();
  const on = e.target.checked && lastResult;
  chrome.tabs.sendMessage(tab.id, {
    type: "highlight",
    on: !!on,
    numbers: on ? lastResult.numbers.map((n) => n.number) : [],
    words: on ? lastResult.strong_words.map((w) => w.word) : [],
  }).catch(() => {});
}

document.addEventListener("DOMContentLoaded", async () => {
  const { hoverEnabled, apiBase } = await chrome.storage.sync.get({ hoverEnabled: true, apiBase: DEFAULT_API });
  $("hover").checked = hoverEnabled;
  $("api").value = apiBase;

  $("analyze").addEventListener("click", check);
  $("hover").addEventListener("change", async (e) => {
    await chrome.storage.sync.set({ hoverEnabled: e.target.checked });
    const tab = await activeTab();
    chrome.tabs.sendMessage(tab.id, { type: "setEnabled", enabled: e.target.checked }).catch(() => {});
  });
  $("save").addEventListener("click", async () => {
    await chrome.storage.sync.set({ apiBase: $("api").value.trim() || DEFAULT_API });
    const res = await chrome.runtime.sendMessage({ type: "health" });
    status(res && res.ok ? "Saved — backend reachable." : "Saved, but backend not reachable.", !(res && res.ok));
  });

  const ping = await chrome.runtime.sendMessage({ type: "health" });
  if (!ping || !ping.ok) status("Backend not running. Start it: cd backend && python app.py", true);
});
