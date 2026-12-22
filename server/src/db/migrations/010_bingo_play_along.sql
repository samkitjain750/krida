-- Lets a host take a ticket in their own Bingo game and resume it after reload.
ALTER TABLE players
  ADD COLUMN host_admin_id INT UNSIGNED NULL AFTER is_removed,
  ADD KEY idx_players_host_admin (game_id, host_admin_id);
