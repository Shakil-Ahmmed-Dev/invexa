CREATE INDEX "reservation_fulfillment_items_fulfillment_idx" ON "reservation_fulfillment_items" USING btree ("fulfillment_id");--> statement-breakpoint
CREATE INDEX "reservation_fulfillments_reservation_idx" ON "reservation_fulfillments" USING btree ("reservation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reservation_items_reservation_variant_unique" ON "reservation_items" USING btree ("reservation_id","variant_id");--> statement-breakpoint
CREATE INDEX "reservation_items_variant_idx" ON "reservation_items" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "reservations_open_expiry_idx" ON "reservations" USING btree ("expires_at") WHERE "reservations"."status" IN ('ACTIVE','PARTIALLY_FULFILLED') AND "reservations"."expires_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "reservations_store_created_idx" ON "reservations" USING btree ("store_id","created_at","id");