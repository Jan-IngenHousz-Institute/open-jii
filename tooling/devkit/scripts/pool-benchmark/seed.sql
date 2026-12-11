\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'ea_pool' OR EXISTS (SELECT FROM users) THEN
    RAISE EXCEPTION 'Run only on the fresh ea_pool benchmark database';
  END IF;
END $$;

INSERT INTO users (id, name, email, email_verified, registered)
SELECT md5('user:' || i)::uuid,
       CASE WHEN i = 1 THEN 'Avery Researcher' ELSE 'Synthetic Researcher ' || i END,
       CASE WHEN i = 1 THEN 'researcher@pool-bench.invalid' ELSE 'researcher-' || i || '@pool-bench.invalid' END,
       true, true
FROM generate_series(1, 360) AS i;

INSERT INTO profiles (user_id, first_name, last_name, position)
SELECT id, split_part(name, ' ', 1), substr(name, strpos(name, ' ') + 1), 'Field researcher'
FROM users;

INSERT INTO organizations (id, name, slug, type, description, base_permission, visibility)
SELECT md5('org:' || i)::uuid, 'Experimental Plant Science Station ' || i, 'synthetic-station-' || i,
       'research_institute', 'Field trial network for plant physiology and environmental monitoring.',
       (CASE WHEN i % 3 = 0 THEN 'none' ELSE 'read' END)::org_base_permission,
       (CASE WHEN i % 4 = 0 THEN 'public' ELSE 'private' END)::visibility
FROM generate_series(1, 240) AS i;

INSERT INTO organization_members (organization_id, user_id, role)
SELECT md5('org:' || i)::uuid, md5('user:' || (2 + i % 359))::uuid, 'owner'
FROM generate_series(1, 240) AS i
UNION ALL
SELECT md5('org:' || i)::uuid, md5('user:1')::uuid, CASE WHEN i = 1 THEN 'owner' ELSE 'member' END
FROM generate_series(1, 24) AS i;

CREATE TEMP TABLE fixture ON COMMIT DROP AS
SELECT kind, i, md5(kind || ':' || i)::uuid AS id,
       concat_ws(' ', crops[1 + (i / 11) % cardinality(crops)],
           topics[1 + i % cardinality(topics)], methods[1 + (i / 7) % cardinality(methods)],
           initcap(replace(kind, '_', ' ')), lpad(i::text, 4, '0')) AS name,
       format('Repeated measurements from %s plots to compare %s under %s. Observations include baseline and follow-up samples from three replicate blocks, with notes on instrument settings and quality checks.',
           crops[1 + (i / 11) % cardinality(crops)], topics[1 + i % cardinality(topics)],
           methods[1 + (i / 7) % cardinality(methods)]) AS description,
       md5('user:' || (1 + (i * 13 + i / 7) % 360))::uuid AS created_by,
       md5('org:' || (1 + (i * 7 + i / 13) % 240))::uuid AS organization_id,
       CASE WHEN i % 5 IN (0, 1) THEN 'public' ELSE 'private' END AS visibility
FROM (VALUES ('experiment', 5000), ('protocol', 2000), ('macro', 2000), ('workbook', 2000),
             ('calibration_definition', 300), ('device', 500), ('dashboard', 400), ('visualization', 500)) AS kinds(kind, n)
CROSS JOIN LATERAL generate_series(1, n) AS i
CROSS JOIN (SELECT
  ARRAY['Wheat','Barley','Soybean','Maize','Rice','Tomato','Oat','Lettuce','Millet','Sorghum'] AS crops,
  ARRAY['chlorophyll fluorescence','canopy temperature','soil moisture','leaf reflectance','root biomass',
        'water stress','stomatal conductance','seedling vigor','nitrogen uptake','photosynthesis','growth rate'] AS topics,
  ARRAY['drought recovery','field survey','greenhouse trial','light response','seasonal monitoring',
        'irrigation gradient','fertilizer comparison'] AS methods) AS terms;

INSERT INTO experiments (id, name, description, created_by, organization_id, visibility, status)
SELECT id, name, description, created_by, organization_id, visibility::experiment_visibility,
       (CASE WHEN i % 17 = 0 THEN 'archived' ELSE 'active' END)::experiment_status
FROM fixture WHERE kind = 'experiment';

INSERT INTO protocols (id, name, description, created_by, organization_id, visibility, family, code)
SELECT id, name, description, created_by, organization_id, visibility::visibility, 'multispeq', '[]'
FROM fixture WHERE kind = 'protocol';

INSERT INTO macros (id, name, filename, description, created_by, organization_id, visibility, language, code)
SELECT id, name, 'synthetic-' || i || '.py', description, created_by, organization_id,
       visibility::visibility, 'python', 'cGFzcw=='
FROM fixture WHERE kind = 'macro';

INSERT INTO workbooks (id, name, description, created_by, organization_id, visibility)
SELECT id, name, description, created_by, organization_id, visibility::visibility
FROM fixture WHERE kind = 'workbook';

INSERT INTO calibration_definitions
    (id, name, description, created_by, organization_id, visibility, family, capture_procedure, script, output_schema)
SELECT id, name, description, created_by, organization_id, visibility::visibility,
       'multispeq',
       '{"instruments":[{"role":"dut"}],"steps":[{"kind":"read","series":"par_sweep","read":[{"instrument":"dut","command":"get_par","as":"par_raw"}]}]}',
       'pass', '{"blocks":{"par":{"spec":{"type":"number"}}}}'
FROM fixture WHERE kind = 'calibration_definition';

INSERT INTO iot_devices (id, name, thing_name, thing_arn, serial_number, device_type, created_by, organization_id, visibility)
SELECT id, name, 'synthetic-' || i, 'arn:synthetic:' || i, 'leaf-sensor-' || i, 'multispeq',
       created_by, CASE WHEN i % 10 <> 0 THEN organization_id END, visibility::visibility
FROM fixture WHERE kind = 'device';

INSERT INTO experiment_dashboards (id, name, description, experiment_id, created_by)
SELECT id, name, description, md5('experiment:' || (1 + i * 7 % 5000))::uuid, created_by
FROM fixture WHERE kind = 'dashboard';

INSERT INTO experiment_visualizations (id, name, description, experiment_id, created_by, chart_family, chart_type, config, data_config)
SELECT id, name, description, md5('experiment:' || (1 + i * 11 % 5000))::uuid, created_by, 'basic', 'line', '{}', '{}'
FROM fixture WHERE kind = 'visualization';

INSERT INTO resource_grants (resource_type, resource_id, grantee_type, grantee_id, role, created_by)
SELECT kind::resource_type, id, 'user'::grantee_type, created_by, 'owner', created_by
FROM fixture WHERE kind NOT IN ('dashboard', 'visualization')
UNION ALL
SELECT kind::resource_type, id, 'user'::grantee_type, md5('user:1')::uuid, 'viewer', created_by
FROM fixture WHERE kind NOT IN ('dashboard', 'visualization') AND i % 11 = 0 AND created_by <> md5('user:1')::uuid
UNION ALL
SELECT kind::resource_type, id, 'organization'::grantee_type, md5('org:' || (1 + i % 240))::uuid, 'viewer', created_by
FROM fixture WHERE kind NOT IN ('dashboard', 'visualization') AND i % 3 = 0;

INSERT INTO resource_visits (user_id, resource_type, resource_id)
SELECT md5('user:1')::uuid, kind::resource_type, id
FROM fixture WHERE kind IN ('experiment', 'protocol', 'macro', 'workbook') AND visibility = 'public' AND i <= 25;

SELECT kind, count(*) FROM fixture GROUP BY kind ORDER BY kind;
COMMIT;
ANALYZE;
