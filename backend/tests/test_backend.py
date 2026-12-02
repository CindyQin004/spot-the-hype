import sys
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

import author_lookup  # noqa: E402
from analyzer import analyze  # noqa: E402
from app import app  # noqa: E402

ARTICLE = {
    "headline": "AI could wipe out 300 million jobs, experts warn",
    "paragraphs": [
        {"text": "Artificial intelligence could replace 300 million jobs worldwide, a Goldman Sachs report said."},
        {"text": "Sam Altman said AI will be able to do most office work."},
        {"text": "An economist at Stanford said the evidence so far is limited."},
        {"text": "About 25% of tasks may be automated by 2030."},
    ],
}


def test_finds_numbers_with_source_and_prediction_flags():
    r = analyze(ARTICLE["headline"], ARTICLE["paragraphs"])
    nums = r["numbers"]
    assert len(nums) == 2
    assert nums[0]["source_mentioned"] is True and nums[0]["prediction"] is True
    assert nums[1]["number"].startswith("25")
    assert nums[1]["source_mentioned"] is False


def test_groups_quotes():
    r = analyze(ARTICLE["headline"], ARTICLE["paragraphs"])
    groups = [q["group"] for q in r["quotes"]]
    assert "AI / tech industry" in groups and "Researchers / data" in groups


def test_strong_words():
    r = analyze(ARTICLE["headline"], ARTICLE["paragraphs"])
    words = [w["word"] for w in r["strong_words"]]
    assert "wipe out" in words and "warn" not in words


def test_no_scores_in_output():
    r = analyze(ARTICLE["headline"], ARTICLE["paragraphs"])
    assert "overall" not in r and "score" not in str(r.keys())


def test_outlet_suffix_match():
    assert author_lookup.lookup_outlet("www.axios.com")["name"] == "Axios"
    assert author_lookup.lookup_outlet("example.org") is None


def test_normalize_name():
    assert author_lookup.normalize_name("By Jane Doe, Senior Editor") == "Jane Doe"


def test_author_lookup_offline_is_graceful():
    author_lookup.lookup_author.cache_clear()
    with mock.patch.object(author_lookup, "_wikipedia_match", side_effect=OSError("offline")):
        r = author_lookup.lookup_author("John Smith", "")
    assert r["wikipedia"] is None and r["links"]


def test_api():
    c = TestClient(app)
    r = c.post("/analyze", json={**ARTICLE, "domain": "wionews.com"})
    assert r.status_code == 200 and r.json()["outlet"]["name"] == "WION"
