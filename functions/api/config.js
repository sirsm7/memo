function jsonNoStore(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function onRequestGet(context) {
  const env = (context && context.env) || {};
  const supabaseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = String(env.SUPABASE_ANON_KEY || '').trim();
  const supabaseSchema = String(env.SUPABASE_SCHEMA || '').trim();
  const turnstileSiteKey = String(env.TURNSTILE_SITE_KEY || '').trim();

  if (!supabaseUrl || !supabaseAnonKey || !supabaseSchema) {
    return jsonNoStore({ ok: false, error: 'config_incomplete' }, 500);
  }

  return jsonNoStore({
    SUPABASE_URL: supabaseUrl,
    SUPABASE_ANON_KEY: supabaseAnonKey,
    SUPABASE_SCHEMA: supabaseSchema,
    TURNSTILE_SITE_KEY: turnstileSiteKey
  });
}

