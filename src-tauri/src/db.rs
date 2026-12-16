use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

use sqlx::{
    mysql::{MySqlPoolOptions, MySqlRow},
    postgres::{PgPoolOptions, PgRow},
    sqlite::{SqliteConnectOptions, SqlitePoolOptions, SqliteRow},
    types::{
        chrono::{DateTime, Local, NaiveDate, NaiveDateTime, NaiveTime, Utc},
        BigDecimal, Json, Uuid,
    },
    Column, Executor, MySql, Pool, Postgres, Row, Sqlite, TypeInfo, ValueRef,
};
use url::Url;

use crate::ssh::SshTunnel;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DbKind {
    Postgres,
    Mysql,
    Sqlite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SshAuth {
    #[default]
    Password,
    Key,
}

fn default_ssh_port() -> u16 {
    22
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub kind: DbKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub database: String,
    #[serde(default)]
    pub ssl: bool,
    #[serde(default)]
    pub ssl_mode: String, // "disable" | "require" | "verify-ca" | "verify-full"
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub save_password: bool,
    #[serde(default)]
    pub ssh_enabled: bool,
    #[serde(default)]
    pub ssh_host: String,
    #[serde(default = "default_ssh_port")]
    pub ssh_port: u16,
    #[serde(default)]
    pub ssh_username: String,
    #[serde(default)]
    pub ssh_auth: SshAuth,
    #[serde(default)]
    pub ssh_key_path: String,
    #[serde(default = "default_true")]
    pub ssh_verify_host: bool,
    #[serde(default)]
    pub file_path: String,
    #[serde(default, alias = "tursoUrl")]
    pub remote_url: String,
    #[serde(default)]
    pub sqlite_remote: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub kind: DbKind,
    pub database: String,
    pub server_version: String,
    pub ssl_enabled: bool,
    pub read_only: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    pub type_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<Value>>,
    pub rows_affected: Option<u64>,
    pub total_rows: Option<u64>,
    pub duration_ms: u64,
    pub statement: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SortColumn {
    pub column: String,
    pub desc: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterCondition {
    pub column: String,
    pub op: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    pub name: String,
    pub type_name: String,
    pub nullable: bool,
    pub default_value: Option<String>,
    pub primary_key: bool,
    pub auto_increment: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKeyRef {
    pub column: String,
    pub foreign_schema: String,
    pub foreign_table: String,
    pub foreign_column: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableIndex {
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
    pub primary: bool,
    pub index_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableConstraint {
    pub name: String,
    pub constraint_type: String, // PRIMARY KEY, UNIQUE, FOREIGN KEY, CHECK
    pub columns: Vec<String>,
    pub check_clause: Option<String>,
    pub foreign_schema: Option<String>,
    pub foreign_table: Option<String>,
    pub foreign_columns: Option<Vec<String>>,
    pub on_delete: Option<String>,
    pub on_update: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateIndexInput {
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
    pub index_type: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateConstraintInput {
    pub name: String,
    pub constraint_type: String, // UNIQUE, FOREIGN KEY, CHECK
    pub columns: Vec<String>,
    pub check_clause: Option<String>,
    pub foreign_schema: Option<String>,
    pub foreign_table: Option<String>,
    pub foreign_columns: Option<Vec<String>>,
    pub on_delete: Option<String>,
    pub on_update: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellInput {
    pub column: String,
    pub value: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewColumn {
    pub name: String,
    #[serde(default)]
    pub data_type: String,
    #[serde(default = "default_true")]
    pub nullable: bool,
    #[serde(default)]
    pub primary_key: bool,
    #[serde(default)]
    pub default_value: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditColumn {
    pub name: String,
    #[serde(default)]
    pub new_name: String,
    #[serde(default)]
    pub data_type: String,
    #[serde(default = "default_true")]
    pub nullable: bool,
    #[serde(default)]
    pub default_value: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub schema: String,
    pub name: String,
    pub kind: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineInfo {
    pub schema: String,
    pub name: String,
    pub routine_type: String, // FUNCTION or PROCEDURE
    pub data_type: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerInfo {
    pub schema: String,
    pub name: String,
    pub table_name: String,
    pub event: String,
    pub timing: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaIndexInfo {
    pub schema: String,
    pub table_name: String,
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
    pub primary: bool,
    pub index_type: String,
}

pub enum DbPool {
    Postgres(Pool<Postgres>),
    Mysql(Pool<MySql>),
    Sqlite(Pool<Sqlite>),
    SqliteRemote(RemoteClient),
}

pub struct RemoteClient {
    url: String,
    token: String,
}

impl RemoteClient {
    fn new(url: String, token: String) -> Self {
        Self { url, token }
    }
}

/// Columns, row values, and rows-affected count from a remote execution.
type RemoteRows = (Vec<ColumnInfo>, Vec<Vec<Value>>, u64);

async fn turso_pipeline(
    client: &RemoteClient,
    sql: &str,
    want_rows: bool,
) -> Result<RemoteRows, String> {
    #[derive(serde::Serialize)]
    struct PipelineReq<'a> {
        baton: Option<()>,
        requests: Vec<Req<'a>>,
    }
    #[derive(serde::Serialize)]
    struct Req<'a> {
        #[serde(rename = "type")]
        kind: &'a str,
        stmt: Stmt<'a>,
    }
    #[derive(serde::Serialize)]
    struct Stmt<'a> {
        sql: &'a str,
    }
    let body = PipelineReq {
        baton: None,
        requests: vec![Req {
            kind: "execute",
            stmt: Stmt { sql },
        }],
    };
    let endpoint = client.url.trim_end_matches('/').to_string() + "/v3/pipeline";
    let resp = reqwest::Client::new()
        .post(endpoint)
        .header("Authorization", format!("Bearer {}", client.token))
        .json(&body)
        .timeout(std::time::Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| turso_error(e.to_string()))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| turso_error(e.to_string()))?;
    if !status.is_success() {
        return Err(turso_error(format!("HTTP {status}: {text}")));
    }
    let v: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("Bad remote response: {e}"))?;
    parse_hrana_response(&v, want_rows)
}

fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits = 0u8;
    for byte in bytes {
        if byte == b'=' {
            break;
        }
        let Some(v) = val(byte) else {
            return Err("Invalid base64 blob from remote database.".to_string());
        };
        buf = (buf << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Ok(out)
}

fn hrana_value(v: &serde_json::Value) -> Result<Value, String> {
    let tag = v
        .get("type")
        .and_then(|t| t.as_str())
        .ok_or_else(|| format!("Remote value is missing its type: {v}"))?;
    let raw = || v.get("value").cloned().unwrap_or(serde_json::Value::Null);
    match tag {
        "null" => Ok(Value::Null),
        "integer" => {
            let text = match raw() {
                serde_json::Value::String(s) => s,
                other => other.to_string(),
            };
            let n: i64 = text
                .trim()
                .parse()
                .map_err(|_| format!("Remote integer is not a number: {text}"))?;
            Ok(json!(n))
        }
        "float" => {
            let f = match raw() {
                serde_json::Value::Number(n) => n.as_f64().unwrap_or(0.0),
                serde_json::Value::String(s) => s.trim().parse().unwrap_or(0.0),
                _ => 0.0,
            };
            Ok(json!(f))
        }
        "text" => match raw() {
            serde_json::Value::String(s) => Ok(json!(s)),
            other => Ok(json!(other.to_string())),
        },
        "blob" => {
            let b64 = v
                .get("base64")
                .and_then(|b| b.as_str())
                .ok_or_else(|| "Remote blob is missing base64 data.".to_string())?;
            Ok(json!(bytes_to_display(&base64_decode(b64)?)))
        }
        other => Err(format!("Unsupported remote value type: {other}")),
    }
}

fn parse_hrana_response(v: &serde_json::Value, want_rows: bool) -> Result<RemoteRows, String> {
    let results = v
        .get("results")
        .and_then(|r| r.as_array())
        .ok_or_else(|| "Bad remote response: missing results".to_string())?;
    let mut columns = Vec::new();
    let mut rows: Vec<Vec<Value>> = Vec::new();
    let mut affected: u64 = 0;
    for res in results {
        let rtype = res.get("type").and_then(|t| t.as_str()).unwrap_or("");
        if rtype == "error" {
            let msg = res
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .unwrap_or("Turso error");
            return Err(turso_error(msg.to_string()));
        }
        if rtype != "ok" {
            continue;
        }
        let Some(response) = res.get("response") else {
            continue;
        };
        let rkind = response.get("type").and_then(|t| t.as_str()).unwrap_or("");
        if rkind != "execute" {
            continue;
        }
        let Some(result) = response.get("result") else {
            continue;
        };
        if let Some(cols) = result.get("cols").and_then(|c| c.as_array()) {
            columns = cols
                .iter()
                .map(|c| ColumnInfo {
                    name: c
                        .get("name")
                        .and_then(|n| n.as_str())
                        .unwrap_or("")
                        .to_string(),
                    type_name: c
                        .get("decltype")
                        .and_then(|d| d.as_str())
                        .unwrap_or("")
                        .to_string(),
                })
                .collect();
        }
        if let Some(rws) = result.get("rows").and_then(|r| r.as_array()) {
            for r in rws {
                if let Some(vals) = r.as_array() {
                    let decoded = vals
                        .iter()
                        .map(hrana_value)
                        .collect::<Result<Vec<_>, String>>()?;
                    rows.push(decoded);
                }
            }
        }
        if let Some(n) = result.get("affected_row_count") {
            affected = n
                .as_u64()
                .or_else(|| n.as_str().and_then(|s| s.parse().ok()))
                .unwrap_or(0);
        }
    }
    if want_rows && columns.is_empty() && !rows.is_empty() {
        columns = rows[0]
            .iter()
            .enumerate()
            .map(|(i, _)| ColumnInfo {
                name: format!("col{i}"),
                type_name: String::new(),
            })
            .collect();
    }
    Ok((columns, rows, affected))
}

fn normalize_remote_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    let with_scheme = if trimmed.starts_with("libsql://") || trimmed.starts_with("turso://") {
        format!(
            "https://{}",
            trimmed.split_once("://").map(|x| x.1).unwrap_or("")
        )
    } else {
        trimmed.to_string()
    };
    let parsed =
        Url::parse(&with_scheme).map_err(|_| "Remote database URL is invalid.".to_string())?;
    let Some(host) = parsed.host_str().filter(|h| !h.is_empty()) else {
        return Err("Remote database URL must include a host.".to_string());
    };
    let port = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
    Ok(format!("https://{host}{port}"))
}

fn turso_error(message: String) -> String {
    let lower = message.to_ascii_lowercase();
    if lower.contains("unauthorized") || lower.contains("401") || lower.contains("forbidden") {
        return "Auth token invalid or expired. Reconnect with a fresh token.".to_string();
    }
    sanitize_db_error(&message)
}

async fn turso_select(
    client: &RemoteClient,
    sql: &str,
) -> Result<(Vec<ColumnInfo>, Vec<Vec<Value>>), String> {
    let (cols, rows, _) = turso_pipeline(client, sql, true).await?;
    Ok((cols, rows))
}

async fn turso_select_bind(
    client: &RemoteClient,
    sql: &str,
    binds: &[String],
) -> Result<(Vec<ColumnInfo>, Vec<Vec<Value>>), String> {
    let mut final_sql = sql.to_string();
    for (i, b) in binds.iter().enumerate() {
        final_sql = final_sql.replacen(&format!("?{}", i + 1), &sql_literal(b, DbKind::Sqlite), 1);
    }
    turso_select(client, &final_sql).await
}

async fn turso_execute_affected(client: &RemoteClient, sql: &str) -> Result<u64, String> {
    let (_, _, affected) = turso_pipeline(client, sql, false).await?;
    Ok(affected)
}

fn rows_to_maps(cols: &[ColumnInfo], rows: Vec<Vec<Value>>) -> Vec<HashMap<String, Value>> {
    rows.into_iter()
        .map(|r| {
            cols.iter()
                .zip(r)
                .map(|(c, v)| (c.name.clone(), v))
                .collect()
        })
        .collect()
}

async fn turso_select_maps(
    client: &RemoteClient,
    sql: &str,
) -> Result<Vec<HashMap<String, Value>>, String> {
    let (cols, rows) = turso_select(client, sql).await?;
    Ok(rows_to_maps(&cols, rows))
}

async fn turso_select_bind_maps(
    client: &RemoteClient,
    sql: &str,
    binds: &[String],
) -> Result<Vec<HashMap<String, Value>>, String> {
    let (cols, rows) = turso_select_bind(client, sql, binds).await?;
    Ok(rows_to_maps(&cols, rows))
}

fn trow_string(row: &HashMap<String, Value>, key: &str) -> Result<String, String> {
    match row.get(key) {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(Value::Number(n)) => Ok(n.to_string()),
        Some(Value::Bool(b)) => Ok(b.to_string()),
        Some(Value::Null) | None => Err(format!("Missing column {key}")),
        Some(other) => Ok(other.to_string()),
    }
}

fn trow_opt_string(row: &HashMap<String, Value>, key: &str) -> Option<String> {
    match row.get(key) {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        Some(Value::Bool(b)) => Some(b.to_string()),
        Some(Value::Null) | None => None,
        Some(other) => Some(other.to_string()),
    }
}

fn trow_i64(row: &HashMap<String, Value>, key: &str) -> i64 {
    match row.get(key) {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0),
        Some(Value::String(s)) => s.parse().unwrap_or(0),
        Some(Value::Bool(b)) => i64::from(*b),
        _ => 0,
    }
}

impl DbPool {
    pub async fn close(&self) {
        match self {
            DbPool::Postgres(pool) => pool.close().await,
            DbPool::Mysql(pool) => pool.close().await,
            DbPool::Sqlite(pool) => pool.close().await,
            DbPool::SqliteRemote(_) => {}
        }
    }
}

pub struct Session {
    pub profile_id: String,
    pub kind: DbKind,
    pub database: String,
    pub server_version: String,
    pub pool: DbPool,
    pub target: Profile,
    password: String,
    _tunnel: Option<Arc<SshTunnel>>,
}

fn connection_url(profile: &Profile, password: &str) -> Result<String, String> {
    let scheme = match profile.kind {
        DbKind::Postgres => "postgres",
        DbKind::Mysql => "mysql",
        DbKind::Sqlite => return Err("SQLite/Turso connections do not use a URL.".to_string()),
    };

    let host = if profile.host.contains(':') && !profile.host.starts_with('[') {
        format!("[{}]", profile.host)
    } else {
        profile.host.clone()
    };
    let host = if host.is_empty() {
        "localhost".to_string()
    } else {
        host
    };

    let mut url =
        Url::parse(&format!("{}://{}", scheme, host)).map_err(|e| format!("Invalid host: {e}"))?;

    if profile.port > 0 {
        url.set_port(Some(profile.port))
            .map_err(|_| "Invalid port".to_string())?;
    }
    if !profile.username.is_empty() {
        url.set_username(&profile.username)
            .map_err(|_| "Invalid username".to_string())?;
    }
    if !password.is_empty() {
        url.set_password(Some(password))
            .map_err(|_| "Invalid password".to_string())?;
    }
    if !profile.database.is_empty() {
        url.path_segments_mut()
            .map_err(|_| "Invalid database name".to_string())?
            .clear()
            .push(&profile.database);
    }

    match profile.kind {
        DbKind::Sqlite => {}
        DbKind::Postgres => {
            let mode = if !profile.ssl_mode.is_empty() {
                profile.ssl_mode.as_str()
            } else if profile.ssl {
                "require"
            } else {
                "disable"
            };
            url.query_pairs_mut().append_pair("sslmode", mode);
        }
        DbKind::Mysql => {
            let mode = if !profile.ssl_mode.is_empty() {
                match profile.ssl_mode.as_str() {
                    "disable" => "disabled",
                    "require" => "required",
                    "verify-ca" => "verify_ca",
                    "verify-full" => "verify_identity",
                    other => other,
                }
            } else if profile.ssl {
                "required"
            } else {
                "disabled"
            };
            url.query_pairs_mut().append_pair("ssl-mode", mode);
        }
    }

    Ok(url.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedDsn {
    pub kind: DbKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub database: String,
    pub ssl_mode: String,
    pub has_password: bool,
    pub sqlite_remote: bool,
}

pub fn parse_dsn(dsn: &str) -> Result<(ParsedDsn, String), String> {
    let dsn = dsn.trim();
    if dsn.is_empty() {
        return Err("Connection URL is required.".to_string());
    }
    let url = Url::parse(dsn).map_err(|_| {
        "Invalid connection URL. Use postgres://, mysql://, sqlite://, or libsql://.".to_string()
    })?;
    let scheme = url.scheme().to_ascii_lowercase();
    if scheme == "libsql" || scheme == "turso" {
        let host = url.host_str().unwrap_or("");
        if host.is_empty() {
            return Err("Remote SQLite URL must include a host.".to_string());
        }
        let mut token = String::new();
        for (k, v) in url.query_pairs() {
            let key = k.to_ascii_lowercase();
            if ["authtoken", "auth_token", "token", "access_token"].contains(&key.as_str()) {
                token = v.to_string();
            }
        }
        let port_part = url.port().map(|p| format!(":{p}")).unwrap_or_default();
        return Ok((
            ParsedDsn {
                kind: DbKind::Sqlite,
                host: format!("libsql://{host}{port_part}"),
                port: 0,
                username: String::new(),
                database: String::new(),
                ssl_mode: String::new(),
                has_password: !token.is_empty(),
                sqlite_remote: true,
            },
            token,
        ));
    }
    if scheme == "https" || scheme == "http" {
        let mut token = String::new();
        for (k, v) in url.query_pairs() {
            let key = k.to_ascii_lowercase();
            if ["authtoken", "auth_token", "token", "access_token"].contains(&key.as_str()) {
                token = v.to_string();
            }
        }
        if token.is_empty() {
            return Err(
                "HTTPS URLs are only accepted for remote SQLite when they include an auth token."
                    .to_string(),
            );
        }
        let host = url.host_str().unwrap_or("");
        if host.is_empty() {
            return Err("Remote database URL must include a host.".to_string());
        }
        let port_part = url.port().map(|p| format!(":{p}")).unwrap_or_default();
        return Ok((
            ParsedDsn {
                kind: DbKind::Sqlite,
                host: format!("https://{host}{port_part}"),
                port: 0,
                username: String::new(),
                database: String::new(),
                ssl_mode: String::new(),
                has_password: true,
                sqlite_remote: true,
            },
            token,
        ));
    }
    if scheme == "sqlite" || scheme == "file" {
        let path = format!(
            "{}{}",
            url.host_str().map(|h| format!("/{h}")).unwrap_or_default(),
            url.path()
        );
        if path.trim().is_empty() || path == "/" {
            return Err("SQLite URL must include a file path.".to_string());
        }
        return Ok((
            ParsedDsn {
                kind: DbKind::Sqlite,
                host: path,
                port: 0,
                username: String::new(),
                database: String::new(),
                ssl_mode: String::new(),
                has_password: false,
                sqlite_remote: false,
            },
            String::new(),
        ));
    }
    let kind = match scheme.as_str() {
        "postgres" | "postgresql" => DbKind::Postgres,
        "mysql" | "mariadb" => DbKind::Mysql,
        other => {
            return Err(format!(
                "Unsupported scheme '{other}'. Use postgres://, mysql://, sqlite://, or libsql://."
            ))
        }
    };
    let host = url.host_str().unwrap_or("").to_string();
    if host.is_empty() {
        return Err("Connection URL must include a host.".to_string());
    }
    let default_port = match kind {
        DbKind::Postgres => 5432,
        DbKind::Mysql => 3306,
        _ => 0,
    };
    let mut ssl_mode = String::new();
    for (k, v) in url.query_pairs() {
        let key = k.to_ascii_lowercase();
        if key == "sslmode" || key == "ssl-mode" {
            ssl_mode = v.to_string();
        }
    }
    let database = url
        .path_segments()
        .map(|parts| {
            parts
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
        .pop()
        .unwrap_or_default();
    let password = url.password().unwrap_or("").to_string();
    Ok((
        ParsedDsn {
            kind,
            host,
            port: url.port().unwrap_or(default_port),
            username: url.username().to_string(),
            database,
            ssl_mode,
            has_password: !password.is_empty(),
            sqlite_remote: false,
        },
        password,
    ))
}

pub async fn connect(
    profile: &Profile,
    password: &str,
    ssh_secret: &str,
) -> Result<Session, String> {
    let tunnel = if profile.ssh_enabled && profile.kind != DbKind::Sqlite {
        Some(Arc::new(SshTunnel::start(profile, ssh_secret)?))
    } else {
        None
    };

    let (host, port) = match &tunnel {
        Some(tunnel) => ("127.0.0.1".to_string(), tunnel.local_port),
        None => (profile.host.clone(), profile.port),
    };

    let mut target = profile.clone();
    target.host = host;
    target.port = port;

    let url = match profile.kind {
        DbKind::Postgres | DbKind::Mysql => connection_url(&target, password)?,
        DbKind::Sqlite => String::new(),
    };

    let (pool, version, database): (DbPool, String, String) = match profile.kind {
        DbKind::Postgres => {
            let pool = PgPoolOptions::new()
                .max_connections(5)
                .acquire_timeout(Duration::from_secs(12))
                .connect(&url)
                .await
                .map_err(|e| friendly_error("PostgreSQL", e.to_string()))?;
            let version = sqlx::query_scalar::<_, String>("SELECT version()")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|_| "PostgreSQL".to_string());
            let database = sqlx::query_scalar::<_, String>("SELECT current_database()")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|_| profile.database.clone());
            (DbPool::Postgres(pool), version, database)
        }
        DbKind::Mysql => {
            let pool = MySqlPoolOptions::new()
                .max_connections(5)
                .acquire_timeout(Duration::from_secs(12))
                .connect(&url)
                .await
                .map_err(|e| friendly_error("MySQL/MariaDB", e.to_string()))?;
            let version = sqlx::query_scalar::<_, String>("SELECT VERSION()")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|_| "MySQL/MariaDB".to_string());
            (DbPool::Mysql(pool), version, profile.database.clone())
        }
        DbKind::Sqlite => {
            if profile.sqlite_remote {
                let url = profile.remote_url.trim();
                if url.is_empty() {
                    return Err("Remote database URL is required.".to_string());
                }
                if !url.starts_with("libsql://") && !url.starts_with("https://") {
                    return Err(
                        "Remote SQLite URL must start with libsql:// or https://.".to_string()
                    );
                }
                if password.is_empty() {
                    return Err("Auth token is required.".to_string());
                }
                let endpoint = normalize_remote_url(url)?;
                let label = endpoint.clone();
                let client = RemoteClient::new(endpoint, password.to_string());
                let (_, rows) = turso_select(&client, "SELECT sqlite_version() AS v").await?;
                let version = rows
                    .first()
                    .and_then(|r| r.first())
                    .map(|v| match v {
                        Value::String(s) => s.clone(),
                        other => other.to_string().trim_matches('"').to_string(),
                    })
                    .unwrap_or_else(|| "libSQL".to_string());
                (
                    DbPool::SqliteRemote(client),
                    format!("Remote SQLite {version}"),
                    label,
                )
            } else {
                let path = profile.file_path.trim();
                if path.is_empty() {
                    return Err("SQLite database file path is required.".to_string());
                }
                if path != ":memory:" {
                    let lower = path.to_ascii_lowercase();
                    let ok_ext = [".db", ".sqlite", ".sqlite3", ".db3"]
                        .iter()
                        .any(|ext| lower.ends_with(ext));
                    if !ok_ext {
                        return Err(
                            "SQLite file must end with .db, .sqlite, .sqlite3, or .db3 (or use :memory:)."
                                .to_string(),
                        );
                    }
                    if !std::path::Path::new(path).exists() {
                        return Err(format!(
                            "SQLite database file was not found: {path}. Check the path."
                        ));
                    }
                }
                let mut opts = SqliteConnectOptions::new()
                    .filename(path)
                    .create_if_missing(false)
                    .busy_timeout(Duration::from_secs(5))
                    .read_only(profile.read_only);
                if !profile.read_only && path != ":memory:" {
                    opts = opts.pragma("journal_mode", "WAL");
                }
                let pool = SqlitePoolOptions::new()
                    .max_connections(1)
                    .acquire_timeout(Duration::from_secs(12))
                    .connect_with(opts)
                    .await
                    .map_err(|e| friendly_error("SQLite", e.to_string()))?;
                let version: String = sqlx::query_scalar("SELECT sqlite_version()")
                    .fetch_one(&pool)
                    .await
                    .unwrap_or_else(|_| "SQLite".to_string());
                (
                    DbPool::Sqlite(pool),
                    format!("SQLite {version}"),
                    path.to_string(),
                )
            }
        }
    };

    Ok(Session {
        profile_id: profile.id.clone(),
        kind: profile.kind,
        database,
        server_version: version,
        pool,
        target,
        password: password.to_string(),
        _tunnel: tunnel,
    })
}

pub async fn connect_database(session: &Session, database: &str) -> Result<Session, String> {
    let database = database.trim();
    if database.is_empty() {
        return Err("Database name is required.".to_string());
    }
    if session.kind != DbKind::Postgres {
        return Err("Switching databases is only supported for PostgreSQL.".to_string());
    }
    if database == session.database {
        return Err("This database is already open.".to_string());
    }

    let mut target = session.target.clone();
    target.database = database.to_string();
    let url = connection_url(&target, &session.password)?;
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(12))
        .connect(&url)
        .await
        .map_err(|e| {
            format!(
                "Could not open database \"{database}\": {}",
                sanitize_db_error(&e.to_string())
            )
        })?;
    let current = sqlx::query_scalar::<_, String>("SELECT current_database()")
        .fetch_one(&pool)
        .await
        .unwrap_or_else(|_| database.to_string());

    Ok(Session {
        profile_id: session.profile_id.clone(),
        kind: session.kind,
        database: current,
        server_version: session.server_version.clone(),
        pool: DbPool::Postgres(pool),
        target,
        password: session.password.clone(),
        _tunnel: session._tunnel.clone(),
    })
}

fn sanitize_db_error(message: &str) -> String {
    let mut out = message.to_string();
    let mut search_from = 0;
    while let Some(scheme) = out[search_from..].find("://") {
        let abs = search_from + scheme + 3;
        if let Some(at) = out[abs..].find('@') {
            out.replace_range(abs..abs + at, "***");
            search_from = abs + 4;
        } else {
            search_from = abs;
        }
    }
    out.lines().next().unwrap_or("").trim().to_string()
}

fn friendly_error(label: &str, message: String) -> String {
    let message = sanitize_db_error(&message);
    if message.contains("password authentication failed")
        || message.contains("Access denied")
        || message.contains("authentication failed")
    {
        format!("{label}: authentication failed. Check your username and password.")
    } else if message.contains("Connection refused")
        || message.contains("connection refused")
        || message.contains("tcp connect error")
    {
        format!("{label}: could not reach the server. Check the host and port.")
    } else {
        format!("{label}: {message}")
    }
}

pub async fn list_schemas(session: &Session) -> Result<Vec<String>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT schema_name::text AS schema_name
                 FROM information_schema.schemata
                 WHERE schema_name NOT IN ('pg_catalog', 'information_schema')
                   AND schema_name NOT LIKE 'pg_toast%'
                   AND schema_name NOT LIKE 'pg_temp%'
                 ORDER BY schema_name",
            )
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    row.try_get::<String, _>("schema_name")
                        .map_err(|e| e.to_string())
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(schema_name USING utf8mb4) AS schema_name
                 FROM information_schema.schemata
                 WHERE schema_name NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
                 ORDER BY schema_name",
            )
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| row.try_get::<String, _>(0).map_err(|e| e.to_string()))
                .collect()
        }
        DbPool::Sqlite(_) => Ok(vec!["main".to_string()]),
        DbPool::SqliteRemote(_) => Ok(vec!["main".to_string()]),
    }
}

pub async fn list_enum_types(session: &Session) -> Result<Vec<String>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT quote_ident(n.nspname) || '.' || quote_ident(t.typname) AS enum_name
                 FROM pg_type t
                 JOIN pg_enum e ON e.enumtypid = t.oid
                 JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
                   AND n.nspname NOT LIKE 'pg_toast%'
                 GROUP BY n.nspname, t.typname
                 ORDER BY enum_name",
            )
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    row.try_get::<String, _>("enum_name")
                        .map_err(|e| e.to_string())
                })
                .collect()
        }
        DbPool::Sqlite(_) => Ok(Vec::new()),
        DbPool::SqliteRemote(_) => Ok(Vec::new()),
        DbPool::Mysql(_) => Ok(Vec::new()),
    }
}

pub async fn search_tables(session: &Session, query: &str) -> Result<Vec<TableInfo>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let pattern = format!("%{}%", escape_like(query));
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT table_schema::text AS table_schema,
                        table_name::text AS table_name,
                        table_type::text AS table_type
                 FROM information_schema.tables
                 WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
                   AND table_schema NOT LIKE 'pg_toast%'
                   AND table_schema NOT LIKE 'pg_temp%'
                   AND table_name::text ILIKE $1
                 ORDER BY table_schema, table_name
                 LIMIT 100",
            )
            .bind(pattern)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: row
                            .try_get::<String, _>("table_schema")
                            .map_err(|e| e.to_string())?,
                        name: row
                            .try_get::<String, _>("table_name")
                            .map_err(|e| e.to_string())?,
                        kind: row
                            .try_get::<String, _>("table_type")
                            .map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(table_schema USING utf8mb4) AS table_schema,
                        CONVERT(table_name USING utf8mb4) AS table_name,
                        CONVERT(table_type USING utf8mb4) AS table_type
                 FROM information_schema.tables
                 WHERE CONVERT(table_schema USING utf8mb4) = DATABASE()
                   AND CONVERT(table_name USING utf8mb4) LIKE ?
                 ORDER BY table_name
                 LIMIT 100",
            )
            .bind(pattern)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: row.try_get::<String, _>(0).map_err(|e| e.to_string())?,
                        name: row.try_get::<String, _>(1).map_err(|e| e.to_string())?,
                        kind: row.try_get::<String, _>(2).map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query(
                "SELECT 'main' AS table_schema, name AS table_name, CASE WHEN type = 'view' THEN 'VIEW' ELSE 'BASE TABLE' END AS table_type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' AND name LIKE ?1 ESCAPE '\\' ORDER BY name LIMIT 100",
            )
            .bind(pattern)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: row
                            .try_get::<String, _>("table_schema")
                            .map_err(|e| e.to_string())?,
                        name: row
                            .try_get::<String, _>("table_name")
                            .map_err(|e| e.to_string())?,
                        kind: row
                            .try_get::<String, _>("table_type")
                            .map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_maps(client, &format!(
                "SELECT 'main' AS table_schema, name AS table_name, CASE WHEN type = 'view' THEN 'VIEW' ELSE 'BASE TABLE' END AS table_type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' AND name LIKE {} ESCAPE '\\' ORDER BY name LIMIT 100",
                sql_literal(&pattern, DbKind::Sqlite)
            )).await?;
            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: "main".to_string(),
                        name: trow_string(row, "table_name")?,
                        kind: trow_string(row, "table_type")?,
                    })
                })
                .collect()
        }
    }
}

pub async fn list_routines(session: &Session, schema: &str) -> Result<Vec<RoutineInfo>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT routine_name::text AS routine_name,
                        routine_type::text AS routine_type,
                        data_type::text AS data_type
                 FROM information_schema.routines
                 WHERE routine_schema::text = $1
                 ORDER BY routine_name",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    Ok(RoutineInfo {
                        schema: schema.to_string(),
                        name: row.try_get("routine_name").map_err(|e| e.to_string())?,
                        routine_type: row.try_get("routine_type").map_err(|e| e.to_string())?,
                        data_type: row.try_get("data_type").ok(),
                    })
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(routine_name USING utf8mb4) AS routine_name,
                        CONVERT(routine_type USING utf8mb4) AS routine_type,
                        CONVERT(dtd_identifier USING utf8mb4) AS data_type
                 FROM information_schema.routines
                 WHERE routine_schema = ?
                 ORDER BY routine_name",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    Ok(RoutineInfo {
                        schema: schema.to_string(),
                        name: row.try_get(0).map_err(|e| e.to_string())?,
                        routine_type: row.try_get(1).map_err(|e| e.to_string())?,
                        data_type: row.try_get(2).ok(),
                    })
                })
                .collect()
        }
        DbPool::Sqlite(_) => Ok(Vec::new()),
        DbPool::SqliteRemote(_) => Ok(Vec::new()),
    }
}

pub async fn list_triggers(session: &Session, schema: &str) -> Result<Vec<TriggerInfo>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT trigger_name::text AS trigger_name,
                        event_object_table::text AS table_name,
                        event_manipulation::text AS event,
                        action_timing::text AS timing
                 FROM information_schema.triggers
                 WHERE trigger_schema::text = $1
                 ORDER BY trigger_name",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    Ok(TriggerInfo {
                        schema: schema.to_string(),
                        name: row.try_get("trigger_name").map_err(|e| e.to_string())?,
                        table_name: row.try_get("table_name").map_err(|e| e.to_string())?,
                        event: row.try_get("event").map_err(|e| e.to_string())?,
                        timing: row.try_get("timing").map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(trigger_name USING utf8mb4) AS trigger_name,
                        CONVERT(event_object_table USING utf8mb4) AS table_name,
                        CONVERT(event_manipulation USING utf8mb4) AS event,
                        CONVERT(action_timing USING utf8mb4) AS timing
                 FROM information_schema.triggers
                 WHERE trigger_schema = ?
                 ORDER BY trigger_name",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    Ok(TriggerInfo {
                        schema: schema.to_string(),
                        name: row.try_get(0).map_err(|e| e.to_string())?,
                        table_name: row.try_get(1).map_err(|e| e.to_string())?,
                        event: row.try_get(2).map_err(|e| e.to_string())?,
                        timing: row.try_get(3).map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query("SELECT name AS trigger_name, tbl_name AS table_name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    Ok(TriggerInfo {
                        schema: schema.to_string(),
                        name: row.try_get("trigger_name").map_err(|e| e.to_string())?,
                        table_name: row.try_get("table_name").map_err(|e| e.to_string())?,
                        event: String::new(),
                        timing: String::new(),
                    })
                })
                .collect()
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_maps(client, "SELECT name AS trigger_name, tbl_name AS table_name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").await?;
            rows.iter()
                .map(|row| {
                    Ok(TriggerInfo {
                        schema: schema.to_string(),
                        name: trow_string(row, "trigger_name")?,
                        table_name: trow_string(row, "table_name")?,
                        event: String::new(),
                        timing: String::new(),
                    })
                })
                .collect()
        }
    }
}

pub async fn list_schema_indexes(
    session: &Session,
    schema: &str,
) -> Result<Vec<SchemaIndexInfo>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT t.relname::text AS table_name,
                        i.relname::text AS index_name,
                        a.attname::text AS column_name,
                        ix.indisunique AS is_unique,
                        ix.indisprimary AS is_primary,
                        am.amname::text AS index_type
                 FROM pg_class t
                 JOIN pg_namespace n ON n.oid = t.relnamespace
                 JOIN pg_index ix ON t.oid = ix.indrelid
                 JOIN pg_class i ON i.oid = ix.indexrelid
                 JOIN pg_am am ON am.oid = i.relam
                 JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
                 WHERE n.nspname = $1 AND t.relkind IN ('r', 'm')
                 ORDER BY t.relname, i.relname, a.attnum",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            let mut map: std::collections::BTreeMap<(String, String), SchemaIndexInfo> =
                std::collections::BTreeMap::new();
            for r in rows {
                let table_name: String = r.try_get("table_name").map_err(|e| e.to_string())?;
                let index_name: String = r.try_get("index_name").map_err(|e| e.to_string())?;
                let col_name: String = r.try_get("column_name").map_err(|e| e.to_string())?;
                let is_unique: bool = r.try_get("is_unique").unwrap_or(false);
                let is_primary: bool = r.try_get("is_primary").unwrap_or(false);
                let index_type: String = r
                    .try_get("index_type")
                    .unwrap_or_else(|_| "btree".to_string());

                let entry = map
                    .entry((table_name.clone(), index_name.clone()))
                    .or_insert_with(|| SchemaIndexInfo {
                        schema: schema.to_string(),
                        table_name,
                        name: index_name,
                        columns: Vec::new(),
                        unique: is_unique,
                        primary: is_primary,
                        index_type,
                    });
                if !entry.columns.contains(&col_name) {
                    entry.columns.push(col_name);
                }
            }
            Ok(map.into_values().collect())
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(table_name USING utf8mb4) AS table_name,
                        CONVERT(index_name USING utf8mb4) AS index_name,
                        CONVERT(column_name USING utf8mb4) AS column_name,
                        non_unique,
                        CONVERT(index_type USING utf8mb4) AS index_type
                 FROM information_schema.statistics
                 WHERE table_schema = ?
                 ORDER BY table_name, index_name, seq_in_index",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            let mut map: std::collections::BTreeMap<(String, String), SchemaIndexInfo> =
                std::collections::BTreeMap::new();
            for r in rows {
                let table_name: String = r.try_get(0).map_err(|e| e.to_string())?;
                let index_name: String = r.try_get(1).map_err(|e| e.to_string())?;
                let col_name: String = r.try_get(2).map_err(|e| e.to_string())?;
                let non_unique: i64 = r.try_get(3).unwrap_or(1);
                let index_type: String = r.try_get(4).unwrap_or_else(|_| "BTREE".to_string());

                let is_primary = index_name.to_uppercase() == "PRIMARY";
                let is_unique = non_unique == 0;

                let entry = map
                    .entry((table_name.clone(), index_name.clone()))
                    .or_insert_with(|| SchemaIndexInfo {
                        schema: schema.to_string(),
                        table_name,
                        name: index_name,
                        columns: Vec::new(),
                        unique: is_unique,
                        primary: is_primary,
                        index_type,
                    });
                if !entry.columns.contains(&col_name) {
                    entry.columns.push(col_name);
                }
            }
            Ok(map.into_values().collect())
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query("SELECT m.tbl_name AS table_name, m.name AS index_name, m.sql AS index_sql, ii.name AS column_name FROM sqlite_master m LEFT JOIN pragma_index_info(m.name) ii ON m.type = 'index' WHERE m.type = 'index' AND m.tbl_name NOT LIKE 'sqlite_%' ORDER BY m.tbl_name, m.name")
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;
            let mut map: std::collections::BTreeMap<(String, String), SchemaIndexInfo> =
                std::collections::BTreeMap::new();
            for r in rows {
                let table_name: String = r.try_get("table_name").map_err(|e| e.to_string())?;
                let index_name: String = r.try_get("index_name").map_err(|e| e.to_string())?;
                let col_name: Option<String> = r.try_get("column_name").ok();
                let sql: Option<String> = r.try_get("index_sql").ok();
                let unique = sql
                    .as_deref()
                    .map(|t| t.to_ascii_uppercase().contains("UNIQUE"))
                    .unwrap_or(false);
                let entry = map
                    .entry((table_name.clone(), index_name.clone()))
                    .or_insert_with(|| SchemaIndexInfo {
                        schema: schema.to_string(),
                        table_name,
                        name: index_name,
                        columns: Vec::new(),
                        unique,
                        primary: false,
                        index_type: "BTREE".to_string(),
                    });
                if let Some(c) = col_name {
                    if !c.is_empty() && !entry.columns.contains(&c) {
                        entry.columns.push(c);
                    }
                }
            }
            Ok(map.into_values().collect())
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_maps(
                client,
                "SELECT m.tbl_name AS table_name, il.name AS index_name, il.\"unique\" AS is_unique, ii.name AS column_name FROM sqlite_master m JOIN pragma_index_list(m.name) il JOIN pragma_index_info(il.name) ii WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' ORDER BY m.tbl_name, il.name, ii.seqno",
            )
            .await?;
            let mut map: std::collections::BTreeMap<(String, String), SchemaIndexInfo> =
                std::collections::BTreeMap::new();
            for r in rows {
                let table_name = trow_string(&r, "table_name")?;
                let index_name = trow_string(&r, "index_name")?;
                let unique = trow_i64(&r, "is_unique") != 0;
                let entry = map
                    .entry((table_name.clone(), index_name.clone()))
                    .or_insert_with(|| SchemaIndexInfo {
                        schema: schema.to_string(),
                        table_name,
                        name: index_name,
                        columns: Vec::new(),
                        unique,
                        primary: false,
                        index_type: "BTREE".to_string(),
                    });
                if let Some(c) = trow_opt_string(&r, "column_name") {
                    if !c.is_empty() && !entry.columns.contains(&c) {
                        entry.columns.push(c);
                    }
                }
            }
            Ok(map.into_values().collect())
        }
    }
}

pub async fn list_tables(session: &Session, schema: &str) -> Result<Vec<TableInfo>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT table_name::text AS table_name, table_type::text AS table_type
                 FROM information_schema.tables
                 WHERE table_schema::text = $1
                 ORDER BY table_name",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: schema.to_string(),
                        name: row.try_get("table_name").map_err(|e| e.to_string())?,
                        kind: row.try_get("table_type").map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(table_name USING utf8mb4) AS table_name,
                        CONVERT(table_type USING utf8mb4) AS table_type
                 FROM information_schema.tables
                 WHERE table_schema = ?
                 ORDER BY table_name",
            )
            .bind(schema)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: schema.to_string(),
                        name: row.try_get(0).map_err(|e| e.to_string())?,
                        kind: row.try_get(1).map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query("SELECT name AS table_name, CASE WHEN type = 'view' THEN 'VIEW' ELSE 'BASE TABLE' END AS table_type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: schema.to_string(),
                        name: row.try_get("table_name").map_err(|e| e.to_string())?,
                        kind: row.try_get("table_type").map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_maps(client, "SELECT name AS table_name, CASE WHEN type = 'view' THEN 'VIEW' ELSE 'BASE TABLE' END AS table_type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name").await?;
            rows.iter()
                .map(|row| {
                    Ok(TableInfo {
                        schema: schema.to_string(),
                        name: trow_string(row, "table_name")?,
                        kind: trow_string(row, "table_type")?,
                    })
                })
                .collect()
        }
    }
}

fn quote_ident(ident: &str, kind: DbKind) -> String {
    match kind {
        DbKind::Postgres | DbKind::Sqlite => {
            format!("\"{}\"", ident.replace('"', "\"\""))
        }
        DbKind::Mysql => format!("`{}`", ident.replace('`', "``")),
    }
}

fn qualified_name(schema: &str, table: &str, kind: DbKind) -> String {
    if schema.is_empty() {
        quote_ident(table, kind)
    } else {
        format!("{}.{}", quote_ident(schema, kind), quote_ident(table, kind))
    }
}

async fn primary_keys(session: &Session, schema: &str, table: &str) -> Result<Vec<String>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT kcu.column_name::text AS column_name
                 FROM information_schema.table_constraints tc
                 JOIN information_schema.key_column_usage kcu
                   ON tc.constraint_name = kcu.constraint_name
                  AND tc.table_schema = kcu.table_schema
                  AND tc.table_name = kcu.table_name
                 WHERE tc.constraint_type = 'PRIMARY KEY'
                   AND tc.table_schema::text = $1
                   AND tc.table_name::text = $2
                 ORDER BY kcu.ordinal_position",
            )
            .bind(schema)
            .bind(table)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    row.try_get::<String, _>("column_name")
                        .map_err(|e| e.to_string())
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(column_name USING utf8mb4) AS column_name
                 FROM information_schema.key_column_usage
                 WHERE table_schema = ?
                   AND table_name = ?
                   AND constraint_name = 'PRIMARY'
                 ORDER BY ordinal_position",
            )
            .bind(schema)
            .bind(table)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| row.try_get::<String, _>(0).map_err(|e| e.to_string()))
                .collect()
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query(
                "SELECT name AS column_name FROM pragma_table_info(?1) WHERE pk > 0 ORDER BY pk",
            )
            .bind(table)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    row.try_get::<String, _>("column_name")
                        .map_err(|e| e.to_string())
                })
                .collect()
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_bind_maps(
                client,
                "SELECT name AS column_name FROM pragma_table_info(?1) WHERE pk > 0 ORDER BY pk",
                &[table.to_string()],
            )
            .await?;
            rows.iter()
                .map(|row| trow_string(row, "column_name"))
                .collect()
        }
    }
}

async fn count_rows(session: &Session, qualified: &str, where_clause: &str) -> Result<u64, String> {
    let where_part = if where_clause.is_empty() {
        String::new()
    } else {
        format!(" WHERE {where_clause}")
    };
    match &session.pool {
        DbPool::Postgres(pool) => {
            let sql = format!("SELECT COUNT(*) FROM {qualified}{where_part}");
            sqlx::query_scalar::<_, i64>(&sql)
                .fetch_one(pool)
                .await
                .map(|n| n as u64)
                .map_err(|e| e.to_string())
        }
        DbPool::Mysql(pool) => {
            let sql = format!("SELECT CAST(COUNT(*) AS SIGNED) FROM {qualified}{where_part}");
            sqlx::query_scalar::<_, i64>(&sql)
                .fetch_one(pool)
                .await
                .map(|n| n.max(0) as u64)
                .map_err(|e| e.to_string())
        }
        DbPool::Sqlite(pool) => {
            let sql = format!("SELECT COUNT(*) FROM {qualified}{where_part}");
            sqlx::query_scalar::<_, i64>(&sql)
                .fetch_one(pool)
                .await
                .map(|n| n as u64)
                .map_err(|e| e.to_string())
        }
        DbPool::SqliteRemote(client) => {
            let sql = format!("SELECT COUNT(*) AS n FROM {qualified}{where_part}");
            let rows = turso_select_maps(client, &sql).await?;
            Ok(rows.first().map(|r| trow_i64(r, "n") as u64).unwrap_or(0))
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn table_page(
    session: &Session,
    schema: &str,
    table: &str,
    page: i64,
    page_size: i64,
    sort: &[SortColumn],
    filters: &[FilterCondition],
    search: Option<&str>,
) -> Result<QueryResult, String> {
    let page = page.max(1);
    let page_size = page_size.clamp(1, 2000);
    let offset = (page - 1).saturating_mul(page_size);
    let qualified = qualified_name(schema, table, session.kind);

    let mut where_parts: Vec<String> = Vec::new();

    // 1. Where builder filters
    for f in filters {
        if f.column.trim().is_empty() {
            return Err("Filter column is required.".to_string());
        }
        let col = quote_ident(&f.column, session.kind);
        let part = match f.op.to_uppercase().as_str() {
            "=" | "!=" | "<>" | "<" | "<=" | ">" | ">=" => {
                let val = sql_literal(&f.value, session.kind);
                format!("{col} {} {val}", f.op)
            }
            "LIKE" => {
                let pattern = format!("%{}%", escape_like(&f.value));
                let val = sql_literal(&pattern, session.kind);
                match session.kind {
                    DbKind::Postgres | DbKind::Sqlite => format!("{col} LIKE {val} ESCAPE '\\'"),
                    DbKind::Mysql => format!("{col} LIKE {val} ESCAPE '\\\\'"),
                }
            }
            "ILIKE" => {
                let pattern = format!("%{}%", escape_like(&f.value));
                let val = sql_literal(&pattern, session.kind);
                match session.kind {
                    DbKind::Postgres => format!("{col} ILIKE {val} ESCAPE '\\'"),
                    DbKind::Sqlite => format!("{col} LIKE {val} ESCAPE '\\'"),
                    DbKind::Mysql => {
                        format!("LOWER({col}) LIKE LOWER({val}) ESCAPE '\\\\'")
                    }
                }
            }
            "STARTS_WITH" => {
                let pattern = format!("{}%", escape_like(&f.value));
                let val = sql_literal(&pattern, session.kind);
                match session.kind {
                    DbKind::Postgres | DbKind::Sqlite => format!("{col} LIKE {val} ESCAPE '\\'"),
                    DbKind::Mysql => format!("{col} LIKE {val} ESCAPE '\\\\'"),
                }
            }
            "ENDS_WITH" => {
                let pattern = format!("%{}", escape_like(&f.value));
                let val = sql_literal(&pattern, session.kind);
                match session.kind {
                    DbKind::Postgres | DbKind::Sqlite => {
                        format!("{col} LIKE {val} ESCAPE '\\'")
                    }
                    DbKind::Mysql => format!("{col} LIKE {val} ESCAPE '\\\\'"),
                }
            }
            "IS NULL" => format!("{col} IS NULL"),
            "IS NOT NULL" => format!("{col} IS NOT NULL"),
            other => {
                return Err(format!("Unsupported filter operator: {other}"));
            }
        };
        where_parts.push(part);
    }

    // 2. Quick search across text/varchar/char/string columns
    if let Some(query) = search.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let table_cols = describe_table(session, schema, table)
            .await
            .unwrap_or_default();
        let pattern = format!("%{}%", escape_like(query));
        let val = sql_literal(&pattern, session.kind);
        let mut search_col_parts = Vec::new();

        for col in &table_cols {
            let t = col.type_name.to_lowercase();
            let is_textual = t.contains("char")
                || t.contains("text")
                || t.contains("json")
                || t == "uuid"
                || t == "name";
            if is_textual {
                let quoted_col = quote_ident(&col.name, session.kind);
                match session.kind {
                    DbKind::Postgres => {
                        search_col_parts.push(format!("{quoted_col}::text ILIKE {val} ESCAPE '\\'"))
                    }
                    DbKind::Sqlite => {
                        search_col_parts.push(format!("{quoted_col} LIKE {val} ESCAPE '\\'"))
                    }
                    DbKind::Mysql => search_col_parts.push(format!(
                        "LOWER(CAST({quoted_col} AS CHAR)) LIKE LOWER({val}) ESCAPE '\\\\'"
                    )),
                }
            }
        }

        if !search_col_parts.is_empty() {
            where_parts.push(format!("({})", search_col_parts.join(" OR ")));
        }
    }

    let where_clause = if where_parts.is_empty() {
        String::new()
    } else {
        where_parts.join(" AND ")
    };

    let where_sql = if where_clause.is_empty() {
        String::new()
    } else {
        format!(" WHERE {where_clause}")
    };

    // 3. Sorting
    let order = if !sort.is_empty() {
        let table_cols = describe_table(session, schema, table).await?;
        let known: Vec<String> = table_cols.iter().map(|c| c.name.clone()).collect();
        for s in sort {
            if !known.iter().any(|c| c == &s.column) {
                return Err(format!("Unknown sort column: {}", s.column));
            }
        }
        let clauses = sort
            .iter()
            .map(|s| {
                let col = quote_ident(&s.column, session.kind);
                let dir = if s.desc { "DESC" } else { "ASC" };
                format!("{col} {dir}")
            })
            .collect::<Vec<_>>()
            .join(", ");
        format!(" ORDER BY {clauses}")
    } else {
        match primary_keys(session, schema, table).await {
            Ok(keys) if !keys.is_empty() => {
                let columns = keys
                    .iter()
                    .map(|key| quote_ident(key, session.kind))
                    .collect::<Vec<_>>()
                    .join(", ");
                format!(" ORDER BY {columns}")
            }
            _ if session.kind == DbKind::Sqlite && !without_rowid(session, table).await => {
                " ORDER BY rowid".to_string()
            }
            _ => String::new(),
        }
    };

    let select_list = if session.kind == DbKind::Sqlite {
        "*, rowid AS __rowid"
    } else {
        "*"
    };
    let sql = format!(
        "SELECT {select_list} FROM {qualified}{where_sql}{order} LIMIT {page_size} OFFSET {offset}"
    );
    let mut result = execute(session, &sql).await?;
    result.total_rows = count_rows(session, &qualified, &where_clause).await.ok();
    Ok(result)
}

pub async fn describe_table(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<Vec<TableColumn>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT c.column_name::text AS column_name,
                        c.udt_name::text AS type_name,
                        c.is_nullable::text AS is_nullable,
                        c.column_default::text AS column_default,
                        c.is_identity::text AS is_identity,
                        pk.column_name::text AS pk_column
                 FROM information_schema.columns c
                 LEFT JOIN (
                     SELECT kcu.column_name, kcu.table_schema, kcu.table_name
                     FROM information_schema.table_constraints tc
                     JOIN information_schema.key_column_usage kcu
                       ON tc.constraint_name = kcu.constraint_name
                      AND tc.table_schema = kcu.table_schema
                      AND tc.table_name = kcu.table_name
                     WHERE tc.constraint_type = 'PRIMARY KEY'
                 ) pk
                   ON pk.column_name = c.column_name
                  AND pk.table_schema = c.table_schema
                  AND pk.table_name = c.table_name
                 WHERE c.table_schema::text = $1
                   AND c.table_name::text = $2
                 ORDER BY c.ordinal_position",
            )
            .bind(schema)
            .bind(table)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    let default_value: Option<String> = row.try_get("column_default").ok();
                    let identity: String = row.try_get("is_identity").unwrap_or_default();
                    let auto_increment = identity == "YES"
                        || default_value
                            .as_deref()
                            .map(|value| value.starts_with("nextval("))
                            .unwrap_or(false);
                    Ok(TableColumn {
                        name: row.try_get("column_name").map_err(|e| e.to_string())?,
                        type_name: row.try_get("type_name").map_err(|e| e.to_string())?,
                        nullable: row
                            .try_get::<String, _>("is_nullable")
                            .map(|value| value == "YES")
                            .unwrap_or(true),
                        default_value,
                        primary_key: row
                            .try_get::<Option<String>, _>("pk_column")
                            .ok()
                            .flatten()
                            .is_some(),
                        auto_increment,
                    })
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(c.column_name USING utf8mb4) AS column_name,
                        CONVERT(c.column_type USING utf8mb4) AS type_name,
                        CONVERT(c.is_nullable USING utf8mb4) AS is_nullable,
                        CONVERT(c.column_default USING utf8mb4) AS column_default,
                        CONVERT(c.column_key USING utf8mb4) AS column_key,
                        CONVERT(c.extra USING utf8mb4) AS extra
                 FROM information_schema.columns c
                 WHERE c.table_schema = ?
                   AND c.table_name = ?
                 ORDER BY c.ordinal_position",
            )
            .bind(schema)
            .bind(table)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|row| {
                    let key: String = row.try_get("column_key").unwrap_or_default();
                    let extra: String = row.try_get("extra").unwrap_or_default();
                    Ok(TableColumn {
                        name: row.try_get("column_name").map_err(|e| e.to_string())?,
                        type_name: row.try_get("type_name").map_err(|e| e.to_string())?,
                        nullable: row
                            .try_get::<String, _>("is_nullable")
                            .map(|value| value == "YES")
                            .unwrap_or(true),
                        default_value: row.try_get("column_default").ok(),
                        primary_key: key == "PRI",
                        auto_increment: extra.to_ascii_lowercase().contains("auto_increment"),
                    })
                })
                .collect()
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query("SELECT name AS column_name, type AS type_name, [notnull], dflt_value AS column_default, pk AS is_pk FROM pragma_table_info(?1) ORDER BY cid")
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    let notnull: i64 = row.try_get("notnull").unwrap_or(0);
                    let pk: i64 = row.try_get("is_pk").unwrap_or(0);
                    let type_name: String = row
                        .try_get("type_name")
                        .unwrap_or_else(|_| "TEXT".to_string());
                    Ok(TableColumn {
                        name: row.try_get("column_name").map_err(|e| e.to_string())?,
                        type_name,
                        nullable: notnull == 0,
                        default_value: row.try_get("column_default").ok(),
                        primary_key: pk > 0,
                        auto_increment: false,
                    })
                })
                .collect()
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_bind_maps(client, "SELECT name AS column_name, type AS type_name, [notnull], dflt_value AS column_default, pk AS is_pk FROM pragma_table_info(?1) ORDER BY cid", &[table.to_string()]).await?;
            rows.iter()
                .map(|row| {
                    Ok(TableColumn {
                        name: trow_string(row, "column_name")?,
                        type_name: trow_opt_string(row, "type_name")
                            .unwrap_or_else(|| "TEXT".to_string()),
                        nullable: trow_i64(row, "notnull") == 0,
                        default_value: trow_opt_string(row, "column_default"),
                        primary_key: trow_i64(row, "is_pk") > 0,
                        auto_increment: false,
                    })
                })
                .collect()
        }
    }
}

pub async fn list_databases(session: &Session) -> Result<Vec<String>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let rows = sqlx::query(
                "SELECT datname::text AS datname
                 FROM pg_database
                 WHERE datistemplate = false AND datallowconn = true
                 ORDER BY datname",
            )
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| {
                    row.try_get::<String, _>("datname")
                        .map_err(|e| e.to_string())
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let rows = sqlx::query(
                "SELECT CONVERT(schema_name USING utf8mb4) AS schema_name
                 FROM information_schema.schemata
                 WHERE schema_name NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
                 ORDER BY schema_name",
            )
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|row| row.try_get::<String, _>(0).map_err(|e| e.to_string()))
                .collect()
        }
        DbPool::Sqlite(_) => Ok(vec!["main".to_string()]),
        DbPool::SqliteRemote(_) => Ok(vec!["main".to_string()]),
    }
}

fn sql_literal(value: &str, kind: DbKind) -> String {
    match kind {
        DbKind::Postgres | DbKind::Sqlite => {
            format!("'{}'", value.replace('\'', "''"))
        }
        DbKind::Mysql => {
            let escaped = value
                .replace('\\', "\\\\")
                .replace('\'', "''")
                .replace('\0', "\\0")
                .replace('\n', "\\n")
                .replace('\r', "\\r")
                .replace('\x1a', "\\Z");
            format!("'{escaped}'")
        }
    }
}

fn cell_literal(cell: &CellInput, kind: DbKind) -> String {
    match &cell.value {
        None => "NULL".to_string(),
        Some(value) => sql_literal(value, kind),
    }
}

fn key_condition(cell: &CellInput, kind: DbKind) -> String {
    match &cell.value {
        None => format!("{} IS NULL", quote_ident(&cell.column, kind)),
        Some(_) => format!(
            "{} = {}",
            quote_ident(&cell.column, kind),
            cell_literal(cell, kind)
        ),
    }
}

fn ensure_writable(session: &Session) -> Result<(), String> {
    if session.target.read_only {
        return Err(
            "Database connection is in READ-ONLY mode. Modifications are blocked.".to_string(),
        );
    }
    Ok(())
}

fn escape_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        if c == '\\' || c == '%' || c == '_' {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn blank_sql_noise(sql: &str) -> String {
    let chars: Vec<char> = sql.chars().collect();
    let mut out = String::with_capacity(sql.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\'' {
            out.push(' ');
            i += 1;
            while i < chars.len() {
                if chars[i] == '\'' {
                    out.push(' ');
                    if i + 1 < chars.len() && chars[i + 1] == '\'' {
                        out.push(' ');
                        i += 2;
                    } else {
                        i += 1;
                        break;
                    }
                } else {
                    out.push(' ');
                    i += 1;
                }
            }
        } else if c == '"' || c == '`' {
            let quote = c;
            out.push(' ');
            i += 1;
            while i < chars.len() {
                out.push(' ');
                if chars[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
        } else if c == '-' && i + 1 < chars.len() && chars[i + 1] == '-' {
            while i < chars.len() && chars[i] != '\n' {
                out.push(' ');
                i += 1;
            }
        } else if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            out.push(' ');
            out.push(' ');
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                out.push(if chars[i] == '\n' { '\n' } else { ' ' });
                i += 1;
            }
            if i + 1 < chars.len() {
                out.push(' ');
                out.push(' ');
                i += 2;
            }
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

fn has_word(blanked_lower: &str, word: &str) -> bool {
    let mut i = 0;
    let bytes = blanked_lower.as_bytes();
    let target = word.as_bytes();
    while i + target.len() <= bytes.len() {
        if &bytes[i..i + target.len()] == target {
            let before = if i == 0 { b' ' } else { bytes[i - 1] };
            let after = if i + target.len() == bytes.len() {
                b' '
            } else {
                bytes[i + target.len()]
            };
            let is_boundary = |b: u8| !(b.is_ascii_alphanumeric() || b == b'_');
            if is_boundary(before) && is_boundary(after) {
                return true;
            }
        }
        i += 1;
    }
    false
}

fn has_stacked_statements(sql: &str) -> bool {
    let blanked = blank_sql_noise(sql);
    match blanked.find(';') {
        None => false,
        Some(pos) => !blanked[pos + 1..].trim().is_empty(),
    }
}

fn cte_is_modifying(sql: &str) -> bool {
    if leading_keyword(sql) != "with" {
        return false;
    }
    let blanked = blank_sql_noise(sql).to_ascii_lowercase();
    ["insert", "update", "delete", "merge"]
        .iter()
        .any(|w| has_word(&blanked, w))
}

fn has_returning_clause(sql: &str) -> bool {
    let blanked = blank_sql_noise(sql).to_ascii_lowercase();
    has_word(&blanked, "returning")
}

fn validate_data_type(data_type: &str, kind: DbKind) -> Result<String, String> {
    let trimmed = data_type.trim();
    if trimmed.is_empty() {
        return Err("A data type is required.".to_string());
    }
    if trimmed.len() > 200 {
        return Err(format!("Data type '{trimmed}' is too long."));
    }
    if trimmed.contains(';') || trimmed.contains("--") {
        return Err(format!(
            "Data type '{trimmed}' contains unsupported characters."
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    let base = lower.split(['(', ' ', '[']).next().unwrap_or("");
    let allowed: &[&str] = match kind {
        DbKind::Postgres => &[
            "integer",
            "int",
            "bigint",
            "smallint",
            "serial",
            "bigserial",
            "numeric",
            "decimal",
            "real",
            "double",
            "boolean",
            "bool",
            "text",
            "varchar",
            "char",
            "character",
            "date",
            "time",
            "timestamp",
            "timestamptz",
            "uuid",
            "json",
            "jsonb",
            "bytea",
            "interval",
            "money",
            "inet",
            "cidr",
            "macaddr",
            "bit",
            "varbit",
            "enum",
        ],
        DbKind::Mysql => &[
            "int",
            "integer",
            "bigint",
            "smallint",
            "tinyint",
            "mediumint",
            "decimal",
            "numeric",
            "float",
            "double",
            "boolean",
            "bool",
            "varchar",
            "char",
            "text",
            "tinytext",
            "mediumtext",
            "longtext",
            "date",
            "time",
            "datetime",
            "timestamp",
            "year",
            "json",
            "enum",
            "set",
            "blob",
            "tinyblob",
            "mediumblob",
            "longblob",
            "binary",
            "varbinary",
            "bit",
        ],
        DbKind::Sqlite => &[
            "integer",
            "int",
            "bigint",
            "smallint",
            "tinyint",
            "mediumint",
            "numeric",
            "decimal",
            "real",
            "double",
            "float",
            "boolean",
            "bool",
            "text",
            "varchar",
            "char",
            "character",
            "date",
            "time",
            "datetime",
            "timestamp",
            "blob",
            "json",
            "uuid",
        ],
    };
    let bare_identifier = trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
        && trimmed
            .chars()
            .next()
            .map(|c| c.is_ascii_alphabetic() || c == '_')
            .unwrap_or(false);
    if allowed.contains(&base)
        || ((kind == DbKind::Postgres || kind == DbKind::Sqlite) && bare_identifier)
    {
        Ok(trimmed.to_string())
    } else {
        Err(format!("Unsupported data type '{trimmed}'."))
    }
}

fn default_expression(value: &str, kind: DbKind) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("Default value is empty.".to_string());
    }
    if trimmed.contains(';') || trimmed.contains("--") || trimmed.contains("/*") {
        return Err("Default value contains unsupported characters.".to_string());
    }
    let upper = trimmed.to_ascii_uppercase();
    let safe_word = matches!(
        upper.as_str(),
        "NULL"
            | "TRUE"
            | "FALSE"
            | "CURRENT_TIMESTAMP"
            | "CURRENT_DATE"
            | "CURRENT_TIME"
            | "NOW()"
            | "LOCALTIME"
            | "LOCALTIMESTAMP"
    ) || trimmed.parse::<f64>().is_ok()
        || (upper.starts_with("CURRENT_TIMESTAMP(") && trimmed.ends_with(')'))
        || (upper.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2);
    if safe_word {
        Ok(trimmed.to_string())
    } else {
        Ok(sql_literal(trimmed, kind))
    }
}

fn validate_referential_action(action: &str) -> Result<String, String> {
    let upper = action.trim().to_ascii_uppercase();
    match upper.as_str() {
        "CASCADE" | "SET NULL" | "SET DEFAULT" | "RESTRICT" | "NO ACTION" => Ok(upper),
        _ => Err(format!("Unsupported referential action '{action}'.")),
    }
}

fn validate_index_type(index_type: Option<&str>, kind: DbKind) -> Result<String, String> {
    let raw = index_type.unwrap_or("").trim();
    if raw.is_empty() {
        return Ok(match kind {
            DbKind::Postgres | DbKind::Sqlite => "BTREE".to_string(),
            DbKind::Mysql => String::new(),
        });
    }
    let upper = raw.to_ascii_uppercase();
    let allowed: &[&str] = match kind {
        DbKind::Postgres => &["BTREE", "HASH", "GIST", "SPGIST", "GIN", "BRIN"],
        DbKind::Mysql => &["BTREE", "HASH", "FULLTEXT", "SPATIAL"],
        DbKind::Sqlite => &["BTREE"],
    };
    if allowed.contains(&upper.as_str()) {
        Ok(upper)
    } else {
        Err(format!("Unsupported index type '{raw}'."))
    }
}

fn validate_check_expr(expr: &str) -> Result<String, String> {
    let trimmed = expr.trim();
    if trimmed.is_empty() {
        return Err("Check constraint requires a condition expression.".to_string());
    }
    if trimmed.contains(';') || trimmed.contains("--") || trimmed.contains("/*") {
        return Err("Check expression contains unsupported characters.".to_string());
    }
    Ok(trimmed.to_string())
}

async fn without_rowid(session: &Session, table: &str) -> bool {
    if session.kind != DbKind::Sqlite {
        return false;
    }
    let create_sql = match &session.pool {
        DbPool::Sqlite(pool) => sqlx::query_scalar::<_, Option<String>>(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
        )
        .bind(table)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .flatten(),
        DbPool::SqliteRemote(client) => turso_select_bind_maps(
            client,
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
            &[table.to_string()],
        )
        .await
        .ok()
        .and_then(|rows| rows.first().and_then(|r| trow_opt_string(r, "sql"))),
        _ => None,
    };
    create_sql
        .map(|sql| sql.to_ascii_uppercase().contains("WITHOUT ROWID"))
        .unwrap_or(false)
}

async fn require_primary_key(
    session: &Session,
    schema: &str,
    table: &str,
    keys: &[CellInput],
) -> Result<(), String> {
    let primary = primary_keys(session, schema, table).await?;
    if primary.is_empty() {
        if session.kind == DbKind::Sqlite
            && keys.len() == 1
            && keys[0].column == "rowid"
            && !without_rowid(session, table).await
        {
            return Ok(());
        }
        return Err(
            "This table has no primary key, so the row cannot be matched safely.".to_string(),
        );
    }
    if keys.is_empty() {
        return Err("The primary key values are missing.".to_string());
    }

    let mut expected: Vec<&String> = primary.iter().collect();
    let mut provided: Vec<&String> = keys.iter().map(|key| &key.column).collect();
    expected.sort();
    provided.sort();
    provided.dedup();
    if expected != provided {
        return Err(format!(
            "Provide values for all primary key columns: {}.",
            primary.join(", ")
        ));
    }
    Ok(())
}

pub async fn insert_row(
    session: &Session,
    schema: &str,
    table: &str,
    cells: &[CellInput],
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let qualified = qualified_name(schema, table, session.kind);
    let sql = if cells.is_empty() {
        match session.kind {
            DbKind::Postgres | DbKind::Sqlite => {
                format!("INSERT INTO {qualified} DEFAULT VALUES")
            }
            DbKind::Mysql => format!("INSERT INTO {qualified} () VALUES ()"),
        }
    } else {
        let columns = cells
            .iter()
            .map(|cell| quote_ident(&cell.column, session.kind))
            .collect::<Vec<_>>()
            .join(", ");
        let values = cells
            .iter()
            .map(|cell| cell_literal(cell, session.kind))
            .collect::<Vec<_>>()
            .join(", ");
        format!("INSERT INTO {qualified} ({columns}) VALUES ({values})")
    };
    execute(session, &sql).await
}

pub async fn update_row(
    session: &Session,
    schema: &str,
    table: &str,
    values: &[CellInput],
    keys: &[CellInput],
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    if values.is_empty() {
        return Err("There are no changes to save.".to_string());
    }
    require_primary_key(session, schema, table, keys).await?;

    let qualified = qualified_name(schema, table, session.kind);
    let assignments = values
        .iter()
        .map(|cell| {
            format!(
                "{} = {}",
                quote_ident(&cell.column, session.kind),
                cell_literal(cell, session.kind)
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let conditions = keys
        .iter()
        .map(|cell| key_condition(cell, session.kind))
        .collect::<Vec<_>>()
        .join(" AND ");

    let sql = format!("UPDATE {qualified} SET {assignments} WHERE {conditions}");
    execute(session, &sql).await
}

pub async fn delete_row(
    session: &Session,
    schema: &str,
    table: &str,
    keys: &[CellInput],
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    require_primary_key(session, schema, table, keys).await?;

    let qualified = qualified_name(schema, table, session.kind);
    let conditions = keys
        .iter()
        .map(|cell| key_condition(cell, session.kind))
        .collect::<Vec<_>>()
        .join(" AND ");

    let sql = format!("DELETE FROM {qualified} WHERE {conditions}");
    execute(session, &sql).await
}

pub async fn delete_rows(
    session: &Session,
    schema: &str,
    table: &str,
    rows_keys: &[Vec<CellInput>],
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    if rows_keys.is_empty() {
        return Ok(QueryResult {
            columns: Vec::new(),
            rows: Vec::new(),
            rows_affected: Some(0),
            total_rows: None,
            duration_ms: 0,
            statement: String::new(),
        });
    }

    let qualified = qualified_name(schema, table, session.kind);
    let mut row_condition_clauses = Vec::new();

    for keys in rows_keys {
        require_primary_key(session, schema, table, keys).await?;
        let clause = keys
            .iter()
            .map(|cell| key_condition(cell, session.kind))
            .collect::<Vec<_>>()
            .join(" AND ");
        row_condition_clauses.push(format!("({clause})"));
    }

    let combined = row_condition_clauses.join(" OR ");
    let sql = format!("DELETE FROM {qualified} WHERE {combined}");
    execute(session, &sql).await
}

pub async fn list_indexes(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<Vec<TableIndex>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let sql = "SELECT
                i.relname AS index_name,
                ix.indisunique AS is_unique,
                ix.indisprimary AS is_primary,
                am.amname AS index_type,
                ARRAY_TO_STRING(ARRAY_AGG(a.attname ORDER BY array_position(ix.indkey, a.attnum)), ',') AS column_names
            FROM pg_class t
            JOIN pg_namespace n ON n.oid = t.relnamespace
            JOIN pg_index ix ON t.oid = ix.indrelid
            JOIN pg_class i ON i.oid = ix.indexrelid
            JOIN pg_am am ON i.relam = am.oid
            JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
            WHERE n.nspname = $1 AND t.relname = $2
            GROUP BY i.relname, ix.indisunique, ix.indisprimary, am.amname
            ORDER BY i.relname";

            let rows = sqlx::query(sql)
                .bind(schema)
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;

            let mut out = Vec::new();
            for r in rows {
                let name: String = r.try_get("index_name").map_err(|e| e.to_string())?;
                let unique: bool = r.try_get("is_unique").map_err(|e| e.to_string())?;
                let primary: bool = r.try_get("is_primary").map_err(|e| e.to_string())?;
                let index_type: String = r.try_get("index_type").map_err(|e| e.to_string())?;
                let cols_str: String = r.try_get("column_names").unwrap_or_default();
                let columns = cols_str
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();

                out.push(TableIndex {
                    name,
                    columns,
                    unique,
                    primary,
                    index_type: index_type.to_uppercase(),
                });
            }
            Ok(out)
        }
        DbPool::Mysql(pool) => {
            let sql = "SELECT
                index_name,
                non_unique,
                index_type,
                GROUP_CONCAT(column_name ORDER BY seq_in_index) AS column_names
            FROM information_schema.statistics
            WHERE table_schema = ? AND table_name = ?
            GROUP BY index_name, non_unique, index_type
            ORDER BY index_name";

            let rows = sqlx::query(sql)
                .bind(schema)
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;

            let mut out = Vec::new();
            for r in rows {
                let name: String = r.try_get("index_name").map_err(|e| e.to_string())?;
                let non_unique: i64 = r.try_get("non_unique").map_err(|e| e.to_string())?;
                let index_type: String = r.try_get("index_type").map_err(|e| e.to_string())?;
                let cols_str: String = r.try_get("column_names").unwrap_or_default();
                let columns = cols_str
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();

                let is_primary = name.eq_ignore_ascii_case("PRIMARY");
                out.push(TableIndex {
                    name,
                    columns,
                    unique: non_unique == 0,
                    primary: is_primary,
                    index_type,
                });
            }
            Ok(out)
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query("SELECT name AS index_name, sql AS index_sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?1 AND sql NOT NULL")
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for r in rows {
                let name: String = r.try_get("index_name").map_err(|e| e.to_string())?;
                let sql: String = r.try_get("index_sql").unwrap_or_default();
                out.push(TableIndex {
                    name,
                    columns: Vec::new(),
                    unique: sql.to_ascii_uppercase().contains("UNIQUE"),
                    primary: false,
                    index_type: "BTREE".to_string(),
                });
            }
            Ok(out)
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_bind_maps(client, "SELECT name AS index_name, sql AS index_sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?1 AND sql NOT NULL", &[table.to_string()]).await?;
            rows.iter()
                .map(|row| {
                    let sql = trow_opt_string(row, "index_sql").unwrap_or_default();
                    Ok(TableIndex {
                        name: trow_string(row, "index_name")?,
                        columns: Vec::new(),
                        unique: sql.to_ascii_uppercase().contains("UNIQUE"),
                        primary: false,
                        index_type: "BTREE".to_string(),
                    })
                })
                .collect()
        }
    }
}

pub async fn list_constraints(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<Vec<TableConstraint>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let sql = "SELECT
                tc.constraint_name,
                tc.constraint_type,
                COALESCE(cc.check_clause, '') AS check_clause,
                COALESCE(ccu.table_schema, '') AS foreign_schema,
                COALESCE(ccu.table_name, '') AS foreign_table,
                COALESCE(ARRAY_TO_STRING(ARRAY_AGG(DISTINCT kcu.column_name), ','), '') AS local_columns,
                COALESCE(ARRAY_TO_STRING(ARRAY_AGG(DISTINCT ccu.column_name), ','), '') AS foreign_columns,
                COALESCE(rc.delete_rule, '') AS on_delete,
                COALESCE(rc.update_rule, '') AS on_update
            FROM information_schema.table_constraints tc
            LEFT JOIN information_schema.check_constraints cc
                   ON cc.constraint_name = tc.constraint_name
                  AND cc.constraint_schema = tc.table_schema
            LEFT JOIN information_schema.key_column_usage kcu
                   ON kcu.constraint_name = tc.constraint_name
                  AND kcu.table_schema = tc.table_schema
            LEFT JOIN information_schema.referential_constraints rc
                   ON rc.constraint_name = tc.constraint_name
                  AND rc.constraint_schema = tc.table_schema
            LEFT JOIN information_schema.constraint_column_usage ccu
                   ON ccu.constraint_name = tc.constraint_name
                  AND ccu.table_schema = tc.table_schema
            WHERE tc.table_schema = $1 AND tc.table_name = $2
            GROUP BY tc.constraint_name, tc.constraint_type, cc.check_clause, ccu.table_schema, ccu.table_name, rc.delete_rule, rc.update_rule
            ORDER BY tc.constraint_name";

            let rows = sqlx::query(sql)
                .bind(schema)
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;

            let mut out = Vec::new();
            for r in rows {
                let name: String = r.try_get("constraint_name").map_err(|e| e.to_string())?;
                let constraint_type: String =
                    r.try_get("constraint_type").map_err(|e| e.to_string())?;
                let check_raw: String = r.try_get("check_clause").unwrap_or_default();
                let f_schema: String = r.try_get("foreign_schema").unwrap_or_default();
                let f_table: String = r.try_get("foreign_table").unwrap_or_default();
                let l_cols_raw: String = r.try_get("local_columns").unwrap_or_default();
                let f_cols_raw: String = r.try_get("foreign_columns").unwrap_or_default();
                let on_delete_raw: String = r.try_get("on_delete").unwrap_or_default();
                let on_update_raw: String = r.try_get("on_update").unwrap_or_default();

                let columns: Vec<String> = l_cols_raw
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();

                let foreign_columns = if f_cols_raw.is_empty() {
                    None
                } else {
                    Some(
                        f_cols_raw
                            .split(',')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect(),
                    )
                };

                out.push(TableConstraint {
                    name,
                    constraint_type,
                    columns,
                    check_clause: if check_raw.is_empty() {
                        None
                    } else {
                        Some(check_raw)
                    },
                    foreign_schema: if f_schema.is_empty() {
                        None
                    } else {
                        Some(f_schema)
                    },
                    foreign_table: if f_table.is_empty() {
                        None
                    } else {
                        Some(f_table)
                    },
                    foreign_columns,
                    on_delete: if on_delete_raw.is_empty() {
                        None
                    } else {
                        Some(on_delete_raw)
                    },
                    on_update: if on_update_raw.is_empty() {
                        None
                    } else {
                        Some(on_update_raw)
                    },
                });
            }
            Ok(out)
        }
        DbPool::Mysql(pool) => {
            let sql = "SELECT
                tc.constraint_name,
                tc.constraint_type,
                COALESCE(cc.check_clause, '') AS check_clause,
                COALESCE(kcu.referenced_table_schema, '') AS foreign_schema,
                COALESCE(kcu.referenced_table_name, '') AS foreign_table,
                COALESCE(GROUP_CONCAT(DISTINCT kcu.column_name), '') AS local_columns,
                COALESCE(GROUP_CONCAT(DISTINCT kcu.referenced_column_name), '') AS foreign_columns,
                COALESCE(rc.delete_rule, '') AS on_delete,
                COALESCE(rc.update_rule, '') AS on_update
            FROM information_schema.table_constraints tc
            LEFT JOIN information_schema.check_constraints cc
                   ON cc.constraint_name = tc.constraint_name
                  AND cc.constraint_schema = tc.table_schema
            LEFT JOIN information_schema.key_column_usage kcu
                   ON kcu.constraint_name = tc.constraint_name
                  AND kcu.table_schema = tc.table_schema
            LEFT JOIN information_schema.referential_constraints rc
                   ON rc.constraint_name = tc.constraint_name
                  AND rc.constraint_schema = tc.table_schema
            WHERE tc.table_schema = ? AND tc.table_name = ?
            GROUP BY tc.constraint_name, tc.constraint_type, cc.check_clause, kcu.referenced_table_schema, kcu.referenced_table_name, rc.delete_rule, rc.update_rule
            ORDER BY tc.constraint_name";

            let rows = sqlx::query(sql)
                .bind(schema)
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;

            let mut out = Vec::new();
            for r in rows {
                let name: String = r.try_get("constraint_name").map_err(|e| e.to_string())?;
                let constraint_type: String =
                    r.try_get("constraint_type").map_err(|e| e.to_string())?;
                let check_raw: String = r.try_get("check_clause").unwrap_or_default();
                let f_schema: String = r.try_get("foreign_schema").unwrap_or_default();
                let f_table: String = r.try_get("foreign_table").unwrap_or_default();
                let l_cols_raw: String = r.try_get("local_columns").unwrap_or_default();
                let f_cols_raw: String = r.try_get("foreign_columns").unwrap_or_default();
                let on_delete_raw: String = r.try_get("on_delete").unwrap_or_default();
                let on_update_raw: String = r.try_get("on_update").unwrap_or_default();

                let columns: Vec<String> = l_cols_raw
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();

                let foreign_columns = if f_cols_raw.is_empty() {
                    None
                } else {
                    Some(
                        f_cols_raw
                            .split(',')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect(),
                    )
                };

                out.push(TableConstraint {
                    name,
                    constraint_type,
                    columns,
                    check_clause: if check_raw.is_empty() {
                        None
                    } else {
                        Some(check_raw)
                    },
                    foreign_schema: if f_schema.is_empty() {
                        None
                    } else {
                        Some(f_schema)
                    },
                    foreign_table: if f_table.is_empty() {
                        None
                    } else {
                        Some(f_table)
                    },
                    foreign_columns,
                    on_delete: if on_delete_raw.is_empty() {
                        None
                    } else {
                        Some(on_delete_raw)
                    },
                    on_update: if on_update_raw.is_empty() {
                        None
                    } else {
                        Some(on_update_raw)
                    },
                });
            }
            Ok(out)
        }
        DbPool::Sqlite(pool) => {
            let rows: Vec<(String,)> =
                sqlx::query_as("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1")
                    .bind(table)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| e.to_string())?;
            let sql = rows.first().map(|r| r.0.clone()).unwrap_or_default();
            let mut out = Vec::new();
            if sql.to_ascii_uppercase().contains("PRIMARY KEY") {
                out.push(TableConstraint {
                    name: format!("{table}_pkey"),
                    constraint_type: "PRIMARY KEY".to_string(),
                    columns: Vec::new(),
                    check_clause: None,
                    foreign_schema: None,
                    foreign_table: None,
                    foreign_columns: None,
                    on_delete: None,
                    on_update: None,
                });
            }
            Ok(out)
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_bind_maps(
                client,
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
                &[table.to_string()],
            )
            .await?;
            let sql = rows
                .first()
                .and_then(|r| trow_opt_string(r, "sql"))
                .unwrap_or_default();
            let mut out = Vec::new();
            if sql.to_ascii_uppercase().contains("PRIMARY KEY") {
                out.push(TableConstraint {
                    name: format!("{table}_pkey"),
                    constraint_type: "PRIMARY KEY".to_string(),
                    columns: Vec::new(),
                    check_clause: None,
                    foreign_schema: None,
                    foreign_table: None,
                    foreign_columns: None,
                    on_delete: None,
                    on_update: None,
                });
            }
            Ok(out)
        }
    }
}

pub async fn create_index(
    session: &Session,
    schema: &str,
    table: &str,
    input: CreateIndexInput,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    if input.columns.is_empty() {
        return Err("Index requires at least one column.".to_string());
    }
    let validated_type = validate_index_type(input.index_type.as_deref(), session.kind)?;
    let index_name = if input.name.trim().is_empty() {
        format!("idx_{table}_{}", input.columns.join("_"))
    } else {
        input.name.trim().to_string()
    };

    let cols = input
        .columns
        .iter()
        .map(|c| quote_ident(c, session.kind))
        .collect::<Vec<_>>()
        .join(", ");

    let unique = if input.unique { "UNIQUE " } else { "" };
    let table_q = qualified_name(schema, table, session.kind);
    let idx_q = quote_ident(&index_name, session.kind);

    let sql = match session.kind {
        DbKind::Postgres => {
            format!("CREATE {unique}INDEX {idx_q} ON {table_q} USING {validated_type} ({cols})")
        }
        DbKind::Sqlite => {
            format!("CREATE {unique}INDEX {idx_q} ON {table_q} ({cols})")
        }
        DbKind::Mysql => {
            let itype = match validated_type.as_str() {
                "HASH" => " USING HASH",
                "FULLTEXT" => {
                    return execute(
                        session,
                        &format!("CREATE FULLTEXT INDEX {idx_q} ON {table_q} ({cols})"),
                    )
                    .await;
                }
                "SPATIAL" => {
                    return execute(
                        session,
                        &format!("CREATE SPATIAL INDEX {idx_q} ON {table_q} ({cols})"),
                    )
                    .await;
                }
                _ => "",
            };
            format!("CREATE {unique}INDEX {idx_q} ON {table_q} ({cols}){itype}")
        }
    };

    execute(session, &sql).await
}

pub async fn drop_index(
    session: &Session,
    schema: &str,
    table: &str,
    index_name: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = index_name.trim();
    if name.is_empty() {
        return Err("Index name is required.".to_string());
    }
    let sql = match session.kind {
        DbKind::Postgres | DbKind::Sqlite => {
            format!(
                "DROP INDEX IF EXISTS {}",
                qualified_name(schema, name, session.kind)
            )
        }
        DbKind::Mysql => {
            format!(
                "DROP INDEX {} ON {}",
                quote_ident(name, session.kind),
                qualified_name(schema, table, session.kind)
            )
        }
    };
    execute(session, &sql).await
}

pub async fn create_constraint(
    session: &Session,
    schema: &str,
    table: &str,
    input: CreateConstraintInput,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let table_q = qualified_name(schema, table, session.kind);
    let cname_clause = if input.name.trim().is_empty() {
        String::new()
    } else {
        format!(
            "CONSTRAINT {} ",
            quote_ident(input.name.trim(), session.kind)
        )
    };

    let sql = match input.constraint_type.to_uppercase().as_str() {
        "UNIQUE" => {
            if input.columns.is_empty() {
                return Err("Unique constraint requires at least one column.".to_string());
            }
            let cols = input
                .columns
                .iter()
                .map(|c| quote_ident(c, session.kind))
                .collect::<Vec<_>>()
                .join(", ");
            format!("ALTER TABLE {table_q} ADD {cname_clause}UNIQUE ({cols})")
        }
        "CHECK" => {
            let expr = validate_check_expr(input.check_clause.as_deref().unwrap_or(""))?;
            format!("ALTER TABLE {table_q} ADD {cname_clause}CHECK ({expr})")
        }
        "FOREIGN KEY" | "FOREIGN_KEY" => {
            if input.columns.is_empty() {
                return Err("Foreign key requires local columns.".to_string());
            }
            let ref_table = input.foreign_table.as_deref().unwrap_or("").trim();
            if ref_table.is_empty() {
                return Err("Foreign key requires target referenced table.".to_string());
            }
            let ref_schema = input.foreign_schema.as_deref().unwrap_or(schema);
            let ref_q = qualified_name(ref_schema, ref_table, session.kind);
            let cols = input
                .columns
                .iter()
                .map(|c| quote_ident(c, session.kind))
                .collect::<Vec<_>>()
                .join(", ");
            let fcols_vec = input
                .foreign_columns
                .unwrap_or_else(|| input.columns.clone());
            let fcols = fcols_vec
                .iter()
                .map(|c| quote_ident(c, session.kind))
                .collect::<Vec<_>>()
                .join(", ");

            let mut s = format!("ALTER TABLE {table_q} ADD {cname_clause}FOREIGN KEY ({cols}) REFERENCES {ref_q} ({fcols})");
            if let Some(od) = input.on_delete.as_deref() {
                if !od.trim().is_empty() {
                    s.push_str(&format!(" ON DELETE {}", validate_referential_action(od)?));
                }
            }
            if let Some(ou) = input.on_update.as_deref() {
                if !ou.trim().is_empty() {
                    s.push_str(&format!(" ON UPDATE {}", validate_referential_action(ou)?));
                }
            }
            s
        }
        other => return Err(format!("Unsupported constraint type: {other}")),
    };

    execute(session, &sql).await
}

pub async fn drop_constraint(
    session: &Session,
    schema: &str,
    table: &str,
    constraint_name: &str,
    constraint_type: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = constraint_name.trim();
    if name.is_empty() {
        return Err("Constraint name is required.".to_string());
    }
    let table_q = qualified_name(schema, table, session.kind);
    let cname_q = quote_ident(name, session.kind);

    if matches!(session.kind, DbKind::Sqlite) {
        return Err("SQLite-family databases cannot drop constraints directly; recreate the table without it.".to_string());
    }
    let sql = match session.kind {
        DbKind::Postgres => format!("ALTER TABLE {table_q} DROP CONSTRAINT {cname_q}"),
        DbKind::Sqlite => unreachable!(),
        DbKind::Mysql => match constraint_type.to_uppercase().as_str() {
            "PRIMARY KEY" => format!("ALTER TABLE {table_q} DROP PRIMARY KEY"),
            "FOREIGN KEY" | "FOREIGN_KEY" => {
                format!("ALTER TABLE {table_q} DROP FOREIGN KEY {cname_q}")
            }
            "CHECK" => format!("ALTER TABLE {table_q} DROP CHECK {cname_q}"),
            _ => format!("ALTER TABLE {table_q} DROP INDEX {cname_q}"),
        },
    };

    execute(session, &sql).await
}

pub async fn list_foreign_keys(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<Vec<ForeignKeyRef>, String> {
    match &session.pool {
        DbPool::Postgres(pool) => {
            let sql = "SELECT
                kcu.column_name::text,
                ccu.table_schema::text AS foreign_schema,
                ccu.table_name::text AS foreign_table,
                ccu.column_name::text AS foreign_column
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            JOIN information_schema.constraint_column_usage ccu
              ON ccu.constraint_name = tc.constraint_name
             AND ccu.table_schema = tc.table_schema
            WHERE tc.constraint_type = 'FOREIGN KEY'
              AND tc.table_schema = $1
              AND tc.table_name = $2";

            let rows = sqlx::query(sql)
                .bind(schema)
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|r| {
                    Ok(ForeignKeyRef {
                        column: r.try_get("column_name").map_err(|e| e.to_string())?,
                        foreign_schema: r.try_get("foreign_schema").map_err(|e| e.to_string())?,
                        foreign_table: r.try_get("foreign_table").map_err(|e| e.to_string())?,
                        foreign_column: r.try_get("foreign_column").map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Mysql(pool) => {
            let sql = "SELECT
                CONVERT(kcu.column_name USING utf8mb4) AS column_name,
                CONVERT(kcu.referenced_table_schema USING utf8mb4) AS foreign_schema,
                CONVERT(kcu.referenced_table_name USING utf8mb4) AS foreign_table,
                CONVERT(kcu.referenced_column_name USING utf8mb4) AS foreign_column
            FROM information_schema.key_column_usage kcu
            WHERE kcu.referenced_table_name IS NOT NULL
              AND kcu.table_schema = ?
              AND kcu.table_name = ?";

            let rows = sqlx::query(sql)
                .bind(schema)
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;

            rows.iter()
                .map(|r| {
                    Ok(ForeignKeyRef {
                        column: r.try_get("column_name").map_err(|e| e.to_string())?,
                        foreign_schema: r.try_get("foreign_schema").map_err(|e| e.to_string())?,
                        foreign_table: r.try_get("foreign_table").map_err(|e| e.to_string())?,
                        foreign_column: r.try_get("foreign_column").map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::Sqlite(pool) => {
            let rows = sqlx::query("SELECT \"from\" AS column_name, \"table\" AS foreign_table, COALESCE(\"to\", '') AS foreign_column FROM pragma_foreign_key_list(?1)")
                .bind(table)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?;
            rows.iter()
                .map(|r| {
                    Ok(ForeignKeyRef {
                        column: r.try_get("column_name").map_err(|e| e.to_string())?,
                        foreign_schema: "main".to_string(),
                        foreign_table: r.try_get("foreign_table").map_err(|e| e.to_string())?,
                        foreign_column: r.try_get("foreign_column").map_err(|e| e.to_string())?,
                    })
                })
                .collect()
        }
        DbPool::SqliteRemote(client) => {
            let rows = turso_select_bind_maps(client, "SELECT \"from\" AS column_name, \"table\" AS foreign_table, COALESCE(\"to\", '') AS foreign_column FROM pragma_foreign_key_list(?1)", &[table.to_string()]).await?;
            rows.iter()
                .map(|r| {
                    Ok(ForeignKeyRef {
                        column: trow_string(r, "column_name")?,
                        foreign_schema: "main".to_string(),
                        foreign_table: trow_string(r, "foreign_table")?,
                        foreign_column: trow_string(r, "foreign_column")?,
                    })
                })
                .collect()
        }
    }
}

fn column_definition(column: &NewColumn, kind: DbKind) -> Result<String, String> {
    let name = column.name.trim();
    let data_type = validate_data_type(&column.data_type, kind).map_err(|e| {
        if column.data_type.trim().is_empty() {
            format!("A data type is required for column '{name}'.")
        } else {
            e
        }
    })?;
    if name.is_empty() {
        return Err("Column name is required.".to_string());
    }
    let mut definition = format!("{} {data_type}", quote_ident(name, kind));
    if !column.nullable {
        definition.push_str(" NOT NULL");
    }
    if let Some(default) = column
        .default_value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        definition.push_str(&format!(" DEFAULT {}", default_expression(default, kind)?));
    }
    Ok(definition)
}

pub async fn create_table(
    session: &Session,
    schema: &str,
    table: &str,
    columns: &[NewColumn],
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    if columns.is_empty() {
        return Err("Add at least one column.".to_string());
    }
    let table = table.trim();
    if table.is_empty() {
        return Err("Table name is required.".to_string());
    }

    let mut definitions = Vec::new();
    for column in columns {
        definitions.push(column_definition(column, session.kind)?);
    }
    let keys = columns
        .iter()
        .filter(|column| column.primary_key)
        .map(|column| quote_ident(column.name.trim(), session.kind))
        .collect::<Vec<_>>();
    if !keys.is_empty() {
        definitions.push(format!("PRIMARY KEY ({})", keys.join(", ")));
    }

    let sql = format!(
        "CREATE TABLE {} ({})",
        qualified_name(schema, table, session.kind),
        definitions.join(", ")
    );
    execute(session, &sql).await
}

pub async fn drop_table(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let sql = format!("DROP TABLE {}", qualified_name(schema, table, session.kind));
    execute(session, &sql).await
}

pub async fn truncate_table(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let qualified = qualified_name(schema, table, session.kind);
    let sql = match session.kind {
        DbKind::Sqlite => format!("DELETE FROM {qualified}"),
        _ => format!("TRUNCATE TABLE {qualified}"),
    };
    execute(session, &sql).await
}

pub async fn rename_table(
    session: &Session,
    schema: &str,
    table: &str,
    new_name: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let new_name = new_name.trim();
    if new_name.is_empty() {
        return Err("New table name is required.".to_string());
    }
    let sql = format!(
        "ALTER TABLE {} RENAME TO {}",
        qualified_name(schema, table, session.kind),
        quote_ident(new_name, session.kind)
    );
    execute(session, &sql).await
}

pub async fn add_column(
    session: &Session,
    schema: &str,
    table: &str,
    column: &NewColumn,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    if column.primary_key {
        return Err("Primary keys can only be defined when creating a table.".to_string());
    }
    let definition = column_definition(column, session.kind)?;
    let sql = format!(
        "ALTER TABLE {} ADD COLUMN {definition}",
        qualified_name(schema, table, session.kind)
    );
    execute(session, &sql).await
}

fn mysql_default_literal(value: &str) -> String {
    let trimmed = value.trim();
    let upper = trimmed.to_ascii_uppercase();
    let is_expression = trimmed.starts_with('(')
        || upper.starts_with("CURRENT_TIMESTAMP")
        || upper.starts_with("CURRENT_DATE")
        || upper.starts_with("CURRENT_TIME")
        || upper == "NULL";
    if is_expression {
        trimmed.to_string()
    } else {
        sql_literal(trimmed, DbKind::Mysql)
    }
}

pub async fn edit_column(
    session: &Session,
    schema: &str,
    table: &str,
    edit: &EditColumn,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = edit.name.trim();
    if name.is_empty() {
        return Err("Column name is required.".to_string());
    }
    let new_name = edit.new_name.trim();
    let new_name = if new_name.is_empty() { name } else { new_name };
    let data_type = edit.data_type.trim();

    let current = describe_table(session, schema, table)
        .await?
        .into_iter()
        .find(|column| column.name == name)
        .ok_or_else(|| format!("Column '{name}' was not found."))?;
    let data_type = if data_type.is_empty() {
        current.type_name.clone()
    } else {
        validate_data_type(data_type, session.kind)?
    };

    let provided_default = edit
        .default_value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let current_default = current
        .default_value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let mysql_current_default = current.default_value.as_deref().map(mysql_default_literal);

    let renamed = new_name != name;
    let type_changed = data_type != current.type_name;
    let null_changed = edit.nullable != current.nullable;
    let default_changed = match session.kind {
        DbKind::Postgres | DbKind::Sqlite => provided_default != current_default,
        DbKind::Mysql => provided_default != mysql_current_default,
    };
    if !renamed && !type_changed && !null_changed && !default_changed {
        return Err("There are no changes to save.".to_string());
    }

    let qualified = qualified_name(schema, table, session.kind);
    let target = quote_ident(new_name, session.kind);

    match session.kind {
        DbKind::Sqlite => {
            if type_changed || null_changed || default_changed {
                return Err("SQLite-family databases need a table rebuild to change type, nullability, or default. Only rename is supported here.".to_string());
            }
            let sql = format!(
                "ALTER TABLE {qualified} RENAME COLUMN {} TO {target}",
                quote_ident(name, session.kind)
            );
            return execute(session, &sql).await;
        }
        DbKind::Postgres => {
            let mut result = None;
            if renamed {
                result = Some(
                    execute(
                        session,
                        &format!(
                            "ALTER TABLE {qualified} RENAME COLUMN {} TO {target}",
                            quote_ident(name, session.kind)
                        ),
                    )
                    .await?,
                );
            }
            if type_changed {
                result = Some(
                    execute(
                        session,
                        &format!("ALTER TABLE {qualified} ALTER COLUMN {target} TYPE {data_type}"),
                    )
                    .await?,
                );
            }
            if default_changed {
                let sql = match &provided_default {
                    Some(value) => format!(
                        "ALTER TABLE {qualified} ALTER COLUMN {target} SET DEFAULT {}",
                        default_expression(value, session.kind)?
                    ),
                    None => format!("ALTER TABLE {qualified} ALTER COLUMN {target} DROP DEFAULT"),
                };
                result = Some(execute(session, &sql).await?);
            }
            if null_changed {
                let action = if edit.nullable {
                    "DROP NOT NULL"
                } else {
                    "SET NOT NULL"
                };
                result = Some(
                    execute(
                        session,
                        &format!("ALTER TABLE {qualified} ALTER COLUMN {target} {action}"),
                    )
                    .await?,
                );
            }
            result.ok_or_else(|| "There are no changes to save.".to_string())
        }
        DbKind::Mysql => {
            if renamed && !type_changed && !null_changed && !default_changed {
                let sql = format!(
                    "ALTER TABLE {qualified} RENAME COLUMN {} TO {target}",
                    quote_ident(name, session.kind)
                );
                return execute(session, &sql).await;
            }

            let mut definition = format!("{target} {data_type}");
            definition.push_str(if edit.nullable { " NULL" } else { " NOT NULL" });
            if let Some(default) = &provided_default {
                definition.push_str(" DEFAULT ");
                definition.push_str(&default_expression(default, session.kind)?);
            }
            if current.auto_increment {
                definition.push_str(" AUTO_INCREMENT");
            }
            let sql = format!(
                "ALTER TABLE {qualified} CHANGE COLUMN {} {definition}",
                quote_ident(name, session.kind)
            );
            execute(session, &sql).await
        }
    }
}

pub async fn drop_column(
    session: &Session,
    schema: &str,
    table: &str,
    column: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    if column.trim().is_empty() {
        return Err("Column name is required.".to_string());
    }
    let sql = format!(
        "ALTER TABLE {} DROP COLUMN {}",
        qualified_name(schema, table, session.kind),
        quote_ident(column.trim(), session.kind)
    );
    execute(session, &sql).await
}

pub async fn create_schema(
    session: &Session,
    database: &str,
    name: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = name.trim();
    let database = database.trim();
    if name.is_empty() {
        return Err("Schema name is required.".to_string());
    }
    if database.is_empty() || database == session.database {
        let sql = format!("CREATE SCHEMA {}", quote_ident(name, session.kind));
        return execute(session, &sql).await;
    }
    if session.kind != DbKind::Postgres {
        return Err(
            "Schemas can only be created in the connected MySQL/MariaDB database.".to_string(),
        );
    }

    let mut target = session.target.clone();
    target.database = database.to_string();
    let url = connection_url(&target, &session.password)?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(12))
        .connect(&url)
        .await
        .map_err(|e| {
            format!(
                "Could not connect to database \"{database}\": {}",
                sanitize_db_error(&e.to_string())
            )
        })?;
    let temp = Session {
        profile_id: session.profile_id.clone(),
        kind: session.kind,
        database: database.to_string(),
        server_version: session.server_version.clone(),
        pool: DbPool::Postgres(pool),
        target,
        password: session.password.clone(),
        _tunnel: session._tunnel.clone(),
    };
    let sql = format!("CREATE SCHEMA {}", quote_ident(name, session.kind));
    let result = execute(&temp, &sql).await;
    temp.pool.close().await;
    result
}

pub async fn drop_schema(session: &Session, schema: &str) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let schema = schema.trim();
    if schema.is_empty() {
        return Err("Schema name is required.".to_string());
    }
    match session.kind {
        DbKind::Sqlite => Err(
            "SQLite-family databases have a single main schema; schemas cannot be dropped."
                .to_string(),
        ),
        DbKind::Postgres => {
            let sql = format!("DROP SCHEMA {} CASCADE", quote_ident(schema, session.kind));
            execute(session, &sql).await
        }
        DbKind::Mysql => drop_database(session, schema).await,
    }
}

pub async fn create_database(session: &Session, name: &str) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = name.trim();
    if name.is_empty() {
        return Err("Database name is required.".to_string());
    }
    let sql = format!("CREATE DATABASE {}", quote_ident(name, session.kind));
    execute(session, &sql).await
}

pub async fn drop_database(session: &Session, name: &str) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = name.trim();
    if name.is_empty() {
        return Err("Database name is required.".to_string());
    }
    let sql = format!("DROP DATABASE {}", quote_ident(name, session.kind));
    execute(session, &sql).await
}

pub async fn rename_database(
    session: &Session,
    name: &str,
    new_name: &str,
) -> Result<QueryResult, String> {
    ensure_writable(session)?;
    let name = name.trim();
    let new_name = new_name.trim();
    if name.is_empty() || new_name.is_empty() {
        return Err("Database name is required.".to_string());
    }
    if name == new_name {
        return Err("The new name is the same as the current name.".to_string());
    }
    match session.kind {
        DbKind::Sqlite => Err(
            "SQLite-family databases are files; rename the file instead.".to_string(),
        ),
        DbKind::Mysql => Err(
            "MySQL/MariaDB does not support renaming a database. Create a new database and move the tables instead."
                .to_string(),
        ),
        DbKind::Postgres => {
            if name == session.database {
                return Err(
                    "Disconnect from this database before renaming it.".to_string(),
                );
            }
            let mut target = session.target.clone();
            target.database = "postgres".to_string();
            let url = connection_url(&target, &session.password)?;
            let pool = PgPoolOptions::new()
                .max_connections(1)
                .acquire_timeout(Duration::from_secs(12))
                .connect(&url)
                .await
                .map_err(|e| {
                    format!(
                        "Could not connect to database \"postgres\": {}",
                        sanitize_db_error(&e.to_string())
                    )
                })?;
            let temp = Session {
                profile_id: session.profile_id.clone(),
                kind: session.kind,
                database: "postgres".to_string(),
                server_version: session.server_version.clone(),
                pool: DbPool::Postgres(pool),
                target,
                password: session.password.clone(),
                _tunnel: session._tunnel.clone(),
            };
            let sql = format!(
                "ALTER DATABASE {} RENAME TO {}",
                quote_ident(name, session.kind),
                quote_ident(new_name, session.kind)
            );
            let result = execute(&temp, &sql).await;
            temp.pool.close().await;
            result
        }
    }
}

pub async fn dump_table_sql(
    session: &Session,
    schema: &str,
    table: &str,
) -> Result<String, String> {
    let mut out = String::new();
    let q = qualified_name(schema, table, session.kind);
    out.push_str("-- -----------------------------------------------------\n");
    out.push_str(&format!("-- Table structure & data for {q}\n"));
    out.push_str("-- -----------------------------------------------------\n\n");

    let cols = describe_table(session, schema, table).await?;
    if cols.is_empty() {
        return Err(format!("Could not introspect columns for {q}."));
    }

    out.push_str(&format!("DROP TABLE IF EXISTS {q};\n"));

    let mut defs = Vec::new();
    for c in &cols {
        let col_name = quote_ident(&c.name, session.kind);
        let mut def = format!("{col_name} {}", c.type_name);
        if !c.nullable {
            def.push_str(" NOT NULL");
        }
        if let Some(d) = &c.default_value {
            if !d.is_empty() {
                def.push_str(&format!(" DEFAULT {d}"));
            }
        }
        defs.push(def);
    }
    let pks = cols
        .iter()
        .filter(|c| c.primary_key)
        .map(|c| quote_ident(&c.name, session.kind))
        .collect::<Vec<_>>();
    if !pks.is_empty() {
        defs.push(format!("PRIMARY KEY ({})", pks.join(", ")));
    }

    out.push_str(&format!(
        "CREATE TABLE {q} (\n  {}\n);\n\n",
        defs.join(",\n  ")
    ));

    // Data rows
    let select_sql = format!("SELECT * FROM {q}");
    let rows_res = execute(session, &select_sql).await?;
    if !rows_res.rows.is_empty() {
        let col_names = rows_res
            .columns
            .iter()
            .map(|c| quote_ident(&c.name, session.kind))
            .collect::<Vec<_>>()
            .join(", ");

        for chunk in rows_res.rows.chunks(100) {
            let mut value_tuples = Vec::new();
            for row in chunk {
                let row_literals = row
                    .iter()
                    .map(|v| match v {
                        serde_json::Value::Null => "NULL".to_string(),
                        serde_json::Value::Bool(b) => match session.kind {
                            DbKind::Sqlite => {
                                if *b {
                                    "1".to_string()
                                } else {
                                    "0".to_string()
                                }
                            }
                            _ => {
                                if *b {
                                    "TRUE".to_string()
                                } else {
                                    "FALSE".to_string()
                                }
                            }
                        },
                        serde_json::Value::Number(n) => n.to_string(),
                        serde_json::Value::String(text) => match session.kind {
                            DbKind::Sqlite => match blob_hex_literal(text) {
                                Some(literal) => literal,
                                None => sql_literal(text, session.kind),
                            },
                            _ => sql_literal(text, session.kind),
                        },
                        other => sql_literal(&other.to_string(), session.kind),
                    })
                    .collect::<Vec<_>>()
                    .join(", ");
                value_tuples.push(format!("({row_literals})"));
            }
            out.push_str(&format!(
                "INSERT INTO {q} ({col_names}) VALUES\n  {};\n",
                value_tuples.join(",\n  ")
            ));
        }
        out.push('\n');
    }

    Ok(out)
}

pub async fn dump_database_sql(session: &Session, schema_or_db: &str) -> Result<String, String> {
    let mut out = String::new();
    out.push_str("-- =====================================================\n");
    out.push_str(&format!("-- ChillDB SQL Dump for: {schema_or_db}\n"));
    out.push_str(&format!("-- Engine: {:?}\n", session.kind));
    out.push_str(&format!(
        "-- Date: {}\n",
        sqlx::types::chrono::Utc::now().to_rfc3339()
    ));
    out.push_str("-- =====================================================\n\n");

    let tables = list_tables(session, schema_or_db).await?;
    let regular_tables = tables
        .iter()
        .filter(|t| !t.kind.to_uppercase().contains("VIEW"))
        .collect::<Vec<_>>();

    for t in regular_tables {
        let table_dump = dump_table_sql(session, &t.schema, &t.name).await?;
        out.push_str(&table_dump);
        out.push('\n');
    }

    Ok(out)
}

pub async fn execute(session: &Session, sql: &str) -> Result<QueryResult, String> {
    let started = Instant::now();
    if has_stacked_statements(sql) {
        return Err("Only one statement can run at a time.".to_string());
    }
    let keyword = leading_keyword(sql);
    let modifying_cte = cte_is_modifying(sql);
    let pragma_write = keyword == "pragma" && sql.contains('=');
    let returning_rows = is_row_returning(sql) || has_returning_clause(sql);

    if session.target.read_only {
        let read_only_statement = matches!(
            keyword.as_str(),
            "select" | "show" | "explain" | "describe" | "desc" | "values" | "table"
        ) || (keyword == "with" && !modifying_cte);
        if !read_only_statement || pragma_write {
            return Err(
                "Database connection is in READ-ONLY mode. Modifications are blocked.".to_string(),
            );
        }
    }

    if let DbPool::SqliteRemote(client) = &session.pool {
        if returning_rows {
            let (columns, rows) = turso_select(client, sql).await?;
            return Ok(QueryResult {
                columns,
                rows,
                rows_affected: None,
                total_rows: None,
                duration_ms: started.elapsed().as_millis() as u64,
                statement: sql.to_string(),
            });
        }
        let affected = turso_execute_affected(client, sql).await?;
        return Ok(QueryResult {
            columns: Vec::new(),
            rows: Vec::new(),
            rows_affected: Some(affected),
            total_rows: None,
            duration_ms: started.elapsed().as_millis() as u64,
            statement: sql.to_string(),
        });
    }

    match &session.pool {
        DbPool::Postgres(pool) => {
            if returning_rows {
                let rows = sqlx::query(sql)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut columns = Vec::new();
                let mut values = Vec::with_capacity(rows.len());
                if let Some(first) = rows.first() {
                    columns = first
                        .columns()
                        .iter()
                        .map(|c| ColumnInfo {
                            name: c.name().to_string(),
                            type_name: c.type_info().name().to_string(),
                        })
                        .collect();
                }
                for row in &rows {
                    values.push((0..row.len()).map(|i| pg_cell(row, i)).collect());
                }
                if columns.is_empty() && values.is_empty() {
                    columns = describe_pg(pool, sql).await;
                }
                Ok(QueryResult {
                    columns,
                    rows: values,
                    rows_affected: None,
                    total_rows: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    statement: sql.to_string(),
                })
            } else {
                let result = sqlx::query(sql)
                    .execute(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(QueryResult {
                    columns: Vec::new(),
                    rows: Vec::new(),
                    rows_affected: Some(result.rows_affected()),
                    total_rows: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    statement: sql.to_string(),
                })
            }
        }
        DbPool::Mysql(pool) => {
            if returning_rows {
                let rows = sqlx::query(sql)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut columns = Vec::new();
                let mut values = Vec::with_capacity(rows.len());
                if let Some(first) = rows.first() {
                    columns = first
                        .columns()
                        .iter()
                        .map(|c| ColumnInfo {
                            name: c.name().to_string(),
                            type_name: c.type_info().name().to_string(),
                        })
                        .collect();
                }
                for row in &rows {
                    values.push((0..row.len()).map(|i| mysql_cell(row, i)).collect());
                }
                if columns.is_empty() && values.is_empty() {
                    columns = describe_mysql(pool, sql).await;
                }
                Ok(QueryResult {
                    columns,
                    rows: values,
                    rows_affected: None,
                    total_rows: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    statement: sql.to_string(),
                })
            } else {
                let result = sqlx::query(sql)
                    .execute(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(QueryResult {
                    columns: Vec::new(),
                    rows: Vec::new(),
                    rows_affected: Some(result.rows_affected()),
                    total_rows: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    statement: sql.to_string(),
                })
            }
        }
        DbPool::Sqlite(pool) => {
            if returning_rows {
                let rows = sqlx::query(sql)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut columns = Vec::new();
                let mut values = Vec::with_capacity(rows.len());
                if let Some(first) = rows.first() {
                    columns = first
                        .columns()
                        .iter()
                        .map(|c| ColumnInfo {
                            name: c.name().to_string(),
                            type_name: c.type_info().name().to_string(),
                        })
                        .collect();
                }
                for row in &rows {
                    values.push((0..row.len()).map(|i| sqlite_cell(row, i)).collect());
                }
                if columns.is_empty() && values.is_empty() {
                    columns = describe_sqlite(pool, sql).await;
                }
                Ok(QueryResult {
                    columns,
                    rows: values,
                    rows_affected: None,
                    total_rows: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    statement: sql.to_string(),
                })
            } else {
                let result = sqlx::query(sql)
                    .execute(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(QueryResult {
                    columns: Vec::new(),
                    rows: Vec::new(),
                    rows_affected: Some(result.rows_affected()),
                    total_rows: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    statement: sql.to_string(),
                })
            }
        }
        DbPool::SqliteRemote(_) => unreachable!("Turso handled above"),
    }
}

async fn describe_pg(pool: &Pool<Postgres>, sql: &str) -> Vec<ColumnInfo> {
    match pool.describe(sql).await {
        Ok(desc) => desc
            .columns()
            .iter()
            .map(|c| ColumnInfo {
                name: c.name().to_string(),
                type_name: c.type_info().name().to_string(),
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

async fn describe_mysql(pool: &Pool<MySql>, sql: &str) -> Vec<ColumnInfo> {
    match pool.describe(sql).await {
        Ok(desc) => desc
            .columns()
            .iter()
            .map(|c| ColumnInfo {
                name: c.name().to_string(),
                type_name: c.type_info().name().to_string(),
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

async fn describe_sqlite(pool: &Pool<Sqlite>, sql: &str) -> Vec<ColumnInfo> {
    match pool.describe(sql).await {
        Ok(desc) => desc
            .columns()
            .iter()
            .map(|c| ColumnInfo {
                name: c.name().to_string(),
                type_name: c.type_info().name().to_string(),
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn sqlite_cell(row: &SqliteRow, index: usize) -> Value {
    macro_rules! try_cell {
        ($ty:ty, $conv:expr) => {
            match row.try_get::<Option<$ty>, _>(index) {
                Ok(Some(value)) => return $conv(value),
                Ok(None) => return Value::Null,
                Err(_) => {}
            }
        };
    }

    try_cell!(i32, |v| json!(v));
    try_cell!(i64, |v| json!(v));
    try_cell!(f64, |v| json!(v));
    try_cell!(String, |v| json!(v));
    try_cell!(Vec<u8>, |v: Vec<u8>| json!(bytes_to_display(&v)));
    try_cell!(bool, |v| json!(v));

    unsupported_value(row, index)
}

fn leading_keyword(sql: &str) -> String {
    let mut rest = sql.trim_start();
    loop {
        if let Some(stripped) = rest.strip_prefix("--") {
            rest = match stripped.find('\n') {
                Some(pos) => stripped[pos + 1..].trim_start(),
                None => return String::new(),
            };
        } else if let Some(stripped) = rest.strip_prefix("/*") {
            rest = match stripped.find("*/") {
                Some(pos) => stripped[pos + 2..].trim_start(),
                None => return String::new(),
            };
        } else {
            break;
        }
    }
    rest.split(|c: char| c.is_whitespace() || c == '(' || c == ';')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn is_row_returning(sql: &str) -> bool {
    matches!(
        leading_keyword(sql).as_str(),
        "select"
            | "with"
            | "show"
            | "explain"
            | "describe"
            | "desc"
            | "values"
            | "table"
            | "pragma"
    )
}

fn blob_hex_literal(text: &str) -> Option<String> {
    let hex = text.strip_prefix("0x")?;
    if hex.is_empty() || hex.len() % 2 != 0 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(format!("X'{hex}'"))
}

fn bytes_to_display(bytes: &[u8]) -> String {
    if bytes.len() <= 64 {
        let mut out = String::with_capacity(2 + bytes.len() * 2);
        out.push_str("0x");
        for byte in bytes {
            out.push_str(&format!("{byte:02x}"));
        }
        out
    } else {
        format!("<{} bytes>", bytes.len())
    }
}

fn unsupported_value<T: Row>(row: &T, index: usize) -> Value
where
    usize: sqlx::ColumnIndex<T>,
{
    if let Ok(raw) = row.try_get_raw(index) {
        if raw.is_null() {
            return Value::Null;
        }
    }
    let type_name = row
        .try_get_raw(index)
        .map(|raw| raw.type_info().name().to_string())
        .unwrap_or_else(|_| "unknown".to_string());
    Value::String(format!("<{type_name}>"))
}

fn pg_cell(row: &PgRow, index: usize) -> Value {
    macro_rules! try_cell {
        ($ty:ty, $conv:expr) => {
            match row.try_get::<Option<$ty>, _>(index) {
                Ok(Some(value)) => return $conv(value),
                Ok(None) => return Value::Null,
                Err(_) => {}
            }
        };
    }

    try_cell!(bool, |v| json!(v));
    try_cell!(i16, |v| json!(v));
    try_cell!(i32, |v| json!(v));
    try_cell!(i64, |v| json!(v));
    try_cell!(f32, |v| json!(v));
    try_cell!(f64, |v| json!(v));
    try_cell!(BigDecimal, |v: BigDecimal| json!(v.to_string()));
    try_cell!(String, |v| json!(v));
    try_cell!(Vec<u8>, |v: Vec<u8>| json!(bytes_to_display(&v)));
    try_cell!(NaiveDateTime, |v: NaiveDateTime| json!(v.to_string()));
    try_cell!(NaiveDate, |v: NaiveDate| json!(v.to_string()));
    try_cell!(NaiveTime, |v: NaiveTime| json!(v.to_string()));
    try_cell!(DateTime<Utc>, |v: DateTime<Utc>| json!(v
        .with_timezone(&Local)
        .naive_local()
        .to_string()));
    try_cell!(Uuid, |v: Uuid| json!(v.to_string()));
    try_cell!(Json<Value>, |v: Json<Value>| v.0);

    unsupported_value(row, index)
}

fn mysql_cell(row: &MySqlRow, index: usize) -> Value {
    macro_rules! try_cell {
        ($ty:ty, $conv:expr) => {
            match row.try_get::<Option<$ty>, _>(index) {
                Ok(Some(value)) => return $conv(value),
                Ok(None) => return Value::Null,
                Err(_) => {}
            }
        };
    }

    try_cell!(i8, |v| json!(v));
    try_cell!(u8, |v| json!(v));
    try_cell!(i16, |v| json!(v));
    try_cell!(u16, |v| json!(v));
    try_cell!(i32, |v| json!(v));
    try_cell!(u32, |v| json!(v));
    try_cell!(i64, |v| json!(v));
    try_cell!(u64, |v| json!(v));
    try_cell!(f32, |v| json!(v));
    try_cell!(f64, |v| json!(v));
    try_cell!(BigDecimal, |v: BigDecimal| json!(v.to_string()));
    try_cell!(Json<Value>, |v: Json<Value>| v.0);
    try_cell!(String, |v| json!(v));
    try_cell!(Vec<u8>, |v: Vec<u8>| json!(bytes_to_display(&v)));
    try_cell!(NaiveDateTime, |v: NaiveDateTime| json!(v.to_string()));
    try_cell!(NaiveDate, |v: NaiveDate| json!(v.to_string()));
    try_cell!(NaiveTime, |v: NaiveTime| json!(v.to_string()));
    try_cell!(DateTime<Utc>, |v: DateTime<Utc>| json!(v
        .with_timezone(&Local)
        .naive_local()
        .to_string()));
    try_cell!(Uuid, |v: Uuid| json!(v.to_string()));

    unsupported_value(row, index)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_hrana_values_by_tag() {
        assert_eq!(hrana_value(&json!({"type": "null"})).unwrap(), Value::Null);
        assert_eq!(
            hrana_value(&json!({"type": "integer", "value": "42"})).unwrap(),
            json!(42)
        );
        assert_eq!(
            hrana_value(&json!({"type": "float", "value": 1.5})).unwrap(),
            json!(1.5)
        );
        assert_eq!(
            hrana_value(&json!({"type": "text", "value": "hello"})).unwrap(),
            json!("hello")
        );
        let blob = hrana_value(&json!({"type": "blob", "base64": "aGk="})).unwrap();
        assert_eq!(blob, json!("0x6869"));
        assert!(hrana_value(&json!({"type": "surprise"})).is_err());
    }

    fn sqlite_test_profile(path: &str, read_only: bool) -> Profile {
        Profile {
            id: "test".to_string(),
            name: "test".to_string(),
            kind: DbKind::Sqlite,
            host: String::new(),
            port: 0,
            username: String::new(),
            database: String::new(),
            ssl: false,
            ssl_mode: String::new(),
            read_only,
            save_password: false,
            ssh_enabled: false,
            ssh_host: String::new(),
            ssh_port: 22,
            ssh_username: String::new(),
            ssh_auth: Default::default(),
            ssh_key_path: String::new(),
            ssh_verify_host: true,
            file_path: path.to_string(),
            remote_url: String::new(),
            sqlite_remote: false,
        }
    }

    fn temp_db_path(tag: &str) -> String {
        let mut path = std::env::temp_dir();
        path.push(format!("chilldb-test-{tag}-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        std::fs::File::create(&path).expect("create temp sqlite file");
        path.to_string_lossy().to_string()
    }

    #[tokio::test]
    async fn local_sqlite_round_trip() {
        let path = temp_db_path("roundtrip");
        let profile = sqlite_test_profile(&path, false);
        let session = connect(&profile, "", "").await.unwrap();

        execute(
            &session,
            "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, qty INTEGER)",
        )
        .await
        .unwrap();

        insert_row(
            &session,
            "main",
            "items",
            &[
                CellInput {
                    column: "id".into(),
                    value: Some("1".into()),
                },
                CellInput {
                    column: "name".into(),
                    value: Some("bolt".into()),
                },
                CellInput {
                    column: "qty".into(),
                    value: Some("3".into()),
                },
            ],
        )
        .await
        .unwrap();

        let page = table_page(&session, "main", "items", 1, 100, &[], &[], None)
            .await
            .unwrap();
        assert_eq!(page.rows.len(), 1);
        assert_eq!(page.total_rows, Some(1));
        assert!(page.columns.iter().any(|c| c.name == "__rowid"));
        assert_eq!(page.rows[0][0], json!(1));

        update_row(
            &session,
            "main",
            "items",
            &[CellInput {
                column: "qty".into(),
                value: Some("9".into()),
            }],
            &[CellInput {
                column: "id".into(),
                value: Some("1".into()),
            }],
        )
        .await
        .unwrap();

        let dump = dump_table_sql(&session, "main", "items").await.unwrap();
        assert!(dump.contains("CREATE TABLE"));
        assert!(dump.contains("9"));

        truncate_table(&session, "main", "items").await.unwrap();
        let after = table_page(&session, "main", "items", 1, 100, &[], &[], None)
            .await
            .unwrap();
        assert!(after.rows.is_empty());

        session.pool.close().await;
        let _ = std::fs::remove_file(&path);
    }

    #[tokio::test]
    async fn local_sqlite_read_only_blocks_writes() {
        let path = temp_db_path("readonly");
        let profile = sqlite_test_profile(&path, false);
        let session = connect(&profile, "", "").await.unwrap();
        execute(&session, "CREATE TABLE t (id INTEGER PRIMARY KEY)")
            .await
            .unwrap();
        session.pool.close().await;

        let ro = sqlite_test_profile(&path, true);
        let ro_session = connect(&ro, "", "").await.unwrap();
        let err = execute(&ro_session, "INSERT INTO t (id) VALUES (1)")
            .await
            .err()
            .expect("read-only session must reject writes");
        assert!(err.contains("READ-ONLY"));
        ro_session.pool.close().await;
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn decodes_pipeline_response() {
        let sample = json!({
            "baton": null,
            "base_url": null,
            "results": [{
                "type": "ok",
                "response": {
                    "type": "execute",
                    "result": {
                        "cols": [
                            {"name": "id", "decltype": "INTEGER"},
                            {"name": "name", "decltype": "TEXT"},
                            {"name": "note", "decltype": null}
                        ],
                        "rows": [
                            [
                                {"type": "integer", "value": "7"},
                                {"type": "text", "value": "bolt"},
                                {"type": "null"}
                            ]
                        ],
                        "affected_row_count": 1,
                        "last_insert_rowid": "7"
                    }
                }
            }]
        });
        let (cols, rows, affected) = parse_hrana_response(&sample, true).unwrap();
        assert_eq!(cols.len(), 3);
        assert_eq!(cols[1].name, "name");
        assert_eq!(rows, vec![vec![json!(7), json!("bolt"), Value::Null]]);
        assert_eq!(affected, 1);
    }

    #[test]
    fn reports_pipeline_errors() {
        let sample = json!({
            "results": [{
                "type": "error",
                "error": {"message": "SQLITE_ERROR: no such table: nope", "code": "SQLITE_ERROR"}
            }]
        });
        let err = parse_hrana_response(&sample, true)
            .err()
            .expect("error result must fail");
        assert!(err.contains("no such table"));
    }

    #[test]
    fn normalizes_remote_urls() {
        assert_eq!(
            normalize_remote_url("libsql://db.example.com").unwrap(),
            "https://db.example.com"
        );
        assert_eq!(
            normalize_remote_url("https://db.example.com/").unwrap(),
            "https://db.example.com"
        );
        assert_eq!(
            normalize_remote_url("libsql://db.example.com:8443/path?x=1").unwrap(),
            "https://db.example.com:8443"
        );
        assert!(normalize_remote_url("libsql://").is_err());
    }

    fn spawn_mock_hrana(body: String) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let read = stream.read(&mut buf).unwrap_or(0);
            let request = String::from_utf8_lossy(&buf[..read]).to_string();
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.flush().unwrap();
            request
        });
        (format!("http://127.0.0.1:{port}"), handle)
    }

    #[tokio::test]
    async fn remote_select_over_http() {
        let body = json!({
            "results": [{
                "type": "ok",
                "response": {
                    "type": "execute",
                    "result": {
                        "cols": [{"name": "id", "decltype": "INTEGER"}, {"name": "name", "decltype": "TEXT"}],
                        "rows": [[{"type": "integer", "value": "5"}, {"type": "text", "value": "nut"}]],
                        "affected_row_count": 0
                    }
                }
            }]
        })
        .to_string();
        let (url, handle) = spawn_mock_hrana(body);
        let client = RemoteClient::new(url, "test-token".to_string());

        let rows = turso_select_maps(&client, "SELECT id, name FROM parts")
            .await
            .unwrap();
        assert_eq!(rows[0].get("id"), Some(&json!(5)));
        assert_eq!(rows[0].get("name"), Some(&json!("nut")));

        let request = handle.join().unwrap();
        assert!(request.contains("POST /v3/pipeline"));
        assert!(request.contains("Bearer test-token"));
        assert!(request.contains("SELECT id, name FROM parts"));
    }

    #[tokio::test]
    async fn remote_execute_reports_affected_rows() {
        let body = json!({
            "results": [{
                "type": "ok",
                "response": {
                    "type": "execute",
                    "result": {
                        "cols": [],
                        "rows": [],
                        "affected_row_count": 3
                    }
                }
            }]
        })
        .to_string();
        let (url, handle) = spawn_mock_hrana(body);
        let client = RemoteClient::new(url, "token".to_string());

        let affected = turso_execute_affected(&client, "UPDATE parts SET qty = 0")
            .await
            .unwrap();
        assert_eq!(affected, 3);
        let request = handle.join().unwrap();
        assert!(request.contains("UPDATE parts SET qty = 0"));
    }

    #[test]
    fn parses_dsn_flavours() {
        let (pg, pw) = parse_dsn("postgres://u:p@db.example:6543/app?sslmode=require").unwrap();
        assert_eq!(pg.kind, DbKind::Postgres);
        assert_eq!(
            (pg.host.as_str(), pg.port, pg.database.as_str()),
            ("db.example", 6543, "app")
        );
        assert_eq!(pw, "p");
        assert_eq!(pg.ssl_mode, "require");

        let (lite, _) = parse_dsn("sqlite:///tmp/app.db").unwrap();
        assert_eq!(lite.kind, DbKind::Sqlite);
        assert!(!lite.sqlite_remote);
        assert!(lite.host.ends_with("app.db"));

        let (remote, token) = parse_dsn("libsql://db.turso.io?authToken=secret").unwrap();
        assert_eq!(remote.kind, DbKind::Sqlite);
        assert!(remote.sqlite_remote);
        assert_eq!(remote.host, "libsql://db.turso.io");
        assert_eq!(token, "secret");

        assert!(parse_dsn("redis://x").is_err());
    }
}
