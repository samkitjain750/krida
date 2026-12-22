-- Rename site visibility key kart → ocho (game is branded Ocho).
INSERT INTO site_settings (setting_key, setting_value)
SELECT 'game_visible.ocho', setting_value FROM site_settings WHERE setting_key = 'game_visible.kart'
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);

INSERT IGNORE INTO site_settings (setting_key, setting_value) VALUES ('game_visible.ocho', '0');

DELETE FROM site_settings WHERE setting_key = 'game_visible.kart';
