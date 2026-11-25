Refer to these when running git commands:

* https://raw.githubusercontent.com/silvermine/silvermine-info/refs/heads/master/commit-history.md
* https://raw.githubusercontent.com/silvermine/standardization/refs/heads/master/commitlint.js

ABSOLUTELY DO NOT `git push` without express permission

## Commit message format

Commits must follow the Conventional Commits specification:

```text
<type>(<scope>): <subject> (#issue)

[optional body]

[optional footer]
```

* Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`,
  `chore`, `config`, `revert`
* The ONLY scoped commits allowed are `sub(feat):` and `sub(fix):`, for a sub-commit of a
  larger feature or fix

## Subject line

* **72 characters maximum** for the full header (type + scope + subject + issue)
* Imperative mood ("add feature"), lowercase start (except proper nouns), no period at
  the end
* End with the issue number as `(#xxxxx)`. Put additional issue numbers in the body or
  footer
* Describe **what** the commit does, not what was wrong

## Body

* Bodies are discouraged. Add one only to explain **why**, when the subject does not fully
  explain the commit
* **90 characters maximum** per line
* Describe the outcome or behavior change, not how the code does it
* Prefer plain language over technical jargon
* Use markdown formatting for lists

## Footer

* Breaking changes: start with `BREAKING CHANGE:` (case-sensitive)
* Extra ticket references: `Closes #123`, `Fixes #456`

## Commit content

* Each commit is a cohesive unit of work that can be reviewed on its own
* No "fix review stuff" commits. Squash/rebase into the original commits
* Renames/moves in separate commits from content changes. Import updates can be included
  with file moves

## Examples

Subject-only (preferred):

```text
fix: handle expired tokens in auth refresh flow (#12345)
```

With body (only when needed):

```text
refactor: replace API request queue with streaming pipeline

The queue-based approach caused memory pressure under high concurrency
because it buffered entire responses before forwarding.
```
