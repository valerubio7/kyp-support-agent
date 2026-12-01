-- Lease de la cola de replanificación: quien toma una fila la marca como tomada hasta `claimed_until`; si muere, al vencer otro la retoma.
ALTER TABLE replan_queue ADD COLUMN claimed_until timestamptz;
