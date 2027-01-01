# Architecture decision records

Each record states one decision: its context, the decision, its consequences and the alternatives that were weighed. A record is not edited once accepted, but for its status: a later record supersedes or amends it. Questions that need the owner's decision are listed in the **Open questions** of the record they belong to, each with a recommendation; the contracts follow the recommendation until the owner decides, and are marked provisional where it matters. Once decided, the section becomes **Decided questions**, with the date and the decision. The six questions of KM-02 (in 0002, 0003, 0004 and 0005) were decided by the owner on 2026-12-15, as recommended; KM-31 settles the details of the block-builder one (0004) in 0007.

| #                                                   | Decision                                                            | Status                                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [0001](0001-engine-encapsulation.md)                | ProseMirror is the engine, behind k-meleon's own contracts          | Accepted                                                                                                                      |
| [0002](0002-document-model-and-value.md)            | One JSON document model; `value` is a string; rich and source views | Accepted                                                                                                                      |
| [0003](0003-text-type-contract.md)                  | The text type contract: data first, code as escape hatches          | Accepted                                                                                                                      |
| [0004](0004-declarative-syntax.md)                  | The declarative syntax definition                                   | Accepted, amended by KM-10; `percentEncoded` stable by 0012 (0.6.0), the `comment` rule and `EmbedContent` still experimental |
| [0005](0005-packaging-and-entry-points.md)          | One package, one entry point per text type, custom elements only    | Accepted                                                                                                                      |
| [0006](0006-plugins-and-entities.md)                | Editor plugins and linked entities                                  | Accepted, amended by KM-40; stable by 0012 (0.6.0)                                                                            |
| [0007](0007-block-model.md)                         | The block model of the block builder                                | Accepted                                                                                                                      |
| [0008](0008-block-builder.md)                       | The block builder component: lists, focus and renderers             | Accepted                                                                                                                      |
| [0009](0009-base-blocks.md)                         | The base blocks and their static HTML                               | Accepted                                                                                                                      |
| [0010](0010-custom-block-types.md)                  | Block types written outside k-meleon                                | Accepted                                                                                                                      |
| [0011](0011-autocomplete.md)                        | Autocompletion: a plugin on ds-suggestions, its triggers and keys   | Accepted; stable by 0012 (0.6.0)                                                                                              |
| [0012](0012-stable-plugin-and-autocomplete-apis.md) | The experimental APIs made stable in 0.6.0                          | Accepted, implemented in 0.6.0 by KM-53 and KM-55                                                                             |
| [0013](0013-public-api-for-1.0.md)                  | The public API before 1.0: what 0.7 fixes, adds and deprecates      | Accepted; KM-58a to KM-58d in 0.7.0, KM-60 and KM-61 in 1.0.0                                                                 |

## The decisions of the roadmap

The roadmap ([docs/roadmap.md](../roadmap.md), in French) took eight decisions before the architecture; they are recorded here.

| Roadmap | Decision                                                                                                         | Recorded in |
| ------- | ---------------------------------------------------------------------------------------------------------------- | ----------- |
| D1      | ProseMirror is the editing engine, encapsulated                                                                  | 0001        |
| D2      | Rich (WYSIWYG) editing, with a toggle to a source view                                                           | 0002        |
| D3      | `value` is a string in the syntax of the active type; the JSON model is available through a method               | 0002        |
| D4      | Tag prefix `km-`                                                                                                 | 0005        |
| D5      | One Stencil package, one entry point per text type (`k-meleon/types/<name>`)                                     | 0005        |
| D6      | No generated framework wrappers: the custom elements are used directly                                           | 0005        |
| D7      | Code, docs and README in English; the roadmap in French                                                          | this page   |
| D8      | One branch `claude/km-XX-<topic>` per task, one pull request, squash-merged when CI is green and the review done | this page   |

## Template

```md
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD
- Task: KM-XX

## Context

## Decision

## Consequences

## Alternatives

## Open questions
```
