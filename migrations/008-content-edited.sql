-- Claude-edited Writer copy (writer-first, PLAN.md rows 25-26).
--
-- When the Writer's section fails the gate, Claude edits it into the rules
-- without rewriting it (lib/content/claude-edit.js). The edit is stored next to
-- the draft so the comparison page can show exactly what changed.
--
-- `path` is how the section was decided: writer | edited | fresh (writer empty) |
-- fresh (edit error) | fresh (edit still failed).
-- `preservation` is { words, phrases, editedWords, draftWords }: the share of the
-- edited text's words and word pairs taken from the Writer's draft. Recorded, not
-- enforced.
ALTER TABLE content_sections ADD COLUMN IF NOT EXISTS path            text;
ALTER TABLE content_sections ADD COLUMN IF NOT EXISTS edited_content  jsonb;
ALTER TABLE content_sections ADD COLUMN IF NOT EXISTS edited_gate     jsonb;
ALTER TABLE content_sections ADD COLUMN IF NOT EXISTS preservation    jsonb;
ALTER TABLE content_sections ADD COLUMN IF NOT EXISTS edit_ms         integer;
ALTER TABLE content_sections ADD COLUMN IF NOT EXISTS edit_error      text;
