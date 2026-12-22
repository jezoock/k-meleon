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

## Baseline

Main at 490ee74 (KM-26), on a 4-core Linux container, Node 22, Chromium 1243.

| Case                                                            |            Size | Median (ms) | Fastest–slowest (ms) |
| --------------------------------------------------------------- | --------------: | ----------: | -------------------: |
| read: markdown document (81 KB)                                 |    100 sections |        79.1 |             67.0–107 |
| write: markdown document (81 KB)                                |    100 sections |         187 |              177–200 |
| read: markdown document (331 KB)                                |    400 sections |         285 |              242–337 |
| write: markdown document (331 KB)                               |    400 sections |         555 |              540–593 |
| read: markdown document (1347 KB)                               |  1,600 sections |         900 |              746–991 |
| write: markdown document (1347 KB)                              |  1,600 sections |        2071 |            1808–2262 |
| read: lines (117 KB)                                            |    10,000 lines |        99.7 |             97.1–119 |
| write: lines (117 KB)                                           |    10,000 lines |         311 |              284–314 |
| read: lines (469 KB)                                            |    40,000 lines |         352 |              276–398 |
| write: lines (469 KB)                                           |    40,000 lines |        1135 |             996–1199 |
| read: lines (1875 KB)                                           |   160,000 lines |        1718 |            1470–1852 |
| write: lines (1875 KB)                                          |   160,000 lines |        4936 |            3921–4989 |
| read: paragraphs (63 KB)                                        |    10,000 lines |        56.9 |            37.6–60.1 |
| write: paragraphs (63 KB)                                       |    10,000 lines |         102 |             85.3–110 |
| read: paragraphs (254 KB)                                       |    40,000 lines |         194 |              174–218 |
| write: paragraphs (254 KB)                                      |    40,000 lines |         304 |              222–328 |
| read: paragraphs (1016 KB)                                      |   160,000 lines |         594 |              498–707 |
| write: paragraphs (1016 KB)                                     |   160,000 lines |        1178 |            1083–1299 |
| read: lazy quote (29 KB)                                        |    10,000 lines |        97.1 |             70.0–135 |
| write: lazy quote (29 KB)                                       |    10,000 lines |         281 |              260–296 |
| read: lazy quote (117 KB)                                       |    40,000 lines |         251 |              204–307 |
| write: lazy quote (117 KB)                                      |    40,000 lines |         898 |              764–923 |
| read: lazy quote (469 KB)                                       |   160,000 lines |        1017 |             995–1262 |
| write: lazy quote (469 KB)                                      |   160,000 lines |        2684 |            2620–2962 |
| read: emails (78 KB)                                            |    10,000 lines |         160 |              153–182 |
| write: emails (78 KB)                                           |    10,000 lines |         466 |              438–474 |
| read: emails (313 KB)                                           |    40,000 lines |         519 |              484–543 |
| write: emails (313 KB)                                          |    40,000 lines |        1068 |            1014–1572 |
| read: emails (1250 KB)                                          |   160,000 lines |        1512 |            1119–1723 |
| write: emails (1250 KB)                                         |   160,000 lines |        5053 |            4754–7128 |
| read: soft breaks (93 KB)                                       |    10,000 lines |         190 |              169–233 |
| write: soft breaks (93 KB)                                      |    10,000 lines |         564 |              517–580 |
| read: soft breaks (371 KB)                                      |    40,000 lines |         765 |              700–910 |
| write: soft breaks (371 KB)                                     |    40,000 lines |        2578 |            2426–3231 |
| read: soft breaks (1484 KB)                                     |   160,000 lines |        3022 |            2492–3701 |
| write: soft breaks (1484 KB)                                    |   160,000 lines |       10526 |           9175–11107 |
| read: nested loose lists (34 KB)                                |    10,000 lines |        91.2 |            78.4–98.6 |
| write: nested loose lists (34 KB)                               |    10,000 lines |        77.5 |            61.7–84.5 |
| read: nested loose lists (137 KB)                               |    40,000 lines |         267 |              244–365 |
| write: nested loose lists (137 KB)                              |    40,000 lines |         298 |              260–440 |
| read: nested loose lists (547 KB)                               |   160,000 lines |         934 |             844–1020 |
| write: nested loose lists (547 KB)                              |   160,000 lines |        1512 |            1215–2164 |
| read: plain text (282 KB)                                       |    10,000 lines |        48.2 |            46.1–81.9 |
| write: plain text (282 KB)                                      |    10,000 lines |         149 |              122–163 |
| read: plain text (1161 KB)                                      |    40,000 lines |         255 |              201–277 |
| write: plain text (1161 KB)                                     |    40,000 lines |         492 |              455–596 |
| read: plain text (4735 KB)                                      |   160,000 lines |         654 |              570–697 |
| write: plain text (4735 KB)                                     |   160,000 lines |        2383 |            2096–2451 |
| read: bbcode thread (38 KB)                                     |       100 posts |        24.7 |            15.7–32.7 |
| write: bbcode thread (38 KB)                                    |       100 posts |        44.3 |            38.4–67.8 |
| read: bbcode thread (147 KB)                                    |       400 posts |        82.4 |             77.7–102 |
| write: bbcode thread (147 KB)                                   |       400 posts |         184 |              174–203 |
| read: bbcode thread (597 KB)                                    |     1,600 posts |         248 |              181–274 |
| write: bbcode thread (597 KB)                                   |     1,600 posts |         662 |              546–818 |
| read: wiki article (68 KB)                                      |    100 sections |        33.0 |            24.9–40.9 |
| write: wiki article (68 KB)                                     |    100 sections |         133 |              114–152 |
| read: wiki article (274 KB)                                     |    400 sections |         145 |              110–179 |
| write: wiki article (274 KB)                                    |    400 sections |         424 |              381–532 |
| read: wiki article (1078 KB)                                    |  1,600 sections |         454 |              328–589 |
| write: wiki article (1078 KB)                                   |  1,600 sections |        1407 |            1127–1552 |
| read: wiki unclosed [http (122 KB)                              |  12,500 repeats |        63.7 |            60.4–70.4 |
| write: wiki unclosed [http (122 KB)                             |  12,500 repeats |        69.6 |             52.2–113 |
| read: wiki unclosed [http (488 KB)                              |  50,000 repeats |         194 |              171–198 |
| write: wiki unclosed [http (488 KB)                             |  50,000 repeats |         300 |              281–364 |
| read: wiki unclosed [http (1953 KB)                             | 200,000 repeats |         529 |              455–712 |
| write: wiki unclosed [http (1953 KB)                            | 200,000 repeats |        1638 |            1453–1819 |
| read: screenplay (31 KB)                                        |        30 pages |        9.16 |            7.35–12.5 |
| write: screenplay (31 KB)                                       |        30 pages |        26.9 |            22.0–30.4 |
| paginate: screenplay (31 KB)                                    |        30 pages |        18.4 |            15.9–19.1 |
| read: screenplay (123 KB)                                       |       120 pages |        15.1 |            12.5–21.4 |
| write: screenplay (123 KB)                                      |       120 pages |        74.2 |            61.6–78.1 |
| paginate: screenplay (123 KB)                                   |       120 pages |        77.2 |             50.3–114 |
| read: screenplay (494 KB)                                       |       480 pages |        59.4 |            51.8–76.4 |
| write: screenplay (494 KB)                                      |       480 pages |         204 |              186–230 |
| paginate: screenplay (494 KB)                                   |       480 pages |         330 |              323–341 |
| browser: markdown document (331 KB): load                       |    400 sections |         890 |             822–1122 |
| browser: markdown document (331 KB): keystroke to kmInput value |    400 sections |         629 |              489–755 |
| browser: markdown document (331 KB): keystroke to next frame    |    400 sections |         657 |              512–779 |
| browser: markdown document (331 KB): source view open           |    400 sections |         860 |             588–1051 |
| browser: markdown document (331 KB): source view close          |    400 sections |        1146 |             964–1377 |
| browser: markdown document (331 KB): select-all and copy        |    400 sections |         650 |              512–891 |
| browser: plain text (282 KB): load                              |    10,000 lines |         396 |              260–443 |
| browser: plain text (282 KB): keystroke to kmInput value        |    10,000 lines |         195 |              166–289 |
| browser: plain text (282 KB): keystroke to next frame           |    10,000 lines |         209 |              179–330 |
| browser: plain text (282 KB): select-all and copy               |    10,000 lines |         210 |              171–226 |
| browser: screenplay (123 KB): load                              |       120 pages |         180 |              176–217 |
| browser: screenplay (123 KB): keystroke to kmInput value        |       120 pages |        60.1 |            48.4–94.8 |
| browser: screenplay (123 KB): keystroke to next frame           |       120 pages |        81.6 |             69.3–109 |
| browser: screenplay (123 KB): source view open                  |       120 pages |         184 |              160–217 |
| browser: screenplay (123 KB): source view close                 |       120 pages |         275 |              220–286 |
| browser: screenplay (123 KB): select-all and copy               |       120 pages |         120 |              111–150 |
| browser: screenplay (123 KB): printLayout()                     |       120 pages |         144 |              129–170 |
