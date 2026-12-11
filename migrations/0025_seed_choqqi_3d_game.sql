-- Seed first native Bilim UZ 3D arena game: Bilim Cho'qqisi 3D
INSERT OR REPLACE INTO games (
  id,
  title,
  description,
  category,
  mode,
  url,
  cover_url,
  open_mode,
  plays_count,
  active,
  created_at,
  updated_at
) VALUES (
  'game_bilim_choqqi_3d',
  'Bilim Cho''qqisi 3D',
  'Three.js 3D spiral minoraga ko''tariling! Bilim UZ bazasidagi barcha fanlar (Matematika, IT, Ingliz tili va boshqalar) bo''yicha tezkor savollarga javob bering, Firewall Bosslarni yenging, 3D dron skinlarini oching va real Bilim Coin ishlang.',
  'Barcha fanlar',
  'solo',
  'https://bilimuz.dpdns.org/games/choqqi-3d.html',
  '',
  'embed',
  COALESCE((SELECT plays_count FROM games WHERE id = 'game_bilim_choqqi_3d'), 0),
  1,
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  CAST(strftime('%s','now') AS INTEGER) * 1000
);
