import type { NextApiRequest, NextApiResponse } from "next";
import { serverlessHandler } from "@evolving/api/serverless";

export const config = {
  api: { bodyParser: false, externalResolver: true },
  maxDuration: 60,
};

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const path = req.query.path;
  if (!Array.isArray(path)) return res.status(400).end();
  const search = new URL(req.url ?? "/", "http://internal").search;
  req.url = `/${path.map(encodeURIComponent).join("/")}${search}`;
  await serverlessHandler(req, res);
}
