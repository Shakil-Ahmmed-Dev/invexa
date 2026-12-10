import { createMongoErpAdapter } from "./mongo-erp";

/**
 * Canonical key matches the `pustidhara` repository while accepting the
 * `pushtidhara` spelling used in Invexa docs as an alias.
 */
export const pustidharaAdapter = createMongoErpAdapter({
  erpKey: "pustidhara",
  displayName: "Pushtidhara",
  aliases: ["pushtidhara"],
});
