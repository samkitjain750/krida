-- NPAT was always listed on the home page; default to shown so existing sites keep that behaviour.
INSERT IGNORE INTO site_settings (setting_key, setting_value) VALUES ('game_visible.npat', '1');
