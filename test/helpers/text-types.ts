// A minimal checker of the cross-references of a text type, for the fixtures of the contracts (KM-02): every name a type
// uses exists in its schema or among its commands. KM-15 writes the real validation, with messages for integrators.

import { CORE_COMMAND_IDS } from '../../src/core';
import type { AttrSpec, CommandSpec, EditOperation, KeyBinding, RenderSpec, Separator, TextType, ToolbarButton } from '../../src/core';

type AttrSpecs = Readonly<Record<string, AttrSpec>> | undefined;

/** The placeholder names of a template (`{href}`), as `Template` defines them. */
export const placeholders = (template: string): string[] => {
  const names: string[] = [];
  const pattern = /\{([A-Za-z][\w-]*)\}/g;
  for (let match = pattern.exec(template); match; match = pattern.exec(template)) names.push(match[1]);
  return names;
};

/** The problems of a text type: an empty list when every reference resolves. */
export const checkTextType = (type: TextType): string[] => {
  const problems: string[] = [];
  const { blocks, marks = {}, atoms = {} } = type.schema;
  const plugins = type.plugins ?? [];
  const commands: readonly CommandSpec[] = [...(type.commands ?? []), ...plugins.flatMap(plugin => plugin.commands ?? [])];
  const commandIds = new Set<string>([...CORE_COMMAND_IDS, ...commands.map(command => command.id)]);
  const labels = type.labels ?? {};

  const expect = (condition: boolean, problem: string) => condition || problems.push(problem);
  const isBlock = (name: string) => name in blocks;
  const attrsOf = (kind: 'block' | 'mark' | 'atom', name: string): AttrSpecs => (kind === 'block' ? blocks[name] : kind === 'mark' ? marks[name] : atoms[name])?.attrs;
  const regex = (source: string, where: string) => {
    try {
      new RegExp(source);
    } catch {
      problems.push(`${where}: invalid regular expression ${source}`);
    }
  };
  const label = (key: string | undefined, where: string) => key === undefined || expect(key in labels, `${where}: no label for "${key}"`);
  const template = (value: string, attrs: AttrSpecs, where: string, reserved: string[] = []) =>
    placeholders(value).forEach(name => expect(reserved.includes(name) || !!attrs?.[name], `${where}: unknown placeholder {${name}}`));
  const render = (spec: RenderSpec | undefined, attrs: AttrSpecs, where: string) =>
    spec && [spec.tag, spec.class ?? '', ...Object.values(spec.attrs ?? {})].forEach(value => template(value, attrs, `${where} render`));
  const separator = (value: Separator | undefined, where: string) => value && typeof value === 'object' && value.read && regex(value.read, where);
  const command = (id: string, where: string) => expect(commandIds.has(id), `${where}: unknown command "${id}"`);
  const binding = (value: KeyBinding, where: string) => command(typeof value === 'string' ? value : value.command, where);

  // Names and the schema.
  expect(/^[a-z][a-z0-9-]*$/.test(type.name), `name "${type.name}" is not kebab-case`);
  const groups = new Set(['block', 'inline', 'text']);
  Object.values(blocks).forEach(spec => spec.groups?.forEach(group => groups.add(group)));
  const contentNames = (expression: string | undefined, where: string) =>
    (expression ?? '')
      .replace(/\{[\d,\s]*\}/g, '')
      .split(/[^A-Za-z0-9_]+/)
      .filter(Boolean)
      .forEach(name => expect(isBlock(name) || name in atoms || groups.has(name), `${where}: unknown name "${name}" in content`));
  contentNames(type.schema.content, 'schema');
  for (const [kind, specs] of [
    ['block', blocks],
    ['mark', marks],
    ['atom', atoms],
  ] as const) {
    for (const [name, spec] of Object.entries(specs)) {
      expect(/^[a-z][A-Za-z0-9]*$/.test(name), `${kind} "${name}" is not camelCase`);
      label(spec.label, `${kind} ${name}`);
      render(spec.render, spec.attrs, `${kind} ${name}`);
      if (kind === 'block') contentNames((spec as { content?: string }).content, `block ${name}`);
      if (kind === 'atom' && 'text' in spec) template(spec.text ?? '', spec.attrs, `atom ${name} text`);
    }
  }

  // The syntax.
  const syntax = type.syntax;
  if (syntax) {
    expect(isBlock(syntax.defaultBlock ?? 'paragraph'), `syntax: unknown default block "${syntax.defaultBlock ?? 'paragraph'}"`);
    separator(syntax.blockSeparator, 'syntax blockSeparator');
    const node = (kind: 'block' | 'mark' | 'atom', name: string, where: string) => {
      expect(!!attrsOf(kind, name) || (kind === 'block' ? isBlock(name) : name in (kind === 'mark' ? marks : atoms)), `${where}: unknown ${kind} "${name}"`);
      return attrsOf(kind, name);
    };
    const attrNames = (names: string[], attrs: AttrSpecs, where: string) => names.forEach(name => expect(!!attrs?.[name], `${where}: unknown attribute "${name}"`));
    for (const rule of syntax.blocks ?? []) {
      const where = `syntax ${rule.kind} rule of ${rule.block}`;
      const attrs = rule.kind === 'comment' && rule.block === '*' ? undefined : node('block', rule.block, where);
      attrNames(Object.keys(rule.attrs ?? {}), attrs, where);
      if (rule.kind === 'prefix') {
        [rule.prefix, ...(rule.alternatives ?? [])].forEach(value => template(value, attrs, where, ['n']));
        if (rule.repeat) attrNames([rule.repeat.attr], attrs, where);
        if (rule.container) {
          const container = node('block', rule.container.block, where);
          if (rule.container.numbering) attrNames([rule.container.numbering], container, where);
          separator(rule.container.separator, where);
        }
      } else if (rule.kind === 'fence') {
        if (rule.info) attrNames([rule.info], attrs, where);
      } else if (rule.kind === 'tag') {
        template(rule.tag, attrs, where);
        attrNames([...Object.keys(rule.attrMap ?? {}), ...Object.keys(rule.inner?.attrMap ?? {})], attrs, where);
      } else if (rule.kind === 'template') {
        [rule.open, rule.close, ...(rule.alternatives ?? []).flatMap(form => [form.open, form.close])].forEach(value => template(value, attrs, where));
      } else if (rule.kind === 'underline') {
        attrNames([rule.attr], attrs, where);
      } else if (rule.kind === 'comment' && typeof rule.inner === 'object') {
        attrNames([rule.inner.embed.typeAttr, rule.inner.embed.documentAttr], attrs, where);
      }
      if ('patterns' in rule) Object.values(rule.patterns ?? {}).forEach(pattern => regex(pattern, where));
    }
    for (const rule of syntax.marks ?? []) {
      const where = `syntax ${rule.kind} rule of ${rule.mark}`;
      const attrs = node('mark', rule.mark, where);
      if (rule.kind === 'tag') attrNames(Object.keys(rule.attrMap ?? {}), attrs, where);
      if (rule.kind === 'template') {
        [rule.open, rule.close, ...(rule.alternatives ?? []).flatMap(form => [form.open, form.close])].forEach(value => template(value, attrs, where));
        Object.values(rule.patterns ?? {}).forEach(pattern => regex(pattern, where));
      }
    }
    for (const rule of syntax.atoms ?? []) {
      const where = `syntax ${rule.kind} rule of ${rule.atom}`;
      const attrs = node('atom', rule.atom, where);
      if (rule.kind === 'tag') attrNames([...Object.keys(rule.attrMap ?? {}), ...(rule.text ? [rule.text] : [])], attrs, where);
      if (rule.kind === 'template') {
        [rule.template, ...(rule.alternatives ?? []).map(form => (typeof form === 'string' ? form : form.template))].forEach(value => template(value, attrs, where));
        Object.values(rule.patterns ?? {}).forEach(pattern => regex(pattern, where));
      }
    }
  }

  // Commands, keys, toolbar.
  const ids = new Set<string>();
  const operation = (op: EditOperation, where: string) => {
    if ('mark' in op) expect(op.mark in marks, `${where}: unknown mark "${op.mark}"`);
    if ('block' in op && op.block) expect(isBlock(op.block), `${where}: unknown block "${op.block}"`);
    if (op.op === 'insertNode') expect(isBlock(op.node.type) || op.node.type in atoms, `${where}: unknown node "${op.node.type}"`);
  };
  for (const spec of commands) {
    const where = `command ${spec.id}`;
    expect(/^[a-z][a-z0-9-]*$/.test(spec.id), `${where}: id is not kebab-case`);
    expect(!ids.has(spec.id), `${where}: duplicate id`);
    ids.add(spec.id);
    label(spec.label, where);
    if (Array.isArray(spec.run)) (spec.run as readonly EditOperation[]).forEach(op => operation(op, where));
    // What the command asks the user for: the marks it reads the values from, and the command that undoes it.
    spec.prompt?.fields.forEach(field => {
      const { from } = field;
      if (!from) return;
      if ('mark' in from) expect(from.mark in marks, `${where} prompt field ${field.name}: unknown mark "${from.mark}"`);
      else expect(isBlock(from.block), `${where} prompt field ${field.name}: unknown block "${from.block}"`);
    });
    if (spec.prompt?.remove) {
      command(spec.prompt.remove.command, `${where} prompt remove`);
      label(spec.prompt.remove.label, `${where} prompt remove`);
    }
  }
  Object.entries(type.keymap ?? {}).forEach(([chord, value]) => binding(value, `key ${chord}`));
  plugins.forEach(plugin => Object.entries(plugin.keymap ?? {}).forEach(([chord, value]) => binding(value, `plugin ${plugin.name} key ${chord}`)));
  const button = (item: ToolbarButton, where: string) => {
    command(item.command, where);
    label(item.label, where);
    expect(item.icon === undefined || /^[a-z][a-z0-9-]*$/.test(item.icon), `${where}: icon "${item.icon}" is not kebab-case`);
  };
  for (const item of type.toolbar ?? []) {
    if (item === 'separator') continue;
    if ('items' in item) {
      label(item.label, `toolbar group ${item.label}`);
      item.items.forEach(child => button(child, `toolbar group ${item.label}`));
    } else button(item, 'toolbar');
  }

  // Behaviours and input rules.
  const { blockFlow = {}, uppercase = [] } = type.behaviors ?? {};
  for (const [name, flow] of Object.entries(blockFlow)) {
    expect(isBlock(name), `blockFlow: unknown block "${name}"`);
    Object.values(flow).forEach(target => expect(isBlock(target as string), `blockFlow ${name}: unknown block "${target}"`));
  }
  uppercase.forEach(name => expect(isBlock(name), `uppercase: unknown block "${name}"`));
  type.highlight?.blocks.forEach(name => expect(isBlock(name), `highlight: unknown block "${name}"`));
  for (const rule of type.inputRules ?? []) {
    const where = `input rule ${rule.match}`;
    regex(rule.match, where);
    rule.in?.forEach(name => expect(isBlock(name), `${where}: unknown block "${name}"`));
    if ('setBlock' in rule) expect(isBlock(rule.setBlock), `${where}: unknown block "${rule.setBlock}"`);
    if ('wrap' in rule) expect(isBlock(rule.wrap), `${where}: unknown block "${rule.wrap}"`);
    if ('mark' in rule) expect(rule.mark in marks, `${where}: unknown mark "${rule.mark}"`);
  }
  return problems;
};
