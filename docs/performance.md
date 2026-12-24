# Performance

How fast k-meleon reads and writes values, and how fast the editor answers on a large document: the benchmark, how to run it,
and its results.

## The benchmark

`npm run bench` (not part of CI) times, in Node, reading (`readValue()`) and writing (`writeValue()`) each text type on the
corpora of [`test/helpers/corpora.ts`](../test/helpers/corpora.ts) at three sizes, and the paginator of the screenplay; then, in
Chromium (Playwright, the build of the components), the paths of `<km-editor>` on a large document: the initial load (`value`
set, to the next frame), a keystroke (from `keydown` to a `kmInput` listener that reads `detail.value`, and to the next frame),
the source view opened and closed, select-all then copy, and `printLayout()` of a screenplay. Each time is the median of five
runs after a warm-up, with the fastest and the slowest; a garbage collection runs before each run in Node.

```sh
npm run build                      # the browser part loads the build
export PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chrome   # optional: a Chromium of the machine
npm run bench                      # everything (about ten minutes)
npm run bench -- --node --largest  # Node only, the largest size of each corpus
npm run bench -- --filter 'lines|emails' --runs 3
npm run bench -- --json after.json --compare before.json   # with the speed-up against an earlier run
npm run bench -- --golden check    # the outputs of every corpus at every size, against test/golden/corpora.json
```

The corpora: a long Markdown document as people write them (headings, soft-wrapped paragraphs, emphasis, links, lists, tasks,
quotes, code, emails), Markdown of 160,000 lines (one paragraph of lines, paragraphs, lazy quote lines, email autolinks, soft
breaks with marks, nested loose lists), plain text, a BBCode thread, a wiki article, an adversarial wiki input (`[http://a `
repeated) and a screenplay of 120 pages (and 30, 480).

## The golden check

Optimizations must not change what is read or written. [`test/golden/golden.spec.ts`](../test/golden/golden.spec.ts) (part of
`npm test`) hashes, in groups, the documents read (as JSON), the values written and the pages of the screenplays for the corpora
at a small size, the CommonMark cases, adversarial inputs, and seeded random values and documents of every type; the hashes
(`test/golden/cases.json`) were recorded on main before KM-29. `npm run bench -- --golden check` does the same for every corpus
at every size (`test/golden/corpora.json`).

## Results

Main at 490ee74 (KM-26, before) and the branch of KM-29 (after), on a 4-core Linux container (a virtual machine shared with
other work), Node 22, Chromium 1243; medians of five runs. The machine is noisy: a case run twice moves by 10 to 40 % (the
paginator, which KM-29 does not change, by as much), so a speed-up of less than about 1.3× is no change. The cases below 1×
were run again, main and the branch in turn in one process (60 runs each): the branch equal or faster (the 81 KB document read
in 38.8 ms against 38.7 at best, 61.8 against 67.6 for the median; the screenplay keystroke to the `kmInput` value, in two
runs of 15 in Chromium, 39.7 and 38.5 ms on main against 29.0 and 26.6 on the branch). The fastest and slowest times of each run
are in the JSON files `--json` writes.

| Case                                                            |            Size | Before (ms) | After (ms) | Speed-up |
| --------------------------------------------------------------- | --------------: | ----------: | ---------: | -------: |
| read: markdown document (81 KB)                                 |    100 sections |        79.1 |       86.9 |     0.9× |
| write: markdown document (81 KB)                                |    100 sections |         187 |        104 |     1.8× |
| read: markdown document (331 KB)                                |    400 sections |         285 |        252 |     1.1× |
| write: markdown document (331 KB)                               |    400 sections |         555 |        324 |     1.7× |
| read: markdown document (1347 KB)                               |  1,600 sections |         900 |        625 |     1.4× |
| write: markdown document (1347 KB)                              |  1,600 sections |        2071 |        719 |     2.9× |
| read: lines (117 KB)                                            |    10,000 lines |        99.7 |       53.3 |     1.9× |
| write: lines (117 KB)                                           |    10,000 lines |         311 |       87.2 |     3.6× |
| read: lines (469 KB)                                            |    40,000 lines |         352 |        244 |     1.4× |
| write: lines (469 KB)                                           |    40,000 lines |        1135 |        372 |     3.0× |
| read: lines (1875 KB)                                           |   160,000 lines |        1718 |        619 |     2.8× |
| write: lines (1875 KB)                                          |   160,000 lines |        4936 |       1304 |     3.8× |
| read: paragraphs (63 KB)                                        |    10,000 lines |        56.9 |       30.7 |     1.9× |
| write: paragraphs (63 KB)                                       |    10,000 lines |         102 |       70.3 |     1.5× |
| read: paragraphs (254 KB)                                       |    40,000 lines |         194 |        161 |     1.2× |
| write: paragraphs (254 KB)                                      |    40,000 lines |         304 |        240 |     1.3× |
| read: paragraphs (1016 KB)                                      |   160,000 lines |         594 |        420 |     1.4× |
| write: paragraphs (1016 KB)                                     |   160,000 lines |        1178 |        520 |     2.3× |
| read: lazy quote (29 KB)                                        |    10,000 lines |        97.1 |       42.1 |     2.3× |
| write: lazy quote (29 KB)                                       |    10,000 lines |         281 |       68.8 |     4.1× |
| read: lazy quote (117 KB)                                       |    40,000 lines |         251 |        150 |     1.7× |
| write: lazy quote (117 KB)                                      |    40,000 lines |         898 |        277 |     3.2× |
| read: lazy quote (469 KB)                                       |   160,000 lines |        1017 |        486 |     2.1× |
| write: lazy quote (469 KB)                                      |   160,000 lines |        2684 |       1558 |     1.7× |
| read: emails (78 KB)                                            |    10,000 lines |         160 |        109 |     1.5× |
| write: emails (78 KB)                                           |    10,000 lines |         466 |        373 |     1.3× |
| read: emails (313 KB)                                           |    40,000 lines |         519 |        352 |     1.5× |
| write: emails (313 KB)                                          |    40,000 lines |        1068 |       1097 |     1.0× |
| read: emails (1250 KB)                                          |   160,000 lines |        1512 |       1325 |     1.1× |
| write: emails (1250 KB)                                         |   160,000 lines |        5053 |       3966 |     1.3× |
| read: soft breaks (93 KB)                                       |    10,000 lines |         190 |        211 |     0.9× |
| write: soft breaks (93 KB)                                      |    10,000 lines |         564 |        424 |     1.3× |
| read: soft breaks (371 KB)                                      |    40,000 lines |         765 |        514 |     1.5× |
| write: soft breaks (371 KB)                                     |    40,000 lines |        2578 |       1442 |     1.8× |
| read: soft breaks (1484 KB)                                     |   160,000 lines |        3022 |       2242 |     1.3× |
| write: soft breaks (1484 KB)                                    |   160,000 lines |       10526 |       5654 |     1.9× |
| read: nested loose lists (34 KB)                                |    10,000 lines |        91.2 |        123 |     0.7× |
| write: nested loose lists (34 KB)                               |    10,000 lines |        77.5 |       78.3 |     1.0× |
| read: nested loose lists (137 KB)                               |    40,000 lines |         267 |        239 |     1.1× |
| write: nested loose lists (137 KB)                              |    40,000 lines |         298 |        240 |     1.2× |
| read: nested loose lists (547 KB)                               |   160,000 lines |         934 |        855 |     1.1× |
| write: nested loose lists (547 KB)                              |   160,000 lines |        1512 |       1185 |     1.3× |
| read: plain text (282 KB)                                       |    10,000 lines |        48.2 |       46.5 |     1.0× |
| write: plain text (282 KB)                                      |    10,000 lines |         149 |       82.5 |     1.8× |
| read: plain text (1161 KB)                                      |    40,000 lines |         255 |        116 |     2.2× |
| write: plain text (1161 KB)                                     |    40,000 lines |         492 |        298 |     1.7× |
| read: plain text (4735 KB)                                      |   160,000 lines |         654 |        493 |     1.3× |
| write: plain text (4735 KB)                                     |   160,000 lines |        2383 |       1058 |     2.3× |
| read: bbcode thread (38 KB)                                     |       100 posts |        24.7 |       13.4 |     1.8× |
| write: bbcode thread (38 KB)                                    |       100 posts |        44.3 |       29.1 |     1.5× |
| read: bbcode thread (147 KB)                                    |       400 posts |        82.4 |       53.4 |     1.5× |
| write: bbcode thread (147 KB)                                   |       400 posts |         184 |       92.4 |     2.0× |
| read: bbcode thread (597 KB)                                    |     1,600 posts |         248 |        187 |     1.3× |
| write: bbcode thread (597 KB)                                   |     1,600 posts |         662 |        414 |     1.6× |
| read: wiki article (68 KB)                                      |    100 sections |        33.0 |       27.7 |     1.2× |
| write: wiki article (68 KB)                                     |    100 sections |         133 |       73.1 |     1.8× |
| read: wiki article (274 KB)                                     |    400 sections |         145 |       91.9 |     1.6× |
| write: wiki article (274 KB)                                    |    400 sections |         424 |        181 |     2.3× |
| read: wiki article (1078 KB)                                    |  1,600 sections |         454 |        311 |     1.5× |
| write: wiki article (1078 KB)                                   |  1,600 sections |        1407 |        587 |     2.4× |
| read: wiki unclosed [http (122 KB)                              |  12,500 repeats |        63.7 |       27.8 |     2.3× |
| write: wiki unclosed [http (122 KB)                             |  12,500 repeats |        69.6 |       10.3 |     6.7× |
| read: wiki unclosed [http (488 KB)                              |  50,000 repeats |         194 |       93.2 |     2.1× |
| write: wiki unclosed [http (488 KB)                             |  50,000 repeats |         300 |       40.7 |     7.4× |
| read: wiki unclosed [http (1953 KB)                             | 200,000 repeats |         529 |        416 |     1.3× |
| write: wiki unclosed [http (1953 KB)                            | 200,000 repeats |        1638 |        177 |     9.3× |
| read: screenplay (31 KB)                                        |        30 pages |        9.16 |       5.00 |     1.8× |
| write: screenplay (31 KB)                                       |        30 pages |        26.9 |       10.9 |     2.5× |
| paginate: screenplay (31 KB)                                    |        30 pages |        18.4 |       15.2 |     1.2× |
| read: screenplay (123 KB)                                       |       120 pages |        15.1 |       11.9 |     1.3× |
| write: screenplay (123 KB)                                      |       120 pages |        74.2 |       35.9 |     2.1× |
| paginate: screenplay (123 KB)                                   |       120 pages |        77.2 |       56.3 |     1.4× |
| read: screenplay (494 KB)                                       |       480 pages |        59.4 |       52.3 |     1.1× |
| write: screenplay (494 KB)                                      |       480 pages |         204 |        133 |     1.5× |
| paginate: screenplay (494 KB)                                   |       480 pages |         330 |        222 |     1.5× |
| browser: markdown document (331 KB): load                       |    400 sections |         890 |        546 |     1.6× |
| browser: markdown document (331 KB): keystroke to kmInput value |    400 sections |         629 |       45.2 |    13.9× |
| browser: markdown document (331 KB): keystroke to next frame    |    400 sections |         657 |       64.1 |    10.2× |
| browser: markdown document (331 KB): source view open           |    400 sections |         860 |        222 |     3.9× |
| browser: markdown document (331 KB): source view close          |    400 sections |        1146 |        829 |     1.4× |
| browser: markdown document (331 KB): select-all and copy        |    400 sections |         650 |        358 |     1.8× |
| browser: plain text (282 KB): load                              |    10,000 lines |         396 |        243 |     1.6× |
| browser: plain text (282 KB): keystroke to kmInput value        |    10,000 lines |         195 |       46.1 |     4.2× |
| browser: plain text (282 KB): keystroke to next frame           |    10,000 lines |         209 |       63.1 |     3.3× |
| browser: plain text (282 KB): select-all and copy               |    10,000 lines |         210 |        161 |     1.3× |
| browser: screenplay (123 KB): load                              |       120 pages |         180 |        157 |     1.1× |
| browser: screenplay (123 KB): keystroke to kmInput value        |       120 pages |        60.1 |       83.8 |     0.7× |
| browser: screenplay (123 KB): keystroke to next frame           |       120 pages |        81.6 |       93.3 |     0.9× |
| browser: screenplay (123 KB): source view open                  |       120 pages |         184 |        170 |     1.1× |
| browser: screenplay (123 KB): source view close                 |       120 pages |         275 |        265 |     1.0× |
| browser: screenplay (123 KB): select-all and copy               |       120 pages |         120 |        101 |     1.2× |
| browser: screenplay (123 KB): printLayout()                     |       120 pages |         144 |        121 |     1.2× |

## What made it faster

- **The value after a keystroke.** `<km-editor>` sets its form value on each change, which wrote the whole document. The
  engine now keeps the JSON of each top-level block by node (ProseMirror keeps the nodes an edit does not touch), and the
  syntax engine keeps, for each block, the block fitted to the schema and what it was written as, by the container written
  before it (the only thing around a block that changes how it is written: a list after a list changes its marker). An edit
  writes the blocks it changed and joins the others; the separators between blocks are computed again, so the string is the
  one writing the whole document gives (`test/golden/cached-write.spec.ts` checks it after each of hundreds of random edits of
  every type). Types with a codec (the screenplay's Fountain, whose elements depend on their neighbours), markup syntaxes,
  comment rules, and documents whose blocks do not fit on their own are written whole, as before. The caret mapping of the
  source view writes its documents with a sentinel the same way. Nothing changes in the events: `kmInput` and `kmChange` give
  the same `value`.
- **The inline writer** checks what it wrote by reading it back and comparing the two: the comparison is now of compact
  signatures (the text, and the runs of marks by their keys) instead of an entry per character, with the old entries built
  only for the rare fallbacks; mark keys are cached for one write; the marks of the pieces are compared by keys, so a run of
  text is not closed and opened again; text that needs no escaping is not escaped.
- **The inline reader** skips the text between delimiters with a lookup table of the code units that can start one, instead
  of trying each rule at each character; the marks of the drafts are shared while they do not change.
- **Block rules** know the first character their forms can start with, and the reader skips those that cannot start where a
  line starts.
- **Fitting to the schema** (`fitInline`) merges adjacent text in place and reuses mark sets; sanitizing copies a document only
  from the first node it changes.
- The source view still reads the whole source once when it is closed, and once when it is opened on a value that is not
  written the way the type writes it, to check where the caret goes: that check is what makes the caret exact.

## Long links (KM-38)

A template value is bounded on its own since KM-38 (4,096 characters, a URL 8,192 once read), instead of the whole match
(4,096), and a value after another is found once for each place it starts. What goes past 4,096 characters (a URL that long,
an opening whose closing literal lies farther) is charged to a budget of 8 characters per character of the source; once it is
spent, the rest of the source is read with the ordinary bounds. What is found is kept for one read only.

The rows of the benchmark, main (0cdd806) and the branch run in turn on the same machine (4 cores, Node 22), best of two
medians of five runs, before then after: the markdown document read in 368 and 353 ms (1347 KB), 117 and 109 ms (331 KB); the
emails read in 868 and 805 ms (1250 KB); the BBCode thread read in 141 and 145 ms (597 KB); the wiki input `[http://a `
repeated read in 228 and 280 ms (1953 KB), 65.2 and 71.8 ms (488 KB). The wiki row is the one that moves: each of its 200,000
openings matches, and a match now looks up what its source has found and spent. `npm run bench -- --golden check` gives the same
outputs on main and on the branch.

Adversarial inputs, read (best of three, two runs in turn, the slower one). "First draft" is the branch before its review
(ca5d289), which bounded each value but not the work of the values that fail:

| Input (400 KB unless said)                                                                   | Main (ms) | First draft (ms) | After (ms) |
| -------------------------------------------------------------------------------------------- | --------: | ---------------: | ---------: |
| 8,000 `[url=` then 41,000 characters and ` ]`, a URL pattern that runs over openings, `\uN?` |        25 |           20,251 |         51 |
| the same over 41,000 backslashes                                                             |        14 |           36,082 |         21 |
| 2,000 `[url=` then 60,000 characters and `]`, no pattern, `\uN?`                             |       4.6 |            6,256 |         41 |
| 800 `[url=` then 4,000 characters and ` ]`, a pattern, no escapes                            |        24 |              375 |         27 |
| `[a= h=` and 8 backslashes, 500 times, then ` end]`: a URL after another value               |     1,034 |            7,708 |        196 |
| 500 Markdown images that share one destination of 3,000 characters, which fails (200 KB)     |     2,261 |               68 |         48 |
| the same with a title of 3,000 characters (200 KB)                                           |       326 |               64 |         51 |
| Markdown links of 8,192 characters (200 KB)                                                  |       1.9 |              3.3 |        4.1 |
| wiki `[http://a` repeated over 16,000 characters before a `<` (200 KB)                       |       580 |              198 |        167 |

The first draft ran the pattern of each opening up to the bound of a URL (81,920 characters with `\uN?`), and read each
value it found before it knew that the template failed. It also kept every URL it found, by where it started, in the compiled
syntax: reading the input of the fifth row (406 KB) kept 1,102 MB after the read, against 0.6 MB on main and 0.8 MB after.
Before KM-38, each image ran the pattern of its destination again. The wiki rule that reads its text as a URL now knows that a
URL is too long before its pattern runs over it.

## Growth tests

`expectLinearTime()` ([`test/helpers/timing.ts`](../test/helpers/timing.ts)) times an input against the same input four times
smaller: linear work takes about four times as long, quadratic sixteen, and the check fails at ten. The wiki input
`[http://a ` repeated, which failed now and then, is linear: on main, four times the input took 3.0× then 2.7× as long to read,
4.3× then 5.5× to write (allocation); now writing takes 0.4 to 0.7 µs a repeat at every size from 6,250 to 200,000. The failures
came from the check: the first run of the large input, which also compiles the code, was compared with warm runs of the small
one taken later. The runs of the two inputs now alternate, and the large one is run again after each small one while the ratio
is too high (so up to four runs of it, against three before); the limit and the floor are the same, and quadratic work still
fails. The growth tests' 60 s
timeouts are 20 s: the slowest takes about 4 s with the whole suite running.
