import { handler } from './handler'

// Where the function starts. Supabase runs supabase/functions/foillog/index.ts, which
// `npm run build:claude` makes from here.

declare const Deno: { serve(handler: (req: Request) => Response | Promise<Response>): unknown }

Deno.serve((req) => handler(req))
