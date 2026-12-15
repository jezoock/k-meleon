# k-meleon

An advanced text editor, built as web components with [Stencil](https://stenciljs.com) and the [dot-stash](https://github.com/jezoock/dot-stash) UI library, to embed in any web application, mobile or desktop.

- **Plain text first**: the editor handles plain text; every other kind of text is a plugin, a _text type_.
- **Text types**: Markdown, basic HTML and RTF (V1), screenplay and basic code (V2), a block builder (V3), autocompletion from linked data (V4).
- **Your own text types**: a text type describes its syntax with rules (delimiters such as `**bold**`, opening and closing tags such as `<b>bold</b>`, line prefixes such as `# `), which the editor reads and writes.

## Status

Not usable yet: the project starts. The plan, split into tasks (one pull request each), is in [docs/roadmap.md](docs/roadmap.md) (in French).

## License

[MIT](LICENSE)
