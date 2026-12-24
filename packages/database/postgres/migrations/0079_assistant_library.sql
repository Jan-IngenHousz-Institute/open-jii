CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "library_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"citation" jsonb,
	"digest" text NOT NULL,
	"embedding_model" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_documents_key" UNIQUE("kind","key"),
	CONSTRAINT "library_documents_kind" CHECK ("library_documents"."kind" IN ('docs', 'paper')),
	CONSTRAINT "library_documents_citation" CHECK (("library_documents"."kind" = 'paper') = ("library_documents"."citation" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "library_passages" (
	"document_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"heading" text,
	"link" text NOT NULL,
	"text" text NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce("heading", '')), 'B') || setweight(to_tsvector('english', "text"), 'C')) STORED NOT NULL,
	CONSTRAINT "library_passages_document_id_position_pk" PRIMARY KEY("document_id","position")
);
--> statement-breakpoint
ALTER TABLE "library_passages" ADD CONSTRAINT "library_passages_document_id_library_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."library_documents"("id") ON DELETE cascade ON UPDATE no action;