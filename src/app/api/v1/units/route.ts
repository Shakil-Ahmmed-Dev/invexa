import { createUnit, listUnits } from "@/modules/catalog/units";
import { UnitCreate, UnitListQuery } from "@/modules/catalog/schemas";
import { requireCatalogAdmin, requireUser } from "@/server/authz";
import {
  handleApi,
  jsonResponse,
  readJsonBody,
  readQuery,
} from "@/server/http";

export async function GET(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireUser(request);
    const query = readQuery(request, UnitListQuery);
    return jsonResponse(await listUnits(query), { requestId });
  });
}

export async function POST(request: Request) {
  return handleApi(request, async ({ requestId }) => {
    await requireCatalogAdmin(request);
    const input = await readJsonBody(request, UnitCreate);
    return jsonResponse(await createUnit(input), { status: 201, requestId });
  });
}
