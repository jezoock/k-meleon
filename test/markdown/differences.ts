// The cases where k-meleon deliberately reads a document differently from commonmark.js, keyed by "section / name".
// Each lists the reason and the structure k-meleon is expected to produce.
import type { Block } from './normalize';

export const differences: Record<string, { reason: string; expected: Block[] }> = {
  'Setext headings / a lazy line in a quote is not underlined': {
    reason: 'A setext underline is recognised on the line after any paragraph line, including a lazy continuation line of a quote; commonmark.js keeps it as paragraph text.',
    expected: [{ block: 'blockquote', children: [{ block: 'heading', level: 1, runs: [{ text: 'foo', marks: [] }, { soft: true }, { text: 'bar', marks: [] }] }] }] as Block[],
  },
  'Fenced code blocks / tilde fence with backtick info': {
    reason: 'The info string of a tilde fence may not contain a tilde, but the fence rules are shared by both characters; a rare shape that reads as text here.',
    expected: [
      { block: 'paragraph', runs: [{ text: '~~~ aa ``` ~~~', marks: [] }, { soft: true }, { text: 'foo', marks: [] }] },
      { block: 'code', language: '', text: '' },
    ] as Block[],
  },
  'Entities / named': {
    reason: 'Only a table of about 250 common named references is bundled (no 2000-entry HTML table); unknown names stay literal text.',
    expected: [
      {
        block: 'paragraph',
        runs: [
          { text: '  & © Æ &Dcaron;', marks: [] },
          { soft: true },
          { text: '¾ &HilbertSpace; &DifferentialD;', marks: [] },
          { soft: true },
          { text: '&ClockwiseContourIntegral; &ngE;', marks: [] },
        ],
      },
    ] as Block[],
  },
  'Code spans / line ending then space': {
    reason: 'The whitespace clean-up strips one space before a line break, before the code span is read.',
    expected: [{ block: 'paragraph', runs: [{ text: 'foo', marks: ['code'] }] }] as Block[],
  },
  'Code spans / interior spaces kept': {
    reason: 'The whitespace clean-up strips one space before a line break, before the code span is read.',
    expected: [{ block: 'paragraph', runs: [{ text: 'foo   bar baz', marks: ['code'] }] }] as Block[],
  },
  'Links / spaces around the destination and title': {
    reason: 'The destination and title must sit on one line with single spaces: link forms are fixed templates, not free-form.',
    expected: [{ block: 'paragraph', runs: [{ text: '[link](   /uri', marks: [] }, { soft: true }, { text: '"title"  )', marks: [] }] }] as Block[],
  },
  'Links / brackets in the text': {
    reason: 'Link text may not contain brackets: nested bracket balancing is not supported, so the innermost link is read.',
    expected: [
      {
        block: 'paragraph',
        runs: [
          { text: '[link [foo ', marks: [] },
          { text: 'bar]]', marks: ['link(/uri)'] },
        ],
      },
    ] as Block[],
  },
  'Links / unbalanced brackets': {
    reason: 'Link text may not contain brackets: the first "[" is not matched, so "link] bar" is the link text.',
    expected: [{ block: 'paragraph', runs: [{ text: 'link] bar', marks: ['link(/uri)'] }] }] as Block[],
  },
  'Links / links cannot contain links': {
    reason: 'The inline reader does not forbid a link inside a link text; the outer link wins and the inner mark is dropped.',
    expected: [{ block: 'paragraph', runs: [{ text: 'foo bar', marks: ['link(/uri)'] }] }] as Block[],
  },
  'Links / links cannot contain links, with emphasis': {
    reason: 'The inline reader does not forbid a link inside a link text; the marks of both links merge.',
    expected: [
      {
        block: 'paragraph',
        runs: [
          { text: 'foo ', marks: ['link(/uri)'] },
          { text: 'bar baz', marks: ['italic', 'link(/uri)'] },
        ],
      },
    ] as Block[],
  },
  'Links / links cannot contain links, with images': {
    reason: 'Images read their alt as plain text without brackets, so nested bracket forms are not balanced.',
    expected: [{ block: 'paragraph', runs: [{ img: { src: 'uri1', alt: '[[foo', title: '' } }, { text: '](uri2)](uri3)', marks: [] }] }] as Block[],
  },
  'Links / a link that is not safe is text': {
    reason: 'URL safety: a link whose URL is not allowed (javascript:, data:, ...) is dropped and its text kept.',
    expected: [{ block: 'paragraph', runs: [{ text: 'x', marks: [] }] }] as Block[],
  },
  'Links / a link with a destination of spaces': {
    reason: 'An empty-looking destination ("( )") is not a link form; it stays text.',
    expected: [{ block: 'paragraph', runs: [{ text: '[a]( )', marks: [] }] }] as Block[],
  },
  'Images / emphasis in the alt': {
    reason: 'The alt text of an image is the raw source between the brackets, not the rendered text of its content.',
    expected: [{ block: 'paragraph', runs: [{ img: { src: 'train.jpg', alt: 'foo *bar*', title: 'train & tracks' } }] }] as Block[],
  },
  'Images / a link in the alt': {
    reason: 'Images read their alt as plain text without brackets, so nested bracket forms are not balanced.',
    expected: [{ block: 'paragraph', runs: [{ img: { src: '/url', alt: 'foo [bar', title: '' } }, { text: '](/url2)', marks: [] }] }] as Block[],
  },
  'Images / an image in the alt': {
    reason: 'Images read their alt as plain text without brackets, so nested bracket forms are not balanced.',
    expected: [{ block: 'paragraph', runs: [{ img: { src: '/url', alt: 'foo ![bar', title: '' } }, { text: '](/url2)', marks: [] }] }] as Block[],
  },
  'Images / an image with spaces': {
    reason: 'The destination and title must sit on one line with single spaces: link forms are fixed templates, not free-form.',
    expected: [{ block: 'paragraph', runs: [{ text: '![foo](/url   "title")', marks: [] }] }] as Block[],
  },
  'Images / not safe': {
    reason: 'URL safety: an image whose source is not allowed is dropped and its alt text kept.',
    expected: [{ block: 'paragraph', runs: [{ text: 'alt', marks: [] }] }] as Block[],
  },
  'Autolinks / another scheme': {
    reason: 'URL safety: only http, https, mailto and tel are allowed, so an autolink with another scheme is read as text, brackets included.',
    expected: [{ block: 'paragraph', runs: [{ text: '<irc://foo.bar:2233/baz>', marks: [] }] }] as Block[],
  },
  'Autolinks / a short scheme': {
    reason: 'URL safety: only http, https, mailto and tel are allowed, so an autolink with another scheme is read as text, brackets included.',
    expected: [{ block: 'paragraph', runs: [{ text: '<a+b+c:d>', marks: [] }] }] as Block[],
  },
  'Autolinks / a relative URI is not an autolink': {
    reason: 'URL safety: only http, https, mailto and tel are allowed, so an autolink with another scheme is read as text, brackets included.',
    expected: [{ block: 'paragraph', runs: [{ text: '<made-up-scheme://foo,bar>', marks: [] }] }] as Block[],
  },
  'Autolinks / a local path': {
    reason: 'URL safety: only http, https, mailto and tel are allowed, so an autolink with another scheme is read as text, brackets included.',
    expected: [{ block: 'paragraph', runs: [{ text: '<localhost:5001/foo>', marks: [] }] }] as Block[],
  },
  'Raw HTML / a block tag': {
    reason: 'Raw HTML is not recognised as a block: it is literal text, and Markdown inside it is still read (it is never rendered as HTML).',
    expected: [
      {
        block: 'paragraph',
        runs: [{ text: '<div>', marks: [] }, { soft: true }, { text: 'hello', marks: ['italic'] }, { soft: true }, { text: '</div>', marks: [] }],
      },
    ] as Block[],
  },
  'Reference links / a reference link': {
    reason: 'Reference links and their definitions are not supported; they stay text.',
    expected: [
      { block: 'paragraph', runs: [{ text: '[foo][bar]', marks: [] }] },
      { block: 'paragraph', runs: [{ text: '[bar]: /url "title"', marks: [] }] },
    ] as Block[],
  },
  'Reference links / a collapsed reference': {
    reason: 'Reference links and their definitions are not supported; they stay text.',
    expected: [
      { block: 'paragraph', runs: [{ text: '[foo][]', marks: [] }] },
      { block: 'paragraph', runs: [{ text: '[foo]: /url', marks: [] }] },
    ] as Block[],
  },
  'Fenced code blocks / info string with spaces': {
    reason: "A language is one token (`format: 'token'`, KM-12), as the rendering puts it in a class: the rest of the info string is not kept.",
    expected: [{ block: 'code', language: 'ruby', text: 'def foo(x)\n  return 3\nend' }] as Block[],
  },
  'Entities / in an info string': {
    reason: 'A language is one token of ASCII letters, digits, `_`, `+`, `#`, `.` and `-` (KM-12): it is cut before the first other character.',
    expected: [{ block: 'code', language: 'f', text: 'foo' }] as Block[],
  },
  'Reference links / a shortcut reference': {
    reason: 'Reference links and their definitions are not supported; they stay text.',
    expected: [
      { block: 'paragraph', runs: [{ text: '[foo]', marks: [] }] },
      { block: 'paragraph', runs: [{ text: '[foo]: /url', marks: [] }] },
    ] as Block[],
  },
  'Task lists / a task list': {
    reason: 'GFM task lists, which commonmark.js (CommonMark without extensions) reads as text that starts with `[ ]` or `[x]`.',
    expected: [
      {
        block: 'bulletList',
        tasks: [false, true],
        items: [[{ block: 'paragraph', runs: [{ text: 'a', marks: [] }] }], [{ block: 'paragraph', runs: [{ text: 'b', marks: [] }] }]],
      },
    ] as Block[],
  },
};
