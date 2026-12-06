let cachedConfig = null;
let cachedClient = null;
let scriptPromise = null;

export async function getSupabasePublicConfig() {
  if (cachedConfig) return cachedConfig;
  const res = await fetch('/api/config/public', { credentials: 'same-origin' });
  cachedConfig = await res.json();
  return cachedConfig;
}

function loadSupabaseUmd() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/supabase.js';
    script.onload = () => resolve(window.supabase);
    script.onerror = () => reject(new Error('Failed to load Supabase browser client'));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export async function getSupabaseBrowserClient() {
  if (cachedClient) return cachedClient;
  const cfg = await getSupabasePublicConfig();
  if (!cfg?.supabaseUrl || !cfg?.supabaseAnonKey) {
    throw new Error('Supabase public configuration is not available');
  }
  const sdk = await loadSupabaseUmd();
  cachedClient = sdk.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}
