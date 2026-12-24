"""Is this the same concept under another name? "KV Caching" is "Key-Value Cache (KV Cache)"; "write-through" is not
"write-back".

Rules only, no model, so it runs on every read of the map. It leans towards keeping things apart: a wrong merge would
credit a student with knowing something they never studied. What rules can't see ("Gaussian" is "normal", "Shannon
entropy" is "entropy") is left to the linker (``linker.py``), whose findings are stored.

``evals/concept_links.py`` scores this file on labelled pairs; run it after any change here.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

_LITTLE = frozenset("the a an of and in on for to with by vs versus".split())
# Words that say what sort of thing a concept is, which one lecture adds and the next leaves out.
_KIND = frozenset("function method model process problem property technique algorithm concept principle notation formula "
                  "equation framework mechanism basics loss effect phenomenon".split())
_SAME_WORD = {"theorem": "rule", "gaussian": "normal", "optimise": "optimize"}
_MIN_KIND_REST = 5  # "softmax function" is softmax; a "hash function" is not a hash
_MIN_PREFIX = 7  # "backprop"


def _words(name: str) -> list[str]:
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode() or name
    text = re.sub(r"['`]s?\b", "", text)
    text = re.split(r"\s+as\s+", text, maxsplit=1)[0]  # "dot products as similarity"
    return re.findall(r"[A-Za-z0-9]+\*?", text)


def _is_acronym(word: str) -> bool:
    core = word[:-1] if word.endswith("s") else word
    return len(core) >= 2 and core.isupper() and any(c.isalpha() for c in core)


def _stem(word: str) -> str:
    """A light stemmer: enough for cache / caching / cached, balancer / balancing, optimisation / optimization."""
    if _is_acronym(word):
        return word.removesuffix("s").lower()
    w = word.lower()
    w = re.sub(r"is(ation|ing|e|ed|er)s?$", r"iz\1", w) if len(w) > 7 else w
    w = re.sub(r"ies$", "y", w) if len(w) > 4 else w
    w = re.sub(r"(ss|sh|ch|x|z)es$", r"\1", w)
    if w.endswith("s") and not w.endswith(("ss", "us", "is")) and len(w) > 3:
        w = w[:-1]
    w = _SAME_WORD.get(w, w)
    w = re.sub(r"ization$", "iz", w)
    for ending in ("ing", "er", "ed"):
        if w.endswith(ending) and len(w) - len(ending) >= 3 and re.search(r"[aeiouy]", w[: -len(ending)]):
            w = w[: -len(ending)]
            if len(w) > 3 and w[-1] == w[-2] and w[-1] not in "ls":  # logging -> log, but cell, class
                w = w[:-1]
            break
    return w.removesuffix("e")


def _stems(words: list[str]) -> tuple[str, ...]:
    return tuple(_stem(w) for w in words if w.lower() not in _LITTLE)


def _without_kind(words: list[str]) -> tuple[str, ...]:
    """Drop a closing word like "function" when what is left still names something by itself."""
    stems, rest = _stems(words), [w for w in words if w.lower() not in _LITTLE][:-1]
    enough = len(rest) > 1 or (rest and (_is_acronym(rest[0]) or len(rest[0]) >= _MIN_KIND_REST))
    return stems[:-1] if enough and stems[-1] in _KIND_STEMS else stems


_KIND_STEMS = frozenset(_stem(k) for k in _KIND)


@lru_cache(maxsize=4096)
def _forms(name: str) -> tuple[tuple[str, ...], ...]:
    """The name and what it gives in brackets, each as word lists. A single letter, as in "Query (Q)", names nothing."""
    inside = re.findall(r"\(([^()]*)\)", name)
    out = [tuple(_words(re.sub(r"\([^()]*\)", " ", name)))]
    out += [tuple(_words(part)) for part in inside if len(part.strip()) > 1]
    return tuple(f for f in out if f)


def _contract(words: tuple[str, ...], acronyms: list[str]) -> list[str]:
    """Write out-loud words as the acronym the other name uses: "least recently used eviction" -> "LRU eviction"."""
    out = list(words)
    for acronym in acronyms:
        n = len(acronym)
        for i in range(len(out) - n + 1):
            run = out[i : i + n]
            if "".join(w[0] for w in run).upper() == acronym and not any(_is_acronym(w) for w in run):
                out[i : i + n] = [acronym]
                break
    return out


def _same_form(a: tuple[str, ...], b: tuple[str, ...]) -> bool:
    said = [w.removesuffix("s") for w in a if _is_acronym(w)], [w.removesuffix("s") for w in b if _is_acronym(w)]
    x, y = _without_kind(_contract(a, said[1])), _without_kind(_contract(b, said[0]))
    if not x or not y:
        return False
    if x == y or "".join(x) == "".join(y):  # back-propagation, backpropagation
        return True
    if len(x) == len(y) == 1:
        short, long = sorted((x[0], y[0]), key=len)
        return len(short) >= _MIN_PREFIX and long.startswith(short)
    return False


def same_concept(a: str, b: str) -> bool:
    return any(_same_form(x, y) for x in _forms(a) for y in _forms(b))


@lru_cache(maxsize=4096)
def keys(name: str) -> frozenset[str]:
    """Two names of one concept always share a key, so only names that share one need comparing."""
    out: set[str] = set()
    for form in _forms(name):
        words = list(form)
        joined = "".join(_without_kind(words))
        out |= {joined, joined[:_MIN_PREFIX]}
        out |= {w.removesuffix("s").lower() for w in words if _is_acronym(w)}
        for n in range(2, min(6, len(words)) + 1):
            for i in range(len(words) - n + 1):
                out.add("".join(w[0] for w in words[i : i + n]).lower())
    return frozenset(k for k in out if len(k) > 1)
