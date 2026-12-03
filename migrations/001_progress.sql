BEGIN;

SELECT pg_advisory_xact_lock(732800221, 1);

CREATE TABLE IF NOT EXISTS players (
  id text COLLATE "C" PRIMARY KEY,
  doc text NOT NULL,
  updated_at bigint NOT NULL,
  synced_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS scores (
  player_id text COLLATE "C" NOT NULL REFERENCES players(id),
  game_id text NOT NULL,
  best integer NOT NULL DEFAULT 0,
  stars integer NOT NULL DEFAULT 0,
  plays integer NOT NULL DEFAULT 0,
  completed integer NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, game_id)
);

CREATE INDEX IF NOT EXISTS idx_scores_game_best ON scores (game_id, best DESC, player_id);
CREATE INDEX IF NOT EXISTS idx_scores_global_best ON scores (best DESC, player_id) WHERE best > 0;

COMMIT;
