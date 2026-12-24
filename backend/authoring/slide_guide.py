"""What the slide author is told: how a good slide reads, and the figures it can ask for.

Kept apart from ``author.py`` (the calls) because this text is what gets tuned: scripts/slide_lab.py builds slides
from it with any model and lays them out for a look.
"""

from __future__ import annotations

AUTHOR_SYSTEM = (
    "You write lecture slides the way the best textbook authors do: one idea, one figure that shows it, and very few "
    "words. A layout engine draws what you describe, so you never place anything. Return only the JSON requested."
)

WRITING = """HOW A SLIDE READS
- headline: the point of the slide as a plain sentence of 5 to 10 words, sentence case, no colon. Say what is true
  ("Later money shrinks more"), not what the slide is about ("Discounting overview").
- figure: the slide IS its figure. Choose the one that makes the headline visible at a glance.
- notes: 0 to 2 short remarks, at most 18 words each, for what the figure can't show: why, or what to look at. Never
  repeat the headline, describe the figure, or add a summary. No note is better than a weak one.
- ask: one question that makes the student predict or explain, at most 18 words, not answered anywhere on this slide.
  Empty on title, overview and summary slides.
- lede: almost always empty. Only a title slide needs one, at most 12 words.
- Write as you would say it to a friend: whole sentences with a subject and a verb and concrete things in them. "A 5% bond
  can't compete with a new 7% one", not "Decreased competitiveness of legacy instruments". This goes for every line in a
  figure too.
- Numbers are digits everywhere: $2, 0.5, 80%, never "two dollars" or "zero point five".
- Plain words, short sentences, no exclamation marks, no "Key takeaway:", no "Pause & think", no rhetoric.
- Mark-up inside text: **bold** for a term being defined, ==highlight== for the ONE thing to remember on the slide (a
  number or 2 to 4 words), $...$ for maths, `code`.
- Colours carry meaning: use the same tone for the same thing in the figure and leave everything else without one.
  Tones: blue, green, amber, red, violet, grey. Red is for what goes wrong, green for what works."""

NUMBERS = """NUMBERS ARE COMPUTED, NOT TYPED
- Put the slide's quantities in `values` ({"id":"r","label":"Market rate","value":7,"format":"1%"}) and its formulas in
  `formulas` ("price(r) = sum(t,1,n, c/(1+r/100)^t) + 1000/(1+r/100)^n"). Then use them everywhere: in curves, counts and
  bars, and inside any text as <<formula|format>>: "worth <<price(r)|$0>> today". Never write out by hand a number that a
  formula gives.
- Formulas have + - * / ^ ( ), comparisons, cond ? a : b, and exp ln log2 log10 sqrt abs min max round floor ceil sin cos
  tan tanh sigmoid ncdf npdf choose(n,k) fact(n) mod(a,b) sum(i,from,to,term) prod(i,from,to,term). `ln` and `log` are the
  natural logarithm. A curve's own variable is x.
- format is what stands around the number and how many decimals: "$0" gives $918, "1%" gives 7.0%, "0 ms" gives 12 ms.
  7 with "%" prints 7%: percentages are written as 7, not 0.07.
- Give a value `min` and `max` when moving it teaches something (at most 2 per slide): the student gets a slider, and the
  figure and every <<number>> follow. A plot point whose x is such a value's id can be dragged along the curve. This is the
  best thing a slide can do, so use it whenever the figure depends on a quantity. A headline must stay true when the value
  moves, and must not quote a number that would change."""

FIGURES = """FIGURES (choose one; every field not shown as optional is needed)
plot: how one quantity depends on another. Curves are formulas in x.
  {"type":"plot","x":{"label":"Market rate","min":1,"max":12,"format":"%"},"y":{"label":"Price","format":"$"},
   "curves":[{"name":"Price","f":"price(x)"}],"points":[{"x":"r","label":"<<r|1%>> market: <<price(r)|$0>>","tone":"red","drop":true}]}
  Optional: x/y "log":true; curve "dashed","tone"; "data":[{"name":"","points":[[1,2],[2,3]],"line":true}] for measured
  values; "rules":[{"x":5,"label":""}] for a threshold; "bands":[{"from":0,"to":3,"label":""}]; "area":{"under":"curve name","from":0,"to":2,"label":""}.
  A curve is a real relation or measured data. Never invent one to illustrate a story; choose another figure.
  At most 3 curves with short names (they are printed at the curve's end), at most 3 points.
bars: compare 2 to 7 amounts. {"type":"bars","format":"0 ms","bars":[{"label":"Database","value":120,"tone":"red","note":"optional"}]}
  A bar can be split: "parts":[{"label":"Sick","value":9,"tone":"red"}] instead of "value".
dots: a percentage as people, one dot each. {"type":"dots","groups":[{"label":"sick and tested positive","count":"N*p/100","tone":"red"},
  {"label":"everyone else","count":"N-N*p/100","tone":"grey"}]} Groups add up to a whole of 100 to 1000. Only for real
  proportions that a formula gives, never an invented poll or opinion.
flow: a process or a system. {"type":"flow","nodes":[{"id":"c","label":"Cache","sub":"1 ms","shape":"store"},{"id":"d","label":"Database"}],
  "edges":[{"from":"c","to":"d","label":"on a miss"}]} 3 to 8 nodes, labels of 1 to 3 words, sub up to 4 words.
  shape: box, round (start or end), choice (a question), store (data at rest). "dashed":true for a side path.
sequence: who says what to whom over time. {"type":"sequence","actors":["App","Cache","DB"],"messages":[{"from":0,"to":1,"label":"GET user:42"}]}
tree: decisions, probabilities, recursion. {"type":"tree","nodes":[{"id":"a","label":"1,000 people"},{"id":"b","label":"10 sick","parent":"a","edge":"1%"}]}
  At most 4 levels and 8 leaves.
timeline: {"type":"timeline","events":[{"at":"2017","title":"Attention","text":"up to 8 words"}]} 3 to 7 events.
cells: things in a row (tokens, an array, memory), with arcs between them or spans under them.
  {"type":"cells","cells":[{"label":"The"},{"label":"cat","tone":"blue"}],"arcs":[{"from":1,"to":0,"label":"0.7","weight":0.7}],"spans":[{"from":0,"to":1,"label":"window"}]}
grid: a matrix or heat map. {"type":"grid","rows":["The","cat"],"cols":["The","cat"],"cells":[[1,"–"],[0.12,0.88]],"format":"2","focus":[[1,1]]}
table: compare 2 to 5 things on 2 to 4 properties. {"type":"table","cols":["Strategy","Writes","Use it when"],"rows":[["Cache-aside","50 ms","reads dominate"]],"focus_row":0}
  Cells of at most 5 words.
equation: one formula, its parts explained. {"type":"equation","parts":[{"tex":"P"},{"tex":"="},{"tex":"\\\\frac{C}{(1+r)^t}","note":"a coupon, shrunk by the wait"}]}
  2 to 4 parts with a note of at most 8 words. Single letters, as in a textbook, not variable names.
steps: a calculation worked line by line. {"type":"steps","steps":[{"say":"Discount year one","tex":"\\\\frac{50}{1.07}","out":"<<50/1.07|$2>>"}]}
  3 to 5 steps; the last one is the answer.
versus: two sides. {"type":"versus","left":{"title":"","lines":["",""]},"right":{"title":"","lines":["",""]}} At most 2 lines a side,
  each a sentence with a number or a concrete thing in it.
  With "myth":true the left title is a tempting wrong belief, written as the belief itself; it gets crossed out.
code: {"type":"code","code":"...","notes":[{"line":3,"to":4,"text":"what these lines do"}]} At most 14 lines and 3 notes.
number: one number that matters. {"type":"number","before":"A 10-year bond, when rates rise 1%","value":"−8%","caption":""}
points: 2 to 4 things to keep, for a summary, goals or exercises. {"type":"points","numbered":true,"items":[{"title":"up to 9 words","text":"optional, up to 14 words"}]}
drawing: only when nothing above can show it (a geometry sketch, an organ, a circuit): {"type":"drawing","svg":"<svg viewBox='0 0 1000 560'>...</svg>"}
  Use font-size 24 or more, var(--s-ink), var(--s-blue), var(--s-red), var(--s-green), var(--s-line) for colours, and give important
  parts a data-anchor name."""

EXAMPLE = """ONE GOOD SLIDE (from another lecture, for the voice and the density)
{"headline":"Twice the speed takes four times the road",
 "figure":{"type":"plot","x":{"label":"Speed","min":0,"max":130,"format":"0 km/h"},"y":{"label":"Braking distance","format":"0 m"},
  "curves":[{"name":"Dry road","f":"brake(x)"},{"name":"Rain","f":"brake(x)*0.7/0.4","tone":"grey","dashed":true}],
  "points":[{"x":"v","label":"<<v|0 km/h>>: <<brake(v)|0 m>>","tone":"red","drop":true}]},
 "notes":["Speed is squared in the formula, so the last 10 km/h cost the most road."],
 "ask":"You brake from 100 instead of 50. Why isn't the distance just double?",
 "values":[{"id":"v","label":"Your speed","value":60,"min":20,"max":130,"step":5,"format":"0 km/h"}],
 "formulas":["brake(v) = (v/3.6)^2 / (2*0.7*9.81)"]}"""

ROLE_IDEAS = {
    "title": "headline: the lecture's question or claim in at most 9 words. lede: up to 12 words. figure: the one curve, "
    "flow or picture the whole lecture is about, kept bare: no points, notes or marks. Never a route, table, versus or list.",
    "intro": "One everyday situation the student already understands that behaves the same way, with its figure.",
    "why": "What goes wrong without this idea, as an amount: bars, dots or a number.",
    "prerequisites": "points: each thing they need, as one short sentence that reminds rather than defines.",
    "objectives": "points: what they will be able to do, each starting with a verb.",
    "summary": "points, numbered, 2 to 4: each a sentence that would still make sense a year later. No notes, no ask.",
    "worked_example": "steps with the lecture's own example, or a plot of it with a value to move.",
    "misconception": "versus with myth true, or a figure in which the wrong belief visibly fails.",
    "comparison": "table, or two curves on one plot with where they cross.",
    "derivation": "steps or an annotated equation: only the moves that matter.",
    "synthesis": "One flow that ties the chapters' ideas together.",
    "practice": "points, numbered: 2 or 3 problems from easy to real. Each title is the whole problem with its numbers and "
    "ends in a question: 'A 10-year bond pays 4%. The market moves to 6%. What is it worth now?' No answers, no ask.",
}
