// The crew's Supabase project. Both values are public by design: they ship inside the site, and
// what each person can see is decided by the database rules in supabase/schema.sql.
export const SUPABASE_URL = 'https://fgofyropcjrshvnkbpah.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_rIPXDOeNRfwF8B2D3pyorw_afhxjIj-'

/**
 * Who runs this site and answers for the riders' data: the law wants both on the Privacy page, so without
 * them the site is not published (see vite.config.ts).
 */
export const OWNER = { name: 'Zeno Tarlao', email: 'zeno.tarlao@gmail.com' }

/** The address a rider gives Claude to connect it to their FoilLog: the function in supabase/functions/foillog. */
export const CLAUDE_URL = `${SUPABASE_URL}/functions/v1/foillog`
