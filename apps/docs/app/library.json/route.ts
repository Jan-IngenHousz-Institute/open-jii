import { libraryPages } from "@/lib/library";

export const dynamic = "force-static";

export function GET() {
  return Response.json({ pages: libraryPages() });
}
