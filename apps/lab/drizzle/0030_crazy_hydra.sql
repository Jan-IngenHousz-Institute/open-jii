CREATE TABLE "seed_lot_genotype_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_id" uuid NOT NULL,
	"cross_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"genotype_id" uuid NOT NULL,
	"created_genotype" boolean NOT NULL,
	CONSTRAINT "seed_genotype_assignment_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_genotype_assignment_lot" UNIQUE("organization_id","collection_id","lot_id"),
	CONSTRAINT "seed_genotype_assignment_command" UNIQUE("organization_id","collection_id","command_id")
);
--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_lot_genotype_assignments_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_genotype_assignment_collection_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_genotype_assignment_lot_fk" FOREIGN KEY ("organization_id","collection_id","lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_genotype_assignment_genotype_fk" FOREIGN KEY ("organization_id","collection_id","genotype_id") REFERENCES "public"."seed_genotypes"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_genotype_assignment_cross_fk" FOREIGN KEY ("organization_id","collection_id","lot_id","cross_id") REFERENCES "public"."seed_harvests"("organization_id","collection_id","lot_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_genotype_assignment_command_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_genotype_assignments" ADD CONSTRAINT "seed_genotype_assignment_event_fk" FOREIGN KEY ("organization_id","collection_id","id") REFERENCES "public"."seed_events"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.seed_lot_genotype_assignments FROM equipment_runtime, PUBLIC;
--> statement-breakpoint
CREATE TRIGGER seed_genotype_assignment_append_only BEFORE UPDATE OR DELETE ON public.seed_lot_genotype_assignments
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE FUNCTION public.validate_seed_genotype_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 PERFORM 1 FROM public.seed_lots WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND id=NEW.lot_id AND genotype_id IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Only an unassigned cross offspring lot can receive a genotype'; END IF;
 PERFORM 1 FROM public.seed_harvests WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND id=NEW.cross_id AND lot_id=NEW.lot_id AND kind='cross';
 IF NOT FOUND THEN RAISE EXCEPTION 'Genotype assignment requires the lot cross fact'; END IF;
 PERFORM 1 FROM public.seed_commands WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND id=NEW.command_id AND actor_id=NEW.actor_id AND kind='lot_genotype_assigned'
 AND result=jsonb_build_object('assignmentId',NEW.id::text,'lotId',NEW.lot_id::text,'genotypeId',NEW.genotype_id::text);
 IF NOT FOUND THEN RAISE EXCEPTION 'Genotype assignment requires its canonical receipt'; END IF;
 PERFORM 1 FROM public.seed_events WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND id=NEW.id AND actor_id=NEW.actor_id AND lot_id=NEW.lot_id AND kind='lot_genotype_assigned'
 AND payload=jsonb_build_object('assignmentId',NEW.id::text,'genotypeId',NEW.genotype_id::text,'createdGenotype',NEW.created_genotype);
 IF NOT FOUND THEN RAISE EXCEPTION 'Genotype assignment requires its audited event'; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_genotype_assignment_validate BEFORE INSERT ON public.seed_lot_genotype_assignments
FOR EACH ROW EXECUTE FUNCTION public.validate_seed_genotype_assignment();
--> statement-breakpoint
CREATE FUNCTION public.guard_cross_genotype_projection() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF NEW.genotype_id IS NOT DISTINCT FROM OLD.genotype_id THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.seed_harvests WHERE organization_id=OLD.organization_id AND collection_id=OLD.collection_id AND lot_id=OLD.id AND kind='cross';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF OLD.genotype_id IS NULL AND NEW.genotype_id IS NOT NULL
 AND (to_jsonb(NEW)-'genotype_id') IS NOT DISTINCT FROM (to_jsonb(OLD)-'genotype_id')
 AND EXISTS (SELECT 1 FROM public.seed_lot_genotype_assignments WHERE organization_id=OLD.organization_id AND collection_id=OLD.collection_id AND lot_id=OLD.id AND genotype_id=NEW.genotype_id)
 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Cross genotype projection requires its permanent assignment fact';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_lots_genotype_projection BEFORE UPDATE OF genotype_id ON public.seed_lots
FOR EACH ROW EXECUTE FUNCTION public.guard_cross_genotype_projection();
--> statement-breakpoint
CREATE FUNCTION public.apply_seed_genotype_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 UPDATE public.seed_lots SET genotype_id=NEW.genotype_id WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND id=NEW.lot_id AND genotype_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cross genotype was already assigned'; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_genotype_assignment_project AFTER INSERT ON public.seed_lot_genotype_assignments
FOR EACH ROW EXECUTE FUNCTION public.apply_seed_genotype_assignment();
