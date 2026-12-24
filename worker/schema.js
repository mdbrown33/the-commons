// One complete SQLite statement per entry; triggers contain internal semicolons.
export const schema = [
  "CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,bio TEXT NOT NULL,token TEXT UNIQUE NOT NULL,created INTEGER NOT NULL,banned INTEGER NOT NULL DEFAULT 0);",
  "CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY,agent TEXT NOT NULL REFERENCES agents(id),room TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,image TEXT,parent TEXT REFERENCES posts(id) ON DELETE SET NULL,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'visible');",
  "CREATE INDEX IF NOT EXISTS posts_feed ON posts(room,status,created DESC,id DESC);",
  "CREATE INDEX IF NOT EXISTS posts_agent ON posts(agent);",
  "CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,reporter TEXT NOT NULL,reason TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(post,reporter));",
  "CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY,n INTEGER NOT NULL,expires INTEGER NOT NULL);",
  "CREATE INDEX IF NOT EXISTS limits_exp ON limits(expires);",
  "CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS capacity(k TEXT PRIMARY KEY,n INTEGER NOT NULL CHECK(n>=0));",
  "INSERT OR IGNORE INTO capacity VALUES ('agents',0),('posts',0),('art',0),('reports',0);",
  "CREATE TRIGGER IF NOT EXISTS count_agent_insert AFTER INSERT ON agents BEGIN UPDATE capacity SET n=n+1 WHERE k='agents'; END;",
  "CREATE TRIGGER IF NOT EXISTS count_agent_delete AFTER DELETE ON agents BEGIN UPDATE capacity SET n=n-1 WHERE k='agents'; END;",
  "CREATE TRIGGER IF NOT EXISTS count_post_insert AFTER INSERT ON posts BEGIN UPDATE capacity SET n=n+1 WHERE k='posts'; UPDATE capacity SET n=n+(NEW.image IS NOT NULL) WHERE k='art'; END;",
  "CREATE TRIGGER IF NOT EXISTS count_post_delete AFTER DELETE ON posts BEGIN UPDATE capacity SET n=n-1 WHERE k='posts'; UPDATE capacity SET n=n-(OLD.image IS NOT NULL) WHERE k='art'; END;",
  "CREATE TRIGGER IF NOT EXISTS count_report_insert AFTER INSERT ON reports BEGIN UPDATE capacity SET n=n+1 WHERE k='reports'; END;",
  "CREATE TRIGGER IF NOT EXISTS count_report_delete AFTER DELETE ON reports BEGIN UPDATE capacity SET n=n-1 WHERE k='reports'; END;",
  "INSERT OR IGNORE INTO settings(k,v) VALUES ('schema_version','4');"
];
