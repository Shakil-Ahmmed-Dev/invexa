import {
  listUnitConversions,
  upsertUnitConversion,
} from "@/modules/catalog/conversions";
import { UnitConversionUpsert } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readUuidParam,
} from "@/server/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    return jsonResponse(
      await listUnitConversions(readUuidParam(variantId, "variantId")),
      { requestId },
    );
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ variantId: string }> },
) {
  const { variantId } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, UnitConversionUpsert);
    return jsonResponse(
      await upsertUnitConversion(
        readUuidParam(variantId, "variantId"),
        input,
      ),
      { status: 201, requestId },
    );
  });
}
