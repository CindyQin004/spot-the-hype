"""
Article checker for AI-and-jobs news.

No scores. It only points out three things a careful reader should look at,
and leaves the judgment to the reader:
  1. Who is quoted?   (AI/tech companies vs. researchers/data vs. others)
  2. What numbers are used?  (is a source named? is it a prediction?)
  3. Strong / alarming words.
"""
import re

STRONG_WORDS = [
    "wipe out", "destroy", "replace", "eliminate", "obsolete", "apocalypse",
    "bloodbath", "terrifying", "nightmare", "crisis", "collapse", "panic",
    "mass layoffs", "mass unemployment", "no job is safe", "coming for",
    "warns", "warning", "shocking", "alarming", "doom", "catastroph",
]

NUMBER_RE = re.compile(
    r"\d[\d,.]*\s*(?:%|percent)"
    r"|\$?\d[\d,.]*\s*(?:million|billion|trillion)"
    r"|\b\d{1,3}(?:,\d{3})+\s+(?:jobs|workers|employees|people|layoffs)"
    r"|\b(?:one|two|three|four)\s+in\s+(?:two|three|four|five|ten)\b"
    r"|\b(?:half|a third|a quarter|two-thirds)\s+of\b",
    re.I,
)
SOURCE_WORDS = re.compile(
    r"\b(according to|report|study|survey|data|research|found|bureau|institute|university|analysis)\b", re.I)
PREDICTION_WORDS = re.compile(
    r"\b(will|could|may|might|would|by 20\d\d|expected to|predict\w*|forecast\w*|at risk|exposed)\b", re.I)
QUOTE_WORDS = re.compile(r"\b(said|says|told|warned|warns|predicted|predicts|according to|wrote)\b", re.I)

AI_INDUSTRY = re.compile(
    r"\b(Altman|Amodei|Huang|Droege|Zuckerberg|Musk|Nadella|Pichai|Suleyman|Hassabis|Jassy|Benioff|"
    r"OpenAI|Anthropic|Nvidia|NVIDIA|Scale AI|xAI|DeepMind|Microsoft|Google|Meta|Amazon|Salesforce|IBM|"
    r"Goldman Sachs|McKinsey|Accenture|Gartner|CEO)\b")

RESEARCH = re.compile(
    r"\b(economists?|professor|researchers?|study|university|Bureau of Labor Statistics|"
    r"Federal Reserve|Brookings|Stanford|Yale|MIT|ILO)\b", re.I)

QUESTIONS = [
    "Who is making this claim, and do they gain anything if people believe it?",
    "Can you find where each big number comes from?",
    "Is this something that already happened, or a prediction?",
    "Is anyone in the article offering a different view?",
]


def split_sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 3]


def who_is_quoted(sentence):
    if AI_INDUSTRY.search(sentence):
        return "AI / tech industry"
    if RESEARCH.search(sentence):
        return "Researchers / data"
    return "Other"


def analyze(headline, paragraphs, outlet=None, authors=None):
    sentences = []
    for p in paragraphs:
        for s in split_sentences(p.get("text", "")):
            sentences.append((s, p.get("has_link", False)))
    body = " ".join(s for s, _ in sentences)
    everything = (headline + " " + body).lower()

    # 1. Who is quoted
    quotes = [{"sentence": s, "group": who_is_quoted(s)} for s, _ in sentences if QUOTE_WORDS.search(s)]

    # 2. Numbers
    numbers = []
    for s, has_link in sentences:
        m = NUMBER_RE.search(s)
        if m:
            numbers.append({
                "sentence": s,
                "number": m.group(0).strip(),
                "source_mentioned": bool(SOURCE_WORDS.search(s)) or has_link,
                "prediction": bool(PREDICTION_WORDS.search(s)),
            })

    # 3. Strong words
    strong = [{"word": w, "count": everything.count(w)} for w in STRONG_WORDS if w in everything]
    strong.sort(key=lambda x: -x["count"])

    return {
        "headline": headline,
        "word_count": len(body.split()),
        "authors": authors or [],
        "outlet": outlet,
        "quotes": quotes[:15],
        "numbers": numbers[:15],
        "strong_words": strong,
        "questions": QUESTIONS,
    }
