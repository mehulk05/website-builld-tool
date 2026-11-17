-- Novamira connections: how the build tool reaches a client site's Novamira MCP
-- server to read what WordPress holds after an edit (lib/novamira/).
--
-- site_key is the site's host (without www) plus its path, like clientKey().
-- secret holds the WordPress Application Password, encrypted with
-- NOVAMIRA_SECRET_KEY (AES-256-GCM, "v1:" + base64 of iv|tag|ciphertext); the
-- database never sees it in the clear.
-- status: connected | auth_failed | unreachable | error.
CREATE TABLE IF NOT EXISTS novamira_connections (
  site_key          text        PRIMARY KEY,
  site_url          text        NOT NULL,
  mcp_url           text        NOT NULL,
  username          text        NOT NULL,
  secret            text        NOT NULL,
  abilities_version text,
  status            text        NOT NULL DEFAULT 'connected',
  last_error        text,
  checked_at        timestamptz,
  connected_by      text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
