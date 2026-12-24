// The validation of a whole text type definition: every problem it has, not only the first. `defineTextType()` runs it, and so
// does the registry for a type that was not made by it (src/core/registry.ts).
//
// Each rule has one source of truth: the checks of rendering and input rules are those of `checkSchema()` (format.ts), of the
// syntax those of the engine that reads it (`syntaxProblems()`, syntax/compile.ts), of attribute values those of the editor
// (attrs.ts), of key chords those of the engine (keys.ts). What is here is what nothing else checked: that every name the type
// uses exists.

import { attrValueProblem } from './attrs';
import { CORE_COMMAND_IDS } from './commands';
import { defaultBlockOf, renderTagProblems } from './format';
import { inputRuleProblems, inputRulesOf } from './input-rules';
import { toEngineChord } from './keys';
import type { AttrSpec } from './schema';
import { syntaxProblems } from './syntax/compile';
import { holdsInline } from './syntax/model';
import { ContentMatcher, contentExpressionProblem } from './syntax/content';
import type { ContentState } from './syntax/content';
import { TEXT_TYPE_NAME } from './text-type-name';
import type { TextType } from './text-type';

/** One problem of a text type definition. */
export interface TextTypeIssue {
  /** The name of the text type (`(unnamed)` without one). */
  textType: string;
  /** Where in the definition: `toolbar[3].command`, `schema.blocks.heading.attrs.level.default`, `syntax.marks[1]`. */
  path: string;
  /** What is wrong, and what to do about it. */
  message: string;
}

/** A definition that cannot be used as a text type: `issues` holds every problem found. */
export class TextTypeDefinitionError extends TypeError {
  constructor(
    readonly textType: string,
    readonly issues: readonly TextTypeIssue[],
  ) {
    const list = issues.map((issue, index) => `  ${index + 1}. ${issue.path}: ${issue.message}`).join('\n');
    super(`The definition of the text type "${textType}" has ${issues.length === 1 ? '1 problem' : `${issues.length} problems`}:\n${list}`);
    this.name = 'TextTypeDefinitionError';
  }
}

type Data = Record<string, unknown>;

const isObject = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (object: object, name: unknown): boolean => typeof name === 'string' && Object.prototype.hasOwnProperty.call(object, name);
const quoted = (names: Iterable<string>): string => {
  const list = [...names];
  return list.length ? list.map(name => `"${name}"`).join(', ') : 'none';
};

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const WORD = /^[A-Za-z_]\w*$/;
const ATTR_NAME = /^[A-Za-z][\w-]*$/;
const ATTR_TYPES = ['string', 'number', 'boolean', 'json'];
const FLOW_KEYS = ['enter', 'enterEmpty', 'tab', 'shiftTab'];
/** The groups every schema has. */
const BUILT_IN_GROUPS = ['block', 'inline'];
const PLACEHOLDER = /\{([A-Za-z][\w-]*)\}/g;

/** Every problem of a text type definition: an empty list for one that can be used. Never throws. */
export const textTypeIssues = (definition: unknown): TextTypeIssue[] => {
  const issues: TextTypeIssue[] = [];
  const textType = isObject(definition) && typeof definition.name === 'string' && definition.name ? definition.name : '(unnamed)';
  const report = (path: string, message: string) => void issues.push({ textType, path, message });
  // A part that is so malformed that its check throws (a JavaScript caller) is reported, and the others are checked.
  const guard = (path: string, check: () => void) => {
    try {
      check();
    } catch (error) {
      report(path, `is malformed (${(error as Error)?.message ?? error}). Compare it with the TextType contract.`);
    }
  };
  if (!isObject(definition)) {
    report('definition', 'is not an object. Pass the text type definition: { name, label, schema, syntax }.');
    return issues;
  }
  const type = definition as unknown as TextType;

  // Identity.
  if (typeof type.name !== 'string' || !TEXT_TYPE_NAME.test(type.name))
    report('name', `"${String(type.name)}" is not a name for a text type. Use kebab-case (markdown, my-markup).`);
  if (typeof type.label !== 'string' || !type.label) report('label', 'is missing. Give the name shown to users ("My markup").');
  for (const key of ['mimeType', 'className'] as const) if (type[key] !== undefined && typeof type[key] !== 'string') report(key, 'is not a string. Give a string, or remove it.');
  if (type.sourceView !== undefined && typeof type.sourceView !== 'boolean')
    report('sourceView', 'is not a boolean. Use false for a type whose rich view is its source, else remove it.');

  // The schema: without its blocks, nothing else can be checked.
  if (!isObject(type.schema) || !isObject(type.schema.blocks) || !Object.keys(type.schema.blocks).length) {
    report('schema.blocks', 'is missing or empty. Declare at least one block, such as { paragraph: {} }.');
    return issues;
  }
  const { blocks } = type.schema;
  const marks = type.schema.marks ?? {};
  const atoms = type.schema.atoms ?? {};
  const specsOf = { block: blocks, mark: marks, atom: atoms } as const;
  const paths = { block: 'schema.blocks', mark: 'schema.marks', atom: 'schema.atoms' } as const;

  const attrValue = (path: string, specs: Readonly<Record<string, AttrSpec>> | undefined, attr: string, value: unknown, owner: string) => {
    if (!specs || !has(specs, attr))
      return report(path, `"${attr}" is not an attribute of ${owner}. Declare it in the attrs of the schema, or remove it (it has: ${quoted(Object.keys(specs ?? {}))}).`);
    const problem = attrValueProblem(specs[attr], value);
    if (problem) report(path, `the value ${JSON.stringify(value)} ${problem}. Give a value that the attribute "${attr}" of ${owner} allows.`);
  };

  /** The placeholders of a template of a node, which must be its attributes (they render empty otherwise). */
  const placeholders = (path: string, template: unknown, specs: Readonly<Record<string, AttrSpec>> | undefined) => {
    if (template === undefined) return;
    if (typeof template !== 'string') return report(path, 'is not a string. Give a string.');
    for (const match of template.matchAll(PLACEHOLDER))
      if (!specs || !has(specs, match[1])) report(path, `has the placeholder {${match[1]}}, which is no attribute. Declare the attribute, or remove the placeholder.`);
  };

  const groups = new Map<string, string[]>();
  for (const [name, spec] of Object.entries(blocks)) for (const group of spec?.groups ?? []) groups.set(group, [...(groups.get(group) ?? []), name]);

  for (const kind of ['block', 'mark', 'atom'] as const) {
    for (const [name, spec] of Object.entries(specsOf[kind])) {
      const path = `${paths[kind]}.${name}`;
      guard(path, () => {
        if (!WORD.test(name) || name === 'doc') report(path, `"${name}" is not a name for a ${kind}. Use a camelCase word other than "doc" (content expressions take words only).`);
        if (kind !== 'block' && has(blocks, name)) report(path, `"${name}" is also a block. Rename the ${kind}: blocks, marks and atoms share their names.`);
        if (kind === 'mark' && has(atoms, name)) report(path, `"${name}" is also an atom. Rename the mark: blocks, marks and atoms share their names.`);
        const attrs = spec.attrs as Readonly<Record<string, AttrSpec>> | undefined;
        for (const [attr, declared] of Object.entries(attrs ?? {})) {
          const at = `${path}.attrs.${attr}`;
          if (!ATTR_NAME.test(attr)) report(at, `"${attr}" is not a name for an attribute. Use letters, digits, "_" or "-", starting with a letter.`);
          if (!ATTR_TYPES.includes(declared.type)) {
            report(`${at}.type`, `"${String(declared.type)}" is not a type of attribute. Use "string", "number", "boolean" or "json".`);
            continue;
          }
          if (declared.format !== undefined && declared.format !== 'url' && declared.format !== 'token' && declared.format !== 'line')
            report(`${at}.format`, `"${String(declared.format)}" is not a format. Use 'url', 'token' or 'line', or remove it.`);
          else if (declared.format !== undefined && declared.type !== 'string')
            report(`${at}.format`, `'${declared.format}' needs an attribute of type 'string'. Change the type, or remove the format.`);
          for (const value of declared.values ?? []) {
            const problem = attrValueProblem({ ...declared, values: undefined }, value);
            if (problem) report(`${at}.values`, `the value ${JSON.stringify(value)} ${problem}. Fix the list of values.`);
          }
          if ('default' in declared) {
            const problem = attrValueProblem(declared, declared.default);
            if (problem)
              report(`${at}.default`, `${JSON.stringify(declared.default)} ${problem}. Give a default the attribute allows, or remove it (the attribute is then required).`);
          }
        }
        const { render } = spec;
        if (render) {
          placeholders(`${path}.render.tag`, render.tag, attrs);
          placeholders(`${path}.render.class`, render.class, attrs);
          for (const [attr, template] of Object.entries(render.attrs ?? {})) placeholders(`${path}.render.attrs.${attr}`, template, attrs);
        }
        if (kind === 'atom') placeholders(`${path}.text`, (spec as { text?: string }).text, attrs);
        if (kind === 'mark') {
          const { excludes } = spec as { excludes?: readonly string[] | 'all' };
          if (excludes !== undefined && excludes !== 'all')
            excludes.forEach(
              (other, i) =>
                !has(marks, other) && report(`${path}.excludes[${i}]`, `the schema has no mark "${other}". Use a mark of the schema (${quoted(Object.keys(marks))}) or 'all'.`),
            );
        }
        if (kind === 'block') {
          const block = spec as { marks?: readonly string[] | 'all' | 'none'; groups?: readonly string[] };
          if (block.marks !== undefined && block.marks !== 'all' && block.marks !== 'none')
            block.marks.forEach(
              (mark, i) =>
                !has(marks, mark) && report(`${path}.marks[${i}]`, `the schema has no mark "${mark}". Use a mark of the schema (${quoted(Object.keys(marks))}), 'all' or 'none'.`),
            );
          block.groups?.forEach((group, i) => {
            if (!WORD.test(group) || has(blocks, group) || has(atoms, group) || group === 'inline' || group === 'text')
              report(`${path}.groups[${i}]`, `"${group}" cannot be a group of a block. Use a word that names no node, other than "inline" and "text".`);
          });
        }
      });
    }
  }
  guard('schema', () => {
    for (const problem of renderTagProblems(type)) report(`${paths[problem.kind]}.${problem.name}.render.tag`, `${problem.reason} Use an element of formatting or structure.`);
  });

  // Content expressions, as the engine reads them.
  const blockNames = Object.keys(blocks);
  const inline = ['text', ...Object.keys(atoms)];
  const order = [...blockNames, ...inline];
  const names = {
    resolve: (name: string): readonly string[] => (name === 'block' ? blockNames : name === 'inline' ? inline : (groups.get(name) ?? (order.includes(name) ? [name] : []))),
  };
  guard('schema.content', () => {
    const creatable = (name: string) => has(blocks, name) && Object.values(blocks[name].attrs ?? {}).every(spec => 'default' in spec);
    const check = (path: string, expression: unknown) => {
      if (typeof expression !== 'string') return report(path, 'is not a string. Give a content expression, such as "inline*" or "block+".');
      if (expression.trim() === '') return;
      const problem = contentExpressionProblem(expression, names);
      if (problem)
        return report(path, `"${expression}" ${problem}. Use names of blocks or atoms, or groups (${quoted([...BUILT_IN_GROUPS, ...groups.keys()])}), with | ( ) * + ? {n,m}.`);
      const matcher = new ContentMatcher(expression, names, order);
      const alphabet = [...matcher.alphabet];
      // A block builder may name a block `text`: it is a block here, as the syntax engine reads it.
      const isInline = (name: string) => inline.includes(name) && !has(blocks, name);
      if (alphabet.some(isInline) && alphabet.some(name => !isInline(name)))
        return report(path, `"${expression}" mixes inline content and blocks. A block holds one or the other.`);
      // Where the content may not end, something must be creatable to fill it (not text, no required attribute).
      const seen = new Set<ContentState>();
      const pending = [matcher.start];
      while (pending.length) {
        const state = pending.pop() as ContentState;
        if (seen.has(state)) continue;
        seen.add(state);
        if (!state.validEnd && !state.next.some(creatable))
          return report(
            path,
            `"${expression}" requires content that the editor cannot create (${quoted(state.next)}). Give the attributes of that block a default, or make the content optional (*, ?).`,
          );
        for (const name of state.next) pending.push(state.step(name) as ContentState);
      }
    };
    check('schema.content', type.schema.content ?? 'block+');
    for (const [name, spec] of Object.entries(blocks)) if (spec?.content !== undefined) check(`schema.blocks.${name}.content`, spec.content);
  });

  // The format: a syntax, a codec, or both.
  const { syntax, codec } = type;
  if (!syntax && !(codec?.parse && codec.serialize)) report('syntax', 'is missing. Give a syntax, or a codec with both parse and serialize.');
  if (codec)
    for (const key of ['parse', 'serialize'] as const)
      if (codec[key] !== undefined && typeof codec[key] !== 'function') report(`codec.${key}`, 'is not a function. Give a function, or remove it.');
  let syntaxHolds = true;
  if (syntax) {
    guard('syntax', () => {
      for (const problem of syntaxProblems(type, syntax)) {
        syntaxHolds = false;
        const [, part, rule] = /^([\w.]+(?:\[\d+\])?)(?: \((.*)\))?$/.exec(problem.rule) ?? [undefined, problem.rule, undefined];
        const fix = problem.reason.includes('the schema has no') ? 'Add it to the schema, or fix the name in the syntax' : 'Fix that part of the syntax';
        report(part === 'syntax' ? 'syntax' : `syntax.${part}`, `${rule ? `the ${rule}: ` : ''}${problem.reason}. ${fix}.`);
      }
    });
  } else {
    const first = defaultBlockOf(type);
    guard(`schema.blocks.${first}`, () => {
      const content = blocks[first]?.content;
      // An expression that does not read is already reported.
      if (content === undefined || (content.trim() !== '' && contentExpressionProblem(content, names))) return;
      if (content.trim() === '' || !holdsInline(new ContentMatcher(content, names, order), atoms))
        report(`schema.blocks.${first}`, 'is the default block of a type without a syntax (the first block), so it must hold inline content. Put a textblock first.');
    });
  }

  // Commands, of the type and of its plugins.
  const known = new Set<string>(CORE_COMMAND_IDS);
  const lists: { path: string; commands: unknown }[] = [{ path: 'commands', commands: type.commands }];
  guard('plugins', () => {
    (type.plugins ?? []).forEach((plugin, i) => {
      if (typeof plugin.name !== 'string' || !plugin.name) report(`plugins[${i}].name`, 'is missing. Give the plugin a name.');
      lists.push({ path: `plugins[${i}].commands`, commands: plugin.commands });
    });
  });
  const declared = new Set<string>();
  for (const { path, commands } of lists) {
    if (commands === undefined) continue;
    if (!Array.isArray(commands)) {
      report(path, 'is not a list. Give an array of commands.');
      continue;
    }
    (commands as Data[]).forEach((command, i) => {
      if (!isObject(command)) return report(`${path}[${i}]`, 'is not a command. Give { id, run }.');
      if (typeof command.id !== 'string' || !KEBAB.test(command.id))
        return report(`${path}[${i}].id`, `"${String(command.id)}" is not an id of command. Use kebab-case (bold, heading-2).`);
      if (declared.has(command.id)) report(`${path}[${i}].id`, `the command "${command.id}" is declared twice. Rename or remove one.`);
      declared.add(command.id);
      known.add(command.id);
    });
  }
  const command = (path: string, id: unknown) => {
    if (typeof id !== 'string' || !known.has(id)) report(path, `the command "${String(id)}" does not exist. Declare it in "commands", or use one of: ${quoted(known)}.`);
    else if (id === 'toggle-source' && type.sourceView === false)
      report(path, 'the command "toggle-source" is unavailable with sourceView: false. Remove it, or remove sourceView.');
  };
  const node = (path: string, kind: 'block' | 'mark' | 'atom', name: unknown): boolean => {
    if (has(specsOf[kind], name)) return true;
    report(path, `the schema has no ${kind} "${String(name)}". Add it to ${paths[kind]}, or use one of: ${quoted(Object.keys(specsOf[kind]))}.`);
    return false;
  };
  const attributes = (path: string, specs: Readonly<Record<string, AttrSpec>> | undefined, attrs: unknown, owner: string) => {
    for (const [attr, value] of Object.entries((attrs ?? {}) as Data)) attrValue(`${path}.${attr}`, specs, attr, value, owner);
  };
  const nodes = (path: string, content: unknown) => {
    if (!isObject(content)) return report(path, 'is not a node. Give { type, attrs, content }.');
    const name = content.type as string;
    if (name !== 'text' && !has(blocks, name) && !has(atoms, name)) report(`${path}.type`, `the schema has no node "${String(name)}". Use a block or an atom of the schema.`);
    else if (name !== 'text') attributes(`${path}.attrs`, (has(blocks, name) ? blocks : atoms)[name].attrs, content.attrs, `"${name}"`);
    ((content.content ?? []) as unknown[]).forEach((child, i) => nodes(`${path}.content[${i}]`, child));
  };
  const operation = (path: string, op: Data) => {
    switch (op.op) {
      case 'toggleMark':
      case 'addMark':
      case 'removeMark':
        if (node(`${path}.mark`, 'mark', op.mark)) attributes(`${path}.attrs`, marks[op.mark as string].attrs, op.attrs, `the mark "${String(op.mark)}"`);
        return;
      case 'setBlock':
      case 'toggleBlock':
      case 'toggleWrap':
        if (node(`${path}.block`, 'block', op.block)) attributes(`${path}.attrs`, blocks[op.block as string].attrs, op.attrs, `the block "${String(op.block)}"`);
        return;
      case 'splitBlock':
        if (op.block !== undefined && node(`${path}.block`, 'block', op.block))
          attributes(`${path}.attrs`, blocks[op.block as string].attrs, op.attrs, `the block "${String(op.block)}"`);
        return;
      case 'insertNode':
        return nodes(`${path}.node`, op.node);
      case 'replace':
        if (Array.isArray(op.content)) op.content.forEach((child, i) => nodes(`${path}.content[${i}]`, child));
        return;
      case 'toggleAttr': {
        if (op.wrap !== undefined) node(`${path}.wrap`, 'block', op.wrap);
        if (!node(`${path}.block`, 'block', op.block)) return;
        for (const value of [op.on, op.off]) attributes(path, blocks[op.block as string].attrs, { [String(op.attr)]: value }, `the block "${String(op.block)}"`);
        return;
      }
      case 'insertText':
      case 'lift':
      case 'sink':
      case 'setAttrs':
      case 'select':
        return;
      default:
        report(`${path}.op`, `"${String(op.op)}" is not an edit operation. Use one of the operations of EditOperation.`);
    }
  };
  const query = (path: string, value: unknown) => {
    if (value === undefined || typeof value === 'function') return;
    if (!isObject(value)) return report(path, 'is neither a state query nor a function. Give { mark }, { block } or { within }.');
    if ('mark' in value) node(`${path}.mark`, 'mark', value.mark);
    else if ('block' in value) node(`${path}.block`, 'block', value.block);
    else node(`${path}.within`, 'block', value.within);
  };
  const promptOf = (path: string, prompt: Data) => {
    const fields = prompt.fields;
    if (!Array.isArray(fields) || !fields.length) return report(`${path}.fields`, 'is missing or empty. A prompt asks for at least one argument.');
    const names = new Set<string>();
    (fields as Data[]).forEach((field, i) => {
      const at = `${path}.fields[${i}]`;
      if (typeof field.name !== 'string' || !field.name) report(`${at}.name`, 'is missing. Name the argument the value is given under.');
      else if (names.has(field.name)) report(`${at}.name`, `"${field.name}" is asked twice. Keep one field per argument.`);
      names.add(field.name as string);
      if (typeof field.label !== 'string' || !field.label) report(`${at}.label`, 'is missing. Give a label key (url, title).');
      if (field.kind !== 'url' && field.kind !== 'text') report(`${at}.kind`, `"${String(field.kind)}" is not a kind of field. Use 'url' or 'text'.`);
      if (field.atCaretOutside !== undefined) node(`${at}.atCaretOutside`, 'mark', field.atCaretOutside);
      const from = field.from as Data | undefined;
      if (from) {
        const kind = 'block' in from ? 'block' : 'mark';
        if (node(`${at}.from.${kind}`, kind, from[kind])) {
          const attr = (from.attr ?? field.name) as string;
          if (!has(specsOf[kind][from[kind] as string].attrs ?? {}, attr))
            report(`${at}.from`, `the ${kind} "${String(from[kind])}" has no attribute "${attr}". Name one of its attributes in "attr".`);
        }
      }
    });
    const remove = prompt.remove as Data | undefined;
    if (remove) {
      command(`${path}.remove.command`, remove.command);
      if (typeof remove.label !== 'string' || !remove.label) report(`${path}.remove.label`, 'is missing. Give a label key (removeLink).');
    }
  };
  for (const { path, commands } of lists) {
    if (!Array.isArray(commands)) continue;
    (commands as Data[]).forEach((spec, i) => {
      const at = `${path}[${i}]`;
      if (!isObject(spec)) return;
      guard(at, () => {
        if (Array.isArray(spec.run)) (spec.run as Data[]).forEach((op, j) => operation(`${at}.run[${j}]`, op));
        else if (typeof spec.run !== 'function') report(`${at}.run`, 'is neither a list of operations nor a function. Give one.');
        query(`${at}.isActive`, spec.isActive);
        query(`${at}.isEnabled`, spec.isEnabled);
        if (spec.prompt !== undefined) promptOf(`${at}.prompt`, spec.prompt as Data);
        if (spec.keepsContent !== undefined && typeof spec.keepsContent !== 'boolean') report(`${at}.keepsContent`, 'is not a boolean. Give true or false, or remove it.');
      });
    });
  }

  // Key bindings.
  const keymap = (path: string, bindings: unknown) => {
    if (bindings === undefined) return;
    if (!isObject(bindings)) return report(path, "is not an object. Give bindings by chord: { 'Mod-b': 'bold' }.");
    for (const [chord, binding] of Object.entries(bindings)) {
      const at = `${path}["${chord}"]`;
      try {
        toEngineChord(chord);
      } catch (error) {
        report(at, `${(error as Error).message} Write it as "Mod-Shift-x".`);
      }
      command(at, isObject(binding) ? binding.command : binding);
    }
  };
  guard('keymap', () => keymap('keymap', type.keymap));
  guard('plugins', () => (type.plugins ?? []).forEach((plugin, i) => keymap(`plugins[${i}].keymap`, plugin.keymap)));

  // The toolbar.
  guard('toolbar', () => {
    if (type.toolbar === undefined) return;
    if (!Array.isArray(type.toolbar)) return report('toolbar', 'is not a list. Give an array of buttons, groups and "separator".');
    const button = (path: string, item: unknown) => {
      if (!isObject(item)) return report(path, 'is not a button. Give { command, icon, label } or "separator".');
      command(`${path}.command`, item.command);
    };
    (type.toolbar as unknown[]).forEach((item, i) => {
      const path = `toolbar[${i}]`;
      if (item === 'separator') return;
      if (!isObject(item) || !('items' in item)) return button(path, item);
      if (typeof item.label !== 'string' || !item.label) report(`${path}.label`, 'is missing. A group needs a label key.');
      if (item.display !== undefined && item.display !== 'group' && item.display !== 'menu')
        report(`${path}.display`, `"${String(item.display)}" is not a display. Use 'group' or 'menu'.`);
      if (!Array.isArray(item.items) || !item.items.length) return report(`${path}.items`, 'is missing or empty. A group holds buttons.');
      item.items.forEach((child, j) => button(`${path}.items[${j}]`, child));
    });
  });

  if (type.print !== undefined && typeof type.print !== 'function') report('print', 'is not a function. Give a printer (document, options, context), or remove it.');

  // Behaviours, highlighting, labels, clipboard.
  guard('behaviors', () => {
    const { blockFlow = {}, uppercase = [] } = type.behaviors ?? {};
    for (const [name, flow] of Object.entries(blockFlow)) {
      node(`behaviors.blockFlow.${name}`, 'block', name);
      for (const [key, target] of Object.entries(flow)) {
        const at = `behaviors.blockFlow.${name}.${key}`;
        if (!FLOW_KEYS.includes(key)) report(at, `"${key}" is not a key of a block flow. Use ${quoted(FLOW_KEYS)}.`);
        else node(at, 'block', target);
      }
    }
    uppercase.forEach((name, i) => node(`behaviors.uppercase[${i}]`, 'block', name));
  });
  guard('highlight', () => {
    if (!type.highlight) return;
    type.highlight.blocks.forEach((name, i) => node(`highlight.blocks[${i}]`, 'block', name));
    if (typeof type.highlight.highlight !== 'function') report('highlight.highlight', 'is not a function. Give the function that returns the tokens.');
  });
  guard('labels', () => {
    for (const [key, text] of Object.entries(type.labels ?? {})) if (typeof text !== 'string') report(`labels.${key}`, 'is not a string. Give the English text of the label.');
  });
  guard('clipboard', () => {
    const content = (path: string, value: unknown) => {
      if (typeof value !== 'string' || !(value === 'source' || value === 'text' || value === 'html' || TEXT_TYPE_NAME.test(value)))
        report(path, `"${String(value)}" is not a content of the clipboard. Use 'source', 'text', 'html' or the name of a text type.`);
    };
    for (const [format, value] of Object.entries(type.clipboard?.write ?? {})) content(`clipboard.write["${format}"]`, value);
    (type.clipboard?.read ?? []).forEach((entry, i) => content(`clipboard.read[${i}].as`, entry.as));
    const { plainWithinBlock, pasteIntoEmpty, keepsCase } = type.clipboard ?? {};
    if (keepsCase !== undefined && typeof keepsCase !== 'function') report('clipboard.keepsCase', 'is not a function. Give one (block), or remove it.');
    if (pasteIntoEmpty !== undefined && typeof pasteIntoEmpty !== 'function') report('clipboard.pasteIntoEmpty', 'is not a function. Give one (document, into), or remove it.');
    if (plainWithinBlock !== undefined && typeof plainWithinBlock !== 'boolean') report('clipboard.plainWithinBlock', 'is not a boolean. Give true or false, or remove it.');
  });

  // Input rules: the type's own, then those of the syntax (only when the syntax holds: their problems would repeat its own).
  guard('inputRules', () => {
    const own = type.inputRules ?? [];
    const all = syntaxHolds ? inputRulesOf(type) : own;
    for (const problem of inputRuleProblems(type, all)) {
      const path = problem.index < own.length ? `inputRules[${problem.index}]` : 'syntax (input rule)';
      report(path, `the rule ${JSON.stringify(problem.match)} ${problem.reason} Fix the rule or add the missing node.`);
    }
    own.forEach((rule, i) => {
      if (rule.trigger !== undefined && rule.trigger !== 'text' && rule.trigger !== 'enter')
        report(`inputRules[${i}].trigger`, `"${String(rule.trigger)}" is not a trigger. Use 'text' or 'enter'.`);
      for (const key of ['atEnd', 'keep'] as const)
        if ((rule as Data)[key] !== undefined && typeof (rule as Data)[key] !== 'boolean') report(`inputRules[${i}].${key}`, 'is not a boolean. Use true, or remove it.');
      if ((rule as Data).keep !== undefined && !('setBlock' in rule)) report(`inputRules[${i}].keep`, 'applies to a setBlock rule only. Remove it.');
      const target =
        'setBlock' in rule
          ? blocks[rule.setBlock]
          : 'wrap' in rule
            ? blocks[rule.wrap]
            : 'setWrapper' in rule
              ? blocks[rule.setWrapper]
              : 'mark' in rule
                ? marks[rule.mark]
                : undefined;
      for (const attr of Object.keys(rule.attrs ?? {}))
        if (target && !has(target.attrs ?? {}, attr)) report(`inputRules[${i}].attrs.${attr}`, `"${attr}" is not an attribute of what the rule makes. Declare it, or remove it.`);
    });
  });

  return issues;
};

/** Throws a `TextTypeDefinitionError` with every problem of a definition, if it has any. */
export const assertTextType = (definition: unknown): void => {
  const issues = textTypeIssues(definition);
  if (issues.length) throw new TextTypeDefinitionError(issues[0].textType, issues);
};
