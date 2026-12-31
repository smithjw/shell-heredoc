#!/bin/bash
# Sets up osquery with a couple of queries.
CONFIG_DIR="/var/osquery"
mkdir -p "$CONFIG_DIR"

cat <<'JSON' > "$CONFIG_DIR/osquery.conf"
{
  "options": { "host_identifier": "uuid", "schedule_splay_percent": 10 },
  "schedule": {
    "admins": {
      "query": "SELECT username, uid FROM users WHERE gid = 80 AND shell NOT LIKE '%false';",
      "interval": 3600
    },
    "old_apps": {
      "query": "SELECT name, bundle_short_version AS version FROM apps ORDER BY last_opened_time LIMIT 20;",
      "interval": 86400
    }
  },
  "decorators": {
    "load": ["SELECT uuid AS host_uuid FROM system_info;"]
  }
}
JSON

echo "Config written to $CONFIG_DIR"
