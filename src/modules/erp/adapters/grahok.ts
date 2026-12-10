import { createMongoErpAdapter } from "./mongo-erp";

export const grahokAdapter = createMongoErpAdapter({
  erpKey: "grahok",
  displayName: "Grahok",
  aliases: [],
});
