"""
Author and outlet background lookup.

Sources (all free, no API key):
  * Wikipedia search + REST summary  -> short bio, photo, page link
  * Wikidata claims                  -> occupation, employer, education
  * outlets.json                     -> who owns the outlet and how it makes money
If a writer has no Wikipedia page (very common for staff reporters) we say so
and return search links instead of guessing.
"""
from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request
from functools import lru_cache
from pathlib import Path
from typing import Optional

UA = "SpotTheHype/1.0 (CSCI 345 student project; educational use)"
TIMEOUT = 6
JOURNO_WORDS = re.compile(
    r"\b(journalist|reporter|writer|editor|columnist|correspondent|author|economist|"
    r"commentator|analyst|blogger|broadcaster|anchor|podcaster|researcher|professor|"
    r"scientist|entrepreneur|executive|investor|businessman|businesswoman|historian)\b",
    re.I,
)

_OUTLETS = json.loads((Path(__file__).parent / "outlets.json").read_text(encoding="utf-8"))["outlets"]


def _get_json(url: str, params: dict) -> dict:
    full = url + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(full, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(r.read().decode("utf-8"))


# --------------------------------------------------------------------------- #
# Outlet
# --------------------------------------------------------------------------- #
def lookup_outlet(domain: str) -> Optional[dict]:
    """Match the longest known suffix, e.g. 'www.budgetlab.yale.edu' -> budgetlab.yale.edu."""
    host = (domain or "").lower().strip().lstrip(".")
    host = re.sub(r"^www\d?\.", "", host)
    parts = host.split(".")
    for i in range(len(parts) - 1):
        cand = ".".join(parts[i:])
        if cand in _OUTLETS:
            return {"domain": cand, **_OUTLETS[cand]}
    return None


# --------------------------------------------------------------------------- #
# Author
# --------------------------------------------------------------------------- #
def normalize_name(name: str) -> str:
    name = re.sub(r"^\s*(by|written by|reporting by)\s+", "", name or "", flags=re.I)
    name = re.sub(r"\s*\|.*$", "", name)               # "Jane Doe | Reporter"
    name = re.sub(r"[,;].*$", "", name)                # "Jane Doe, Senior Editor"
    name = re.sub(r"\s+", " ", name).strip(" -–—·")
    return name


def _tokens(s: str) -> set:
    return {t for t in re.findall(r"[a-zÀ-ɏ]+", s.lower()) if len(t) > 1}


def _wikipedia_match(name: str) -> Optional[dict]:
    data = _get_json("https://en.wikipedia.org/w/api.php", {
        "action": "query", "list": "search", "srsearch": f'"{name}"',
        "srlimit": 5, "format": "json", "utf8": 1,
    })
    want = _tokens(name)
    for hit in data.get("query", {}).get("search", []):
        title = hit["title"]
        if want and want <= _tokens(re.sub(r"\(.*?\)", "", title)):
            return _wikipedia_summary(title)
    return None


def _wikipedia_summary(title: str) -> Optional[dict]:
    url = "https://en.wikipedia.org/api/rest_v1/page/summary/" + urllib.parse.quote(title.replace(" ", "_"), safe="")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        s = json.loads(r.read().decode("utf-8"))
    if s.get("type") == "disambiguation":
        return None
    return {
        "title": s.get("title"),
        "description": s.get("description"),
        "extract": s.get("extract"),
        "thumbnail": (s.get("thumbnail") or {}).get("source"),
        "url": (s.get("content_urls") or {}).get("desktop", {}).get("page"),
        "wikidata_id": s.get("wikibase_item"),
    }


def _wikidata_facts(qid: str) -> dict:
    props = {"P106": "occupation", "P108": "employer", "P69": "educated_at"}
    ent = _get_json("https://www.wikidata.org/w/api.php", {
        "action": "wbgetentities", "ids": qid, "props": "claims", "format": "json",
    })["entities"][qid]["claims"]
    want: dict[str, list] = {}
    for p, key in props.items():
        for c in ent.get(p, [])[:4]:
            v = c.get("mainsnak", {}).get("datavalue", {}).get("value", {})
            if isinstance(v, dict) and v.get("id"):
                want.setdefault(key, []).append(v["id"])
    ids = sorted({i for v in want.values() for i in v})
    if not ids:
        return {}
    labels = _get_json("https://www.wikidata.org/w/api.php", {
        "action": "wbgetentities", "ids": "|".join(ids), "props": "labels",
        "languages": "en", "format": "json",
    })["entities"]
    lab = lambda i: labels.get(i, {}).get("labels", {}).get("en", {}).get("value", i)
    return {k: [lab(i) for i in v] for k, v in want.items()}


def search_links(name: str, domain: str = "") -> list:
    q = urllib.parse.quote_plus
    links = [
        {"label": "Web search", "url": f"https://www.google.com/search?q={q(name + ' journalist')}"},
        {"label": "Muck Rack", "url": f"https://muckrack.com/search/results?q={q(name)}"},
        {"label": "LinkedIn", "url": f"https://www.linkedin.com/search/results/all/?keywords={q(name)}"},
    ]
    if domain:
        site_query = 'site:%s "%s"' % (domain, name)
        links.insert(1, {"label": f"Other articles on {domain}", "url": "https://www.google.com/search?q=" + q(site_query)})
    return links


@lru_cache(maxsize=512)
def lookup_author(raw_name: str, domain: str = "") -> dict:
    name = normalize_name(raw_name)
    result = {
        "name": name,
        "wikipedia": None,
        "facts": {},
        "confidence": "none",
        "note": None,
        "outlet": lookup_outlet(domain),
        "links": search_links(name, domain),
        "errors": [],
    }
    if len(name) < 3 or len(name.split()) < 2:
        result["note"] = "Byline doesn't look like a full personal name (could be a desk or wire byline)."
        return result
    try:
        wiki = _wikipedia_match(name)
    except Exception as e:  # network errors shouldn't break the card
        result["errors"].append(f"Wikipedia lookup failed: {e}")
        wiki = None

    if wiki:
        text = f"{wiki.get('description') or ''} {wiki.get('extract') or ''}"
        result["wikipedia"] = wiki
        result["confidence"] = "high" if JOURNO_WORDS.search(text) else "low"
        if result["confidence"] == "low":
            result["note"] = "A Wikipedia page with this name exists, but it may be a different person. Verify before relying on it."
        if wiki.get("wikidata_id"):
            try:
                result["facts"] = _wikidata_facts(wiki["wikidata_id"])
            except Exception as e:
                result["errors"].append(f"Wikidata lookup failed: {e}")
    else:
        result["note"] = ("No Wikipedia page found. That's normal for most staff reporters — "
                          "check their author page and past articles to see what they usually cover.")
    return result
