-- dovecrate gets its own database: its `mailboxes` table holds mail folders,
-- while mailox's `mailboxes` holds user accounts. Sharing one database makes
-- mailox migration 1 fail with: column "domain" does not exist.
CREATE DATABASE dovecrate;

-- davbay gets its own database too (persistent CalDAV/CardDAV backend).
CREATE DATABASE davbay;
