// Content expressions (`'paragraph block*'`, `'listItem+'`, `'inline*'`) as the core reads them, without an engine: a
// small automaton per expression, determinized lazily, that says which node may come next, whether the content may end,
// what fills a content that may not, and which blocks wrap a node where it does not fit. The grammar is ProseMirror's
// (names and groups, `|`, `( )`, `*`, `+`, `?`, `{n}`, `{n,}`, `{n,m}`); a name the schema lacks matches nothing.

/** What an expression knows of the schema: the node names of a name or group, in schema order. */
export interface ContentNames {
  resolve(name: string): readonly string[];
}

type Ast = { kind: 'name'; names: readonly string[] } | { kind: 'seq'; items: Ast[] } | { kind: 'choice'; items: Ast[] } | { kind: 'repeat'; item: Ast; min: number; max: number };

const parse = (expression: string, names: ContentNames): Ast => {
  const tokens = expression.match(/\w+|[^\w\s]/g) ?? [];
  let index = 0;
  const peek = () => tokens[index];
  const next = () => tokens[index++];

  const parseChoice = (): Ast => {
    const items = [parseSeq()];
    while (peek() === '|') {
      next();
      items.push(parseSeq());
    }
    return items.length === 1 ? items[0] : { kind: 'choice', items };
  };
  const parseSeq = (): Ast => {
    const items: Ast[] = [];
    while (index < tokens.length && peek() !== ')' && peek() !== '|') items.push(parseRepeat());
    return items.length === 1 ? items[0] : { kind: 'seq', items };
  };
  const parseRepeat = (): Ast => {
    let item = parseAtom();
    for (;;) {
      const token = peek();
      if (token === '*') item = { kind: 'repeat', item, min: 0, max: Infinity };
      else if (token === '+') item = { kind: 'repeat', item, min: 1, max: Infinity };
      else if (token === '?') item = { kind: 'repeat', item, min: 0, max: 1 };
      else if (token === '{') {
        next();
        const min = Number(next());
        let max = min;
        if (peek() === ',') {
          next();
          max = peek() === '}' ? Infinity : Number(next());
        }
        if (peek() === '}') next();
        item = { kind: 'repeat', item, min: Number.isFinite(min) ? min : 0, max: Number.isNaN(max) ? Infinity : max };
        continue;
      } else return item;
      next();
    }
  };
  const parseAtom = (): Ast => {
    const token = next();
    if (token === '(') {
      const inner = parseChoice();
      if (peek() === ')') next();
      return inner;
    }
    return { kind: 'name', names: token && /^\w+$/.test(token) ? names.resolve(token) : [] };
  };
  return tokens.length ? parseChoice() : { kind: 'seq', items: [] };
};

/**
 * What is wrong with a content expression, or `undefined`: the parser above is lenient (the readers never throw), the engine's is
 * not. `resolve` gives the nodes of a name or a group, and nothing for a name the schema does not have.
 */
export const contentExpressionProblem = (expression: string, names: ContentNames): string | undefined => {
  const tokens = expression.match(/\w+|[^\w\s]/g) ?? [];
  let index = 0;
  let problem: string | undefined;
  const fail = (reason: string) => {
    problem ??= reason;
    index = tokens.length;
  };
  const choice = (): void => {
    sequence();
    while (tokens[index] === '|') {
      index++;
      sequence();
    }
  };
  const sequence = (): void => {
    let count = 0;
    while (index < tokens.length && tokens[index] !== ')' && tokens[index] !== '|') {
      item();
      count++;
    }
    if (!count) fail('has an empty alternative or group');
  };
  const item = (): void => {
    const token = tokens[index++];
    if (token === '(') {
      choice();
      if (tokens[index] === ')') index++;
      else fail('has a "(" that is not closed');
    } else if (!/^\w+$/.test(token)) fail(`has an unexpected "${token}"`);
    else if (!names.resolve(token).length) fail(`names "${token}", which is no node or group of the schema`);
    for (;;) {
      const next = tokens[index];
      if (next === '*' || next === '+' || next === '?') index++;
      else if (next === '{') {
        const range = /^\{(\d+)(,(\d*))?\}/.exec(tokens.slice(index).join(''));
        if (!range || (range[3] && Number(range[3]) < Number(range[1]))) return fail('has a repetition that is not {n}, {n,} or {n,m}');
        while (tokens[index] !== '}') index++;
        index++;
      } else return;
    }
  };
  if (!tokens.length) return undefined;
  choice();
  if (index < tokens.length) fail(`has an unexpected "${tokens[index]}"`);
  return problem;
};

/** A nondeterministic automaton: edges by node name (`null`: an empty edge). */
class Nfa {
  readonly edges: { name: string | null; to: number }[][] = [];
  node(): number {
    this.edges.push([]);
    return this.edges.length - 1;
  }
  edge(from: number, name: string | null, to: number) {
    this.edges[from].push({ name, to });
  }
  /** Builds the automaton of an expression between two nodes. */
  build(ast: Ast, from: number, to: number) {
    switch (ast.kind) {
      case 'name':
        for (const name of ast.names) this.edge(from, name, to);
        return;
      case 'choice':
        for (const item of ast.items) this.build(item, from, to);
        return;
      case 'seq': {
        let current = from;
        ast.items.forEach((item, i) => {
          const end = i === ast.items.length - 1 ? to : this.node();
          this.build(item, current, end);
          current = end;
        });
        if (!ast.items.length) this.edge(from, null, to);
        return;
      }
      case 'repeat': {
        // The required copies, then the optional ones (or a loop).
        let current = from;
        for (let i = 0; i < ast.min; i++) {
          const end = this.node();
          this.build(ast.item, current, end);
          current = end;
        }
        if (ast.max === Infinity) {
          const loop = this.node();
          this.edge(current, null, loop);
          this.build(ast.item, loop, loop);
          this.edge(loop, null, to);
        } else {
          for (let i = ast.min; i < ast.max; i++) {
            const end = this.node();
            this.edge(current, null, to);
            this.build(ast.item, current, end);
            current = end;
          }
          this.edge(current, null, to);
        }
      }
    }
  }
}

/** A state of a content expression: the set of positions it may be at. */
export class ContentState {
  /** The next state by node name (`null`: the name does not fit here). */
  private readonly transitions = new Map<string, ContentState | null>();
  private filled: readonly string[] | null | undefined;

  constructor(
    readonly matcher: ContentMatcher,
    readonly key: string,
    readonly nodes: readonly number[],
    /** Whether the content may end here. */
    readonly validEnd: boolean,
  ) {}

  /** The state after a node of this name, or `null` when it does not fit here. */
  step(name: string): ContentState | null {
    let next = this.transitions.get(name);
    if (next === undefined) {
      next = this.matcher.stepFrom(this, name);
      this.transitions.set(name, next);
    }
    return next;
  }

  /** The names that may come next, in schema order. */
  get next(): readonly string[] {
    return this.matcher.namesFrom(this);
  }

  /**
   * The shortest list of nodes that makes the content valid from here (`[]` when it may end), among the names `canCreate`
   * accepts; `null` when none does.
   */
  fill(canCreate: (name: string) => boolean): readonly string[] | null {
    if (this.filled !== undefined) return this.filled;
    const seen = new Set<string>([this.key]);
    let frontier: { state: ContentState; path: string[] }[] = [{ state: this, path: [] }];
    this.filled = null;
    while (frontier.length) {
      const found = frontier.find(entry => entry.state.validEnd);
      if (found) {
        this.filled = found.path;
        break;
      }
      const following: typeof frontier = [];
      for (const { state, path } of frontier) {
        for (const name of state.next) {
          if (!canCreate(name)) continue;
          const next = state.step(name);
          if (!next || seen.has(next.key)) continue;
          seen.add(next.key);
          following.push({ state: next, path: [...path, name] });
        }
      }
      frontier = following;
    }
    return this.filled;
  }
}

/** The automaton of a content expression, determinized on demand. */
export class ContentMatcher {
  private readonly nfa = new Nfa();
  private readonly accept: number;
  private readonly states = new Map<string, ContentState>();
  private readonly order: ReadonlyMap<string, number>;
  readonly start: ContentState;
  /** Every name the expression mentions. */
  readonly alphabet: ReadonlySet<string>;

  constructor(expression: string, names: ContentNames, order: readonly string[]) {
    const start = this.nfa.node();
    this.accept = this.nfa.node();
    this.nfa.build(parse(expression, names), start, this.accept);
    this.order = new Map(order.map((name, index) => [name, index]));
    this.alphabet = new Set(this.nfa.edges.flatMap(edges => edges.map(edge => edge.name).filter((name): name is string => name !== null)));
    this.start = this.stateOf([start]);
  }

  private closure(nodes: readonly number[]): number[] {
    const result = new Set<number>(nodes);
    const stack = [...nodes];
    while (stack.length) {
      const node = stack.pop() as number;
      for (const edge of this.nfa.edges[node]) {
        if (edge.name === null && !result.has(edge.to)) {
          result.add(edge.to);
          stack.push(edge.to);
        }
      }
    }
    return [...result].sort((a, b) => a - b);
  }

  private stateOf(nodes: readonly number[]): ContentState {
    const closed = this.closure(nodes);
    const key = closed.join(',');
    let state = this.states.get(key);
    if (!state) {
      state = new ContentState(this, key, closed, closed.includes(this.accept));
      this.states.set(key, state);
    }
    return state;
  }

  /** @internal */
  stepFrom(state: ContentState, name: string): ContentState | null {
    const targets: number[] = [];
    for (const node of state.nodes) for (const edge of this.nfa.edges[node]) if (edge.name === name) targets.push(edge.to);
    return targets.length ? this.stateOf(targets) : null;
  }

  /** @internal */
  namesFrom(state: ContentState): readonly string[] {
    const names = new Set<string>();
    for (const node of state.nodes) for (const edge of this.nfa.edges[node]) if (edge.name !== null) names.add(edge.name);
    return [...names].sort((a, b) => (this.order.get(a) ?? Infinity) - (this.order.get(b) ?? Infinity));
  }
}
