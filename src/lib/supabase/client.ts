import { createClient } from "@supabase/supabase-js";
import { projectId, publicAnonKey } from "../../../utils/supabase/info";

const url = import.meta.env.VITE_SUPABASE_URL || `https://${projectId}.supabase.co`;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || publicAnonKey;

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: "jicops-auth",
  },
  realtime: { params: { eventsPerSecond: 8 } },
});

export const supabaseFunctionsUrl = `${url}/functions/v1/make-server-27611b83`;
