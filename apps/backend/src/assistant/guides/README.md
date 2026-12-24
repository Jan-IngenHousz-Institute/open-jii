# Guides

Method guides that Ask openJII can read when a question needs one. `AssistantGuidesService` lists and
reads them. They are written by JII, reviewed in a pull request, and shipped with the backend.

Each guide is a folder with a `SKILL.md`. Text that only some questions need goes in `references/`.

## Rules

- `SKILL.md` starts with `name`, the same as the folder, and a one-line `description`. The model
  chooses a guide by that line alone. Both are part of the instructions, so a change to either raises
  `INSTRUCTIONS_VERSION`.
- A file stays under 24,000 bytes, because it is given to the model whole.
- Link to a page below `/guide/` on the docs site or to a file in the guide's own `references/`, nothing else.
  `SKILL.md` links every reference. The spec checks that each page, heading and file exists.
- Give a method statement only when a docs page or a JII source supports it. Otherwise list it under
  "Not covered here". Where the docs and another source disagree, follow the docs.
- A guide is advice. It never tells the assistant to change, run or share something.
- This repository is public. Leave out people, partners, sites and private experiments.
- A code block marked `protocol`, `macro` or `schedule` is an example the spec runs through the
  platform's own checks. Add its expected results there.
