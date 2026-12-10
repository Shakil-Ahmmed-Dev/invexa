import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  catalogStatus,
  measurementDimension,
} from "./enums";
import { stores } from "./platform";
import { uuidV7PrimaryKey } from "./ids";

export const categories = pgTable(
  "categories",
  {
    id: uuidV7PrimaryKey(),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "restrict",
    }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    status: catalogStatus("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("categories_parent_idx").on(t.parentId)],
);

export const brands = pgTable("brands", {
  id: uuidV7PrimaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: catalogStatus("status").notNull().default("ACTIVE"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const units = pgTable("units", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  dimension: measurementDimension("dimension").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const products = pgTable(
  "products",
  {
    id: uuidV7PrimaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description"),
    imageUrl: text("image_url"),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "restrict" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "restrict" }),
    measurementDimension: measurementDimension("measurement_dimension").notNull(),
    status: catalogStatus("status").notNull().default("DRAFT"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [index("products_category_idx").on(t.categoryId), index("products_brand_idx").on(t.brandId)],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuidV7PrimaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    sku: text("sku").notNull().unique(),
    barcode: text("barcode"),
    baseUnitCode: text("base_unit_code")
      .notNull()
      .references(() => units.code, { onDelete: "restrict" }),
    measurementDimension: measurementDimension("measurement_dimension").notNull(),
    status: catalogStatus("status").notNull().default("DRAFT"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("product_variants_product_idx").on(t.productId),
    uniqueIndex("product_variants_barcode_unique")
      .on(t.barcode)
      .where(sql`${t.barcode} IS NOT NULL`),
  ],
);

export const variantUnitConversions = pgTable(
  "variant_unit_conversions",
  {
    id: uuidV7PrimaryKey(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    unitCode: text("unit_code")
      .notNull()
      .references(() => units.code, { onDelete: "restrict" }),
    factorToBase: numeric("factor_to_base", { precision: 18, scale: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("variant_unit_conversions_unique").on(t.variantId, t.unitCode),
    check("variant_unit_conversions_positive", sql`${t.factorToBase} > 0`),
  ],
);

export const storeProducts = pgTable(
  "store_products",
  {
    id: uuidV7PrimaryKey(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    enabled: boolean("enabled").notNull().default(false),
    priceMinorUnits: bigint("price_minor_units", { mode: "bigint" }),
    title: text("title"),
    description: text("description"),
    imageUrl: text("image_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("store_products_store_variant_unique").on(t.storeId, t.variantId),
    check(
      "store_products_enabled_requires_price",
      sql`${t.enabled} = false OR ${t.priceMinorUnits} IS NOT NULL`,
    ),
    check(
      "store_products_price_nonnegative",
      sql`${t.priceMinorUnits} IS NULL OR ${t.priceMinorUnits} >= 0`,
    ),
  ],
);

