-- Hands-free Bingo: server-paced number calling and automatic claim checking.
ALTER TABLE games
  ADD COLUMN auto_call TINYINT(1) NOT NULL DEFAULT 0 AFTER unique_winners,
  ADD COLUMN auto_call_seconds SMALLINT UNSIGNED NOT NULL DEFAULT 6 AFTER auto_call,
  ADD COLUMN auto_claims TINYINT(1) NOT NULL DEFAULT 0 AFTER auto_call_seconds;
