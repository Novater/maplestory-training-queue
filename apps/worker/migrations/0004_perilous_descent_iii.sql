-- Launch with one map: Perilous Descent III (2 Octo spots, 3 Duskmander spots).
-- The earlier example maps are removed; admins add more on the Admin page.
DELETE FROM maps WHERE id IN ('perilous-descent', 'wild-boar-land', 'ant-tunnel-park', 'drake-cave', 'wolf-territory');
INSERT OR REPLACE INTO maps (id, name, slots, sort, updated_at) VALUES
  ('perilous-descent-iii', 'Perilous Descent III', '[{"tag":"Octo spot 1"},{"tag":"Octo spot 2"},{"tag":"Duskmander spot 1"},{"tag":"Duskmander spot 2"},{"tag":"Duskmander spot 3"}]', 10, 0);
