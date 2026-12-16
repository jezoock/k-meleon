// The error of a syntax definition that the declarative engine cannot honour. Reading user input never throws: only a
// definition does, once, when the engine compiles it (docs/adr/0004-declarative-syntax.md).

/**
 * A syntax definition the declarative engine cannot honour: an unknown node, a template it cannot read back, an invalid
 * regular expression, rules it cannot combine. The message names the text type, the rule and the reason; so do the fields.
 */
export class SyntaxDefinitionError extends Error {
  /** The name of the text type. */
  readonly textType: string;
  /** Where in the definition: `blocks[2] (prefix rule of "heading")`, `escapes.text`, `blockSeparator`. */
  readonly rule: string;
  /** What is wrong with it. */
  readonly reason: string;

  constructor(textType: string, rule: string, reason: string) {
    super(`The syntax of the text type "${textType}" cannot be honoured: ${rule}: ${reason}.`);
    this.name = 'SyntaxDefinitionError';
    this.textType = textType;
    this.rule = rule;
    this.reason = reason;
  }
}
