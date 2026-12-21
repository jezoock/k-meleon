import { describe, expect, it } from 'vitest';
import { defineTextType } from '../core/define';
import { createTextTypeRegistry } from '../core/registry';
import type { TextType } from '../core';
import { markdown } from '../types/markdown';
import { screenplay } from '../types/screenplay';
import { EditorEngine } from './editor';
import { buildToolbarSpec } from './toolbar';

// A defined type is frozen all the way down (src/core/define.ts): the registry, the toolbar and the engine never change one.

describe('a frozen text type', () => {
  it.each([markdown, screenplay] as TextType[])('is registered and edited without being changed: $name', definition => {
    const type = defineTextType(definition);
    const registry = createTextTypeRegistry();
    registry.register(type);
    const engine = new EditorEngine({ textType: registry.get(type.name) as TextType, value: 'one **two**\n\nthree' });
    const spec = buildToolbarSpec(type);
    engine.commandStates(Object.keys(spec.commands));
    expect(engine.exec('select-all')).toBe(true);
    expect(engine.exec('bold')).toBe(true);
    engine.apply([{ op: 'insertText', text: 'x' }]);
    expect(engine.undo()).toBe(true);
    expect(engine.getValue()).toContain('one');
    engine.selectBySource(engine.getValue(), { anchor: 2, head: 2 });
    engine.sourceOffsetsOfSelection(engine.getValue());
  });
});
