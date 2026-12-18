-- Example map presets. Admins can edit these and add more on the Admin page.
INSERT INTO maps (id, name, slots, sort, updated_at) VALUES
  ('perilous-descent', 'Perilous Descent', '[{"tag":"Octo spot 1"},{"tag":"Octo spot 2"},{"tag":"Duskmander spot 1"},{"tag":"Duskmander spot 2"},{"tag":"Duskmander spot 3"}]', 10, 0),
  ('wild-boar-land', 'Wild Boar Land', '[{"tag":"Top ledge"},{"tag":"Middle"},{"tag":"Bottom left"},{"tag":"Bottom right"}]', 20, 0),
  ('ant-tunnel-park', 'Ant Tunnel Park', '[{"tag":"Upper tunnel"},{"tag":"Lower tunnel"},{"tag":"Rope side"}]', 30, 0),
  ('drake-cave', 'Drake Cave', '[{"tag":"Left drakes"},{"tag":"Right drakes"},{"tag":"Middle platform"},{"tag":"Bottom"}]', 40, 0),
  ('wolf-territory', 'Wolf Territory', '[{"tag":"Top"},{"tag":"Middle"},{"tag":"Bottom"}]', 50, 0);
