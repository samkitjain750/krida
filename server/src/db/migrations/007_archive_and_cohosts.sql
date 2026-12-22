-- Soft-delete (archive) for Bingo + Mafia, and co-host access per game.

ALTER TABLE games
  ADD COLUMN archived_at DATETIME(3) NULL AFTER cancelled_at,
  ADD KEY ix_games_archived (archived_at);

ALTER TABLE mafia_games
  ADD COLUMN archived_at DATETIME(3) NULL AFTER completed_at,
  ADD KEY ix_mafia_games_archived (archived_at);

CREATE TABLE game_cohosts (
  game_id INT UNSIGNED NOT NULL,
  admin_id INT UNSIGNED NOT NULL,
  added_by INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (game_id, admin_id),
  KEY ix_game_cohosts_admin (admin_id),
  CONSTRAINT fk_game_cohosts_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  CONSTRAINT fk_game_cohosts_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE,
  CONSTRAINT fk_game_cohosts_added_by FOREIGN KEY (added_by) REFERENCES admins(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE mafia_game_cohosts (
  game_id INT UNSIGNED NOT NULL,
  admin_id INT UNSIGNED NOT NULL,
  added_by INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (game_id, admin_id),
  KEY ix_mafia_game_cohosts_admin (admin_id),
  CONSTRAINT fk_mafia_game_cohosts_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_game_cohosts_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_game_cohosts_added_by FOREIGN KEY (added_by) REFERENCES admins(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
