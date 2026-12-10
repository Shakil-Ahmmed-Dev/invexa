import { deleteUnitConversion } from "@/modules/catalog/conversions";
import { requireCatalogAdmin } from "@/server/authz";
import {
  emptyResponse,
  handleApi,
  readUuidParam,
} from "@/server/http";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ variantId: string; unitCode: string }> },
) {
  const { variantId, unitCode } = await params;
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    await deleteUnitConversion(
      readUuidParam(variantId, "variantId"),
      unitCode.toUpperCase(),
    );
    return emptyResponse(requestId);
  });
}
