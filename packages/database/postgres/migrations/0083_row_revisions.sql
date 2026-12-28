SET LOCAL lock_timeout = '5s';--> statement-breakpoint
-- The order of the tables matters: each stays locked until the end. Saving a chart or dashboard locks
-- its own table and then experiments. Changing the workbook of an experiment locks experiments and then flows.
ALTER TABLE "experiment_dashboards" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "experiment_visualizations" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "experiments" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "flows" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE TRIGGER experiment_dashboards_revision BEFORE INSERT OR UPDATE ON experiment_dashboards
  FOR EACH ROW EXECUTE FUNCTION advance_resource_revision();
--> statement-breakpoint
CREATE TRIGGER experiment_visualizations_revision BEFORE INSERT OR UPDATE ON experiment_visualizations
  FOR EACH ROW EXECUTE FUNCTION advance_resource_revision();
--> statement-breakpoint
-- touch_experiment() sets only updated_at when a chart, dashboard, flow, location or device changes.
-- That must not refuse an edit to the experiment itself, so every column except updated_at is listed.
CREATE TRIGGER experiments_revision BEFORE INSERT OR UPDATE OF
  id, revision, name, description, status, visibility, embargo_until, anonymize_contributors,
  workbook_id, workbook_version_id, organization_id, created_by, created_at
  ON experiments
  FOR EACH ROW EXECUTE FUNCTION advance_resource_revision();
--> statement-breakpoint
-- A flow is addressed by its experiment, so a deleted and recreated flow keeps its address.
-- Its revisions come from one sequence, so the new flow never repeats a revision of the old one.
-- Flows that exist already have revision 1.
CREATE SEQUENCE flow_revision_seq AS bigint START WITH 2;
--> statement-breakpoint
CREATE FUNCTION advance_flow_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := nextval('flow_revision_seq');
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER flows_revision BEFORE INSERT OR UPDATE ON flows
  FOR EACH ROW EXECUTE FUNCTION advance_flow_revision();
