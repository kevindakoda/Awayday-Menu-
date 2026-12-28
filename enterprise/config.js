/* Supabase connection for the Enterprise Contracts page. Same project as the
   main app; the publishable key is safe in client code (RLS + Auth enforce
   access, and writes are gated to Procurement Admins). */
window.ENT_CONFIG = {
  SUPABASE_URL: "https://thtbncnlgrsryujdsriz.supabase.co",
  SUPABASE_KEY: "sb_publishable_KAW8yxolmPOVigYQjQPG1Q_uM1j0s8q",
};
