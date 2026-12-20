import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { authenticateRequest } from "./auth";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** The id of the request's session (null when not signed in), so it can be ended or kept on its own */
  sessionId: string | null;
};

export async function createContext(opts: CreateExpressContextOptions): Promise<TrpcContext> {
  const auth = await authenticateRequest(opts.req);
  return {
    req: opts.req,
    res: opts.res,
    user: auth?.user ?? null,
    sessionId: auth?.sessionId ?? null,
  };
}
