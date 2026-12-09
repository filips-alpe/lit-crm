-- LIT-24: a user's phone number. lit_user has table-level grants and an admin-only insert
-- policy (grants_rls), so no column grant is needed. The login picker and gateway identity
-- functions (lit_login_users, lit_resolve_user) list their columns explicitly and do not
-- return it; db tests prove that.
ALTER TABLE "lit_user" ADD COLUMN "phone" TEXT;
