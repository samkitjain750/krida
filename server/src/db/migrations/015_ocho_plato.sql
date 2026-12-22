-- Plato-style Ocho: pending draw stack, X-Ray peek, max 6 players.

ALTER TABLE kart_games
  ADD COLUMN pending_draw SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER last_action,
  ADD COLUMN pending_from_seat SMALLINT NULL AFTER pending_draw;

ALTER TABLE kart_players
  ADD COLUMN xray_peek JSON NULL AFTER called_last;

-- Cap existing rooms before tightening the CHECK (was 2–8).
UPDATE kart_games SET max_players = LEAST(max_players, 6) WHERE max_players > 6;

ALTER TABLE kart_games DROP CHECK ck_kart_games_players;
ALTER TABLE kart_games
  MODIFY max_players TINYINT UNSIGNED NOT NULL DEFAULT 6,
  ADD CONSTRAINT ck_kart_games_players CHECK (max_players BETWEEN 2 AND 6);
