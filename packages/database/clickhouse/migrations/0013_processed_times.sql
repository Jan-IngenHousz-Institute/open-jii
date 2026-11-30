-- A read of a window of processed_timestamp, which is outside the sorting key, reads every granule
-- of its experiment. With each granule's range the store skips those the window cannot meet. A read
-- through FINAL also reads the granules holding other copies of the rows it found, which
-- use_skip_indexes_if_final_exact_mode (on by default, and sent by the backend) asks for, so a copy
-- a newer one replaced never comes back.
ALTER TABLE measurements ADD INDEX IF NOT EXISTS processed_times processed_timestamp TYPE minmax GRANULARITY 1;

ALTER TABLE measurements MATERIALIZE INDEX processed_times SETTINGS mutations_sync = 2;

ALTER TABLE macro_results ADD INDEX IF NOT EXISTS processed_times processed_timestamp TYPE minmax GRANULARITY 1;

ALTER TABLE macro_results MATERIALIZE INDEX processed_times SETTINGS mutations_sync = 2;
