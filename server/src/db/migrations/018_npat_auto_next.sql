-- Auto-start the next NPAT round after peer checks (host can disable).
ALTER TABLE npat_games
  ADD COLUMN auto_next_round TINYINT(1) NOT NULL DEFAULT 1 AFTER round_ends_at,
  ADD COLUMN next_round_at DATETIME(3) NULL AFTER auto_next_round;

ALTER TABLE npat_players
  ADD COLUMN is_host_player TINYINT(1) NOT NULL DEFAULT 0 AFTER score;
