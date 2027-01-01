ALTER TABLE "payments" ADD COLUMN "course_id" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "billing_from" text;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;