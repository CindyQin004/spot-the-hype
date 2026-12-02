"""
Spot the Hype — local Python backend for the Chrome extension.

Run:
    pip install -r requirements.txt
    python app.py            # serves http://127.0.0.1:8000
"""
from __future__ import annotations

from typing import List, Optional

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from analyzer import analyze
from author_lookup import lookup_author, lookup_outlet

app = FastAPI(title="Spot the Hype API", version="1.0")

# The extension calls from a chrome-extension:// origin; allow only those plus localhost.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(chrome-extension://.*|http://(localhost|127\.0\.0\.1)(:\d+)?)$",
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class Paragraph(BaseModel):
    text: str
    has_link: bool = False


class ArticleIn(BaseModel):
    url: str = ""
    domain: str = ""
    headline: str = ""
    authors: List[str] = Field(default_factory=list)
    paragraphs: List[Paragraph] = Field(default_factory=list, max_length=600)


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/author")
def author(name: str = Query(..., min_length=2, max_length=120), domain: str = ""):
    return lookup_author(name, domain)


@app.get("/outlet")
def outlet(domain: str):
    return lookup_outlet(domain) or {}


@app.post("/analyze")
def analyze_article(article: ArticleIn):
    return analyze(
        headline=article.headline,
        paragraphs=[p.model_dump() for p in article.paragraphs],
        outlet=lookup_outlet(article.domain),
        authors=article.authors,
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
