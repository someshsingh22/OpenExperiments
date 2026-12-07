-- Removes only the temporary NeurIPS judge campaign. Human votes and ratings are untouched.
UPDATE arena_llm_campaigns SET enabled = 0 WHERE id = 'neurips-2026-temporary';
DELETE FROM arena_llm_votes WHERE campaign_id = 'neurips-2026-temporary';
DELETE FROM arena_llm_pairs WHERE campaign_id = 'neurips-2026-temporary';
DELETE FROM arena_llm_campaigns WHERE id = 'neurips-2026-temporary';
