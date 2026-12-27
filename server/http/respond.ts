// Small response helpers and the route-table typing every route file uses.
export const json = (body: unknown, status = 200) => Response.json(body, { status })
export const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })

// A route table, typed as Bun.serve types it, so `req.params` knows each path's parameters.
export const routes = <R extends string>(table: Bun.Serve.Routes<undefined, R>) => table

// Every dynamic route gets the same security headers.
export type Handler = (req: Request & { params: Record<string, string> }) => Response | Promise<Response>
export const secure =
  (handler: Handler): Handler =>
  async (req) => {
    const response = await handler(req)
    response.headers.set('cache-control', 'no-store')
    response.headers.set('referrer-policy', 'no-referrer')
    response.headers.set('x-content-type-options', 'nosniff')
    return response
  }
