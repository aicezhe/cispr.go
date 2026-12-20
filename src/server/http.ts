// Small helpers shared by all route handlers.

export class HttpError extends Error {
  status: number;
  extra?: Record<string, unknown>; // e.g. { code: "subscribe_required", url } for the UI
  // plain fields instead of constructor parameter properties: this file is also loaded by node's type stripping in tests
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

type Ctx = { params: Promise<Record<string, string>> };

// Wraps a handler: returns its value as JSON, turns HttpError into a proper status code,
// and hides unexpected errors behind a generic 500 (details go to the server log only).
export function handle(fn: (req: Request, ctx: Ctx) => Promise<unknown>) {
  return async (req: Request, ctx: Ctx) => {
    try {
      const out = await fn(req, ctx);
      return out instanceof Response ? out : Response.json(out);
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ ...e.extra, error: e.message }, { status: e.status });
      console.error(e);
      return Response.json({ error: "Что-то пошло не так. Попробуйте ещё раз." }, { status: 500 });
    }
  };
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {}
  throw new HttpError(400, "Некорректный запрос");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(value: unknown, what = "id"): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new HttpError(400, `Некорректный ${what}`);
  return value;
}
