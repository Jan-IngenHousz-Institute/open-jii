\set ON_ERROR_STOP on

-- A fresh ea_pool must pass seed.sql's empty-database guard. The search replay
-- instead starts with a disposable copy of that seed, never its retained source.
SELECT current_database() = 'ea_pool' AS load_base \gset
\if :load_base
  \ir seed.sql
\endif

BEGIN;
DO $guard$
BEGIN
  IF (current_database() <> 'ea_pool' AND current_database() !~ '^ea_search1_cells_[a-z0-9]{8}$')
     OR (SELECT count(*) FROM users) <> 360
     OR NOT EXISTS (SELECT FROM users WHERE id = md5('user:1')::uuid AND name = 'Avery Researcher')
     OR (SELECT count(*) FROM workbooks WHERE cells = '[]'::jsonb) <> 2000
     OR (SELECT count(*) FROM experiments WHERE workbook_id IS NULL) <> 5000
     OR (SELECT count(*) FROM resource_grants) <> 16795 THEN
    RAISE EXCEPTION 'Expected an untouched copy of the synthetic pool benchmark seed';
  END IF;
END $guard$;

-- Each workbook repeats its first protocol and macro in the last stage.
WITH stages AS (
  SELECT i, s, CASE WHEN s = 2 + (i - 1) % 3 THEN 0 ELSE s - 1 END AS offset_id
  FROM generate_series(1, 2000) AS i
  CROSS JOIN LATERAL generate_series(1, 2 + (i - 1) % 3) AS s
), cells AS (
  SELECT i, jsonb_agg(cell ORDER BY s, ord) AS payload
  FROM stages CROSS JOIN LATERAL (VALUES
    (1, jsonb_build_object('id', 'note-' || s, 'type', 'markdown',
        'content', 'Station ' || i || ' observation ' || s || '. Record leaf angle and ambient light before taking the next reading.')),
    (2, jsonb_build_object('id', 'protocol-' || s, 'type', 'protocol', 'payload', jsonb_build_object(
        'protocolId', md5('protocol:' || (1 + (i - 1 + 37 * offset_id) % 2000))::uuid, 'version', 1))),
    (3, jsonb_build_object('id', 'macro-' || s, 'type', 'macro', 'payload', jsonb_build_object(
        'macroId', md5('macro:' || (1 + ((i - 1) * 11 + 25 + 43 * offset_id) % 2000))::uuid, 'language', 'python'))),
    (4, jsonb_build_object('id', 'output-' || s, 'type', 'output', 'producedBy', 'macro-' || s,
        'data', jsonb_build_object('sample', i, 'values', ARRAY[i + s, 19, 51, 530, 197, 12, 98, 33, 88, 122, 98, 17, 82, 6, 2, s])))
  ) AS v(ord, cell)
  GROUP BY i
)
UPDATE workbooks w SET cells = c.payload FROM cells c WHERE w.id = md5('workbook:' || c.i)::uuid;

UPDATE experiments e SET workbook_id = md5('workbook:' || (2 * i))::uuid
FROM generate_series(1, 1000) AS i WHERE e.id = md5('experiment:' || i)::uuid;

-- Only linked children carry this word. Protocol 87 is private and experiment 85 is archived.
UPDATE protocols SET name = 'Verdantprobe ' || name
WHERE id IN (md5('protocol:10')::uuid, md5('protocol:40')::uuid, md5('protocol:87')::uuid);
UPDATE macros SET name = 'Verdantprobe ' || name
WHERE id IN (md5('macro:235')::uuid, md5('macro:455')::uuid);
UPDATE experiments SET name = 'Verdantprobe ' || name
WHERE id IN (md5('experiment:15')::uuid, md5('experiment:20')::uuid, md5('experiment:85')::uuid);

INSERT INTO organization_members (organization_id, user_id, role)
SELECT md5('org:' || i)::uuid, md5('user:360')::uuid, 'member'
FROM generate_series(81, 120) AS i;

INSERT INTO teams (id, name, organization_id, member_count)
SELECT md5('bench-team:' || i)::uuid, 'Supplement team ' || i, md5('org:' || (80 + i))::uuid, 1
FROM generate_series(1, 12) AS i;

INSERT INTO team_members (team_id, user_id)
SELECT md5('bench-team:' || i)::uuid, md5('user:360')::uuid FROM generate_series(1, 12) AS i;

WITH resources AS (
  SELECT kind::resource_type AS k, md5(kind || ':' || i)::uuid AS id, i
  FROM (VALUES ('experiment', 5000), ('protocol', 2000), ('macro', 2000), ('workbook', 2000)) AS r(kind, n)
  CROSS JOIN LATERAL generate_series(1, n) AS i
)
INSERT INTO resource_grants (resource_type, resource_id, grantee_type, grantee_id, role)
SELECT k, id, 'team'::grantee_type, md5('bench-team:' || (1 + i % 12))::uuid, 'viewer'
FROM resources WHERE i % 3 = 1 OR i % 11 = 0
UNION ALL
SELECT k, id, 'organization'::grantee_type, md5('org:' || (81 + i % 40))::uuid, 'viewer'
FROM resources WHERE i % 4 = 3 OR i % 11 = 0
ON CONFLICT DO NOTHING;

DO $verify$
BEGIN
  IF NOT (SELECT count(*) = 2000
                 AND count(*) FILTER (WHERE jsonb_array_length(cells) = 8) = 667
                 AND count(*) FILTER (WHERE jsonb_array_length(cells) = 12) = 667
                 AND count(*) FILTER (WHERE jsonb_array_length(cells) = 16) = 666
                 AND count(*) FILTER (WHERE search_vector @@ plainto_tsquery('english', 'ambient light')) = 2000
                 AND count(*) FILTER (WHERE search_vector @@ to_tsquery('english', 'verdantprobe:*')
                    OR name % 'verdantprobe' OR name ILIKE '%verdantprobe%') = 0
          FROM workbooks)
     OR NOT (SELECT count(*) = 1000 AND count(*) FILTER (WHERE status = 'active') = 942
                 AND count(*) FILTER (WHERE status = 'archived') = 58
             FROM experiments WHERE workbook_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Unexpected workbook sizes, searchable text or experiment links';
  END IF;

  IF (
    WITH refs AS (
      SELECT w.id, cell->>'type' AS kind,
             coalesce(cell->'payload'->>'protocolId', cell->'payload'->>'macroId')::uuid AS child
      FROM workbooks w CROSS JOIN LATERAL jsonb_array_elements(w.cells) cell
      WHERE cell->>'type' IN ('protocol', 'macro')
    )
    SELECT count(*) FROM (
      SELECT kind FROM refs GROUP BY kind
      HAVING count(*) = 5999 AND count(DISTINCT (id, child)) = 3999 AND count(DISTINCT child) = 2000
    ) AS repeated
  ) <> 2 THEN
    RAISE EXCEPTION 'Expected repeated references to all protocols and macros';
  END IF;

  IF (SELECT count(*) FROM resource_grants) <> 24452 OR (
    SELECT count(*) FROM (
      SELECT resource_type, resource_id FROM resource_grants
      WHERE (grantee_type = 'team' AND grantee_id IN
             (SELECT team_id FROM team_members WHERE user_id = md5('user:360')::uuid))
         OR (grantee_type = 'organization' AND grantee_id IN
             (SELECT organization_id FROM organization_members WHERE user_id = md5('user:360')::uuid))
      GROUP BY resource_type, resource_id
      HAVING count(DISTINCT grantee_type) = 2
    ) AS shared
  ) <> 1832 THEN
    RAISE EXCEPTION 'Unexpected grants or team and organization overlap for reader 360';
  END IF;
END $verify$;
COMMIT;

VACUUM (ANALYZE) workbooks, experiments, protocols, macros, teams, team_members, organization_members, resource_grants;
