-- Rename Kart tables/indexes to Ocho (API and code already use ocho_*).

RENAME TABLE kart_games TO ocho_games, kart_players TO ocho_players;

ALTER TABLE ocho_games
  RENAME INDEX uq_kart_games_code TO uq_ocho_games_code,
  RENAME INDEX ix_kart_games_pin TO ix_ocho_games_pin,
  RENAME INDEX ix_kart_games_admin TO ix_ocho_games_admin;

ALTER TABLE ocho_games DROP FOREIGN KEY fk_kart_games_admin;
ALTER TABLE ocho_games
  ADD CONSTRAINT fk_ocho_games_admin FOREIGN KEY (created_by) REFERENCES admins(id);

ALTER TABLE ocho_games DROP CHECK ck_kart_games_players;
ALTER TABLE ocho_games
  ADD CONSTRAINT ck_ocho_games_players CHECK (max_players BETWEEN 2 AND 6);

ALTER TABLE ocho_players
  RENAME INDEX uq_kart_players_name TO uq_ocho_players_name,
  RENAME INDEX uq_kart_players_session TO uq_ocho_players_session,
  RENAME INDEX uq_kart_players_seat TO uq_ocho_players_seat,
  RENAME INDEX ix_kart_players_game TO ix_ocho_players_game;

ALTER TABLE ocho_players DROP FOREIGN KEY fk_kart_players_game;
ALTER TABLE ocho_players
  ADD CONSTRAINT fk_ocho_players_game FOREIGN KEY (game_id) REFERENCES ocho_games(id) ON DELETE CASCADE;
