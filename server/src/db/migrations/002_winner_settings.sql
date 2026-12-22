-- Per-pattern winner limits and optional unique-winner mode.
ALTER TABLE games
  ADD COLUMN unique_winners TINYINT(1) NOT NULL DEFAULT 0 AFTER max_players;

ALTER TABLE winning_patterns
  ADD COLUMN max_winners SMALLINT UNSIGNED NOT NULL DEFAULT 1 AFTER enabled;
