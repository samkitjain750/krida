-- Mafia practice mode: God-controlled practice players so one person can test a whole game (additive).
ALTER TABLE mafia_players ADD COLUMN is_practice TINYINT(1) NOT NULL DEFAULT 0 AFTER bingo_player_id;
