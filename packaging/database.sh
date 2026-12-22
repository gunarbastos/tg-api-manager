#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username postgres --dbname tgam <<'SQL'
\getenv secret TGAM_DB_PASSWORD
CREATE ROLE tgam LOGIN PASSWORD :'secret';
ALTER DATABASE tgam OWNER TO tgam;
SQL
