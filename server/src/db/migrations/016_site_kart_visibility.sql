-- Hide Ocho (kart) from the public site by default; hosts can re-enable via Games shown.
INSERT IGNORE INTO site_settings (setting_key, setting_value) VALUES ('game_visible.kart', '0');
