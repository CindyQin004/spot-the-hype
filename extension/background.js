// Service worker: the only place that talks to the Python backend.
const DEFAULT_API = "http://127.0.0.1:8000";

async function apiBase() {
  const { apiBase } = await chrome.storage.sync.get({ apiBase: DEFAULT_API });
  return apiBase.replace(/\/+$/, "");
}

async function call(path, init) {
  const base = await apiBase();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(base + path, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`Backend returned HTTP ${res.status}`);
    return { ok: true, data: await res.json() };
  } catch (e) {
    const msg = e.name === "AbortError" ? "Backend timed out" : e.message;
    return { ok: false, error: `${msg}. Is the Python backend running at ${base}? (cd backend && python app.py)` };
  } finally {
    clearTimeout(t);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "author") {
    const q = new URLSearchParams({ name: msg.name, domain: msg.domain || "" });
    call(`/author?${q}`).then(sendResponse);
    return true;
  }
  if (msg.type === "analyze") {
    call("/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(msg.article),
    }).then(sendResponse);
    return true;
  }
  if (msg.type === "health") {
    call("/health").then(sendResponse);
    return true;
  }
  return false;
});
